#!/usr/bin/env bash
set -euo pipefail

# 园区虎扑（YQHP）SQLite WAL 在线热备脚本（部署前与每日凌晨 Cron 共用）
# 使用 Node 22 内置 node:sqlite 执行 VACUUM INTO（完全在线、不停服、WAL 一致、产出紧致单文件并做 PRAGMA quick_check 验真）
#
# 用法：
#   bash ops/backup-sqlite.sh [--mode deploy|daily] [--data-dir <dir>] [--backup-dir <dir>]

export PATH="$HOME/.local/bin:$HOME/.npm-global/bin:/usr/local/bin:/usr/bin:/bin:$PATH"
if [ -s "$HOME/.nvm/nvm.sh" ]; then
  # shellcheck disable=SC1091
  source "$HOME/.nvm/nvm.sh"
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEFAULT_APP_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

MODE="deploy"
DATA_DIR="${DATA_DIR:-}"
BACKUP_DIR="${BACKUP_DIR:-$HOME/yqhp-backups}"
APP_DIR="${APP_DIR:-$DEFAULT_APP_DIR}"

while [ "$#" -gt 0 ]; do
  case "$1" in
    --mode)
      MODE="${2:-deploy}"
      shift 2
      ;;
    --mode=*)
      MODE="${1#*=}"
      shift
      ;;
    --data-dir)
      DATA_DIR="${2:-}"
      shift 2
      ;;
    --data-dir=*)
      DATA_DIR="${1#*=}"
      shift
      ;;
    --backup-dir)
      BACKUP_DIR="${2:-}"
      shift 2
      ;;
    --backup-dir=*)
      BACKUP_DIR="${1#*=}"
      shift
      ;;
    -h|--help)
      sed -n '3,9p' "$0"
      exit 0
      ;;
    *)
      echo "❌ 未知参数: $1"
      exit 2
      ;;
  esac
done

case "$MODE" in
  deploy|daily) ;;
  *)
    echo "❌ 不支持的 --mode: $MODE（仅支持 deploy | daily）"
    exit 2
    ;;
esac

if [ -z "$DATA_DIR" ] && [ -s "$APP_DIR/.env" ]; then
  DATA_DIR="$(grep -E '^[[:space:]]*DATA_DIR=' "$APP_DIR/.env" | tail -n 1 | cut -d= -f2- | tr -d '\r' | sed -E 's/^[[:space:]]*"?//; s/"?[[:space:]]*$//' || true)"
fi
if [ -z "$DATA_DIR" ]; then
  if [ -d "$HOME/yqhp-data" ]; then
    DATA_DIR="$HOME/yqhp-data"
  else
    DATA_DIR="$PWD/data"
  fi
fi

if [ ! -d "$DATA_DIR" ]; then
  echo "❌ DATA_DIR 不存在: $DATA_DIR"
  exit 1
fi

if ! command -v node >/dev/null 2>&1; then
  echo "❌ 未找到 node 命令"
  exit 1
fi

prune_keep() {
  local dir="$1"
  local pattern="$2"
  local keep="$3"
  local count=0
  local file
  while IFS= read -r file; do
    [ -z "$file" ] && continue
    count=$((count + 1))
    if [ "$count" -gt "$keep" ]; then
      rm -f "$file"
    fi
  done < <(ls -1t "$dir"/$pattern 2>/dev/null || true)
}

vacuum_backup_db() {
  local src_db="$1"
  local dest_db="$2"
  local label="$3"

  node --disable-warning=ExperimentalWarning -e '
    const crypto = require("node:crypto");
    const fs = require("node:fs");
    const path = require("node:path");
    const { DatabaseSync } = require("node:sqlite");

    const srcPath = path.resolve(process.argv[1]);
    const destPath = path.resolve(process.argv[2]);
    const label = process.argv[3];

    if (!fs.existsSync(srcPath) || fs.statSync(srcPath).size <= 0) {
      throw new Error(`source db missing or empty: ${srcPath}`);
    }

    fs.mkdirSync(path.dirname(destPath), { recursive: true });
    const tmpPath = path.join(
      path.dirname(destPath),
      `.${path.basename(destPath)}.${process.pid}.${Date.now()}.${crypto.randomBytes(4).toString("hex")}.tmp`
    );

    try {
      const db = new DatabaseSync(srcPath);
      try {
        db.exec("PRAGMA busy_timeout = 5000;");
        db.prepare("VACUUM INTO ?").run(tmpPath);
      } finally {
        try { db.close(); } catch {}
      }

      const checkDb = new DatabaseSync(tmpPath, { readOnly: true });
      let summary = "";
      try {
        checkDb.exec("PRAGMA busy_timeout = 5000;");
        const row = checkDb.prepare("PRAGMA quick_check(1)").get();
        const status = row ? Object.values(row)[0] : "unknown";
        if (status !== "ok") {
          throw new Error(`quick_check failed for backup ${destPath}: ${status}`);
        }
        const safeCount = (t) => {
          try {
            return Number(Object.values(checkDb.prepare(`SELECT COUNT(*) AS c FROM ${t}`).get() || { c: 0 })[0] || 0);
          } catch {
            return "?";
          }
        };
        if (label === "yqhp") {
          summary = `users=${safeCount("users")},ratings=${safeCount("ratings")},comments=${safeCount("comments")},rooms=${safeCount("rooms")},archives=${safeCount("weekly_archives")},ai_logs=${safeCount("ai_usage_logs")}`;
        } else if (label === "analytics") {
          summary = `events=${safeCount("track_events")},snapshots=${safeCount("daily_snapshots")},devices=${safeCount("device_first_seen")}`;
        }
      } finally {
        try { checkDb.close(); } catch {}
      }

      try { fs.chmodSync(tmpPath, 0o600); } catch {}
      fs.renameSync(tmpPath, destPath);
      const sizeBytes = fs.statSync(destPath).size;
      console.log(`💾 已完成 SQLite 在线热备 (${label}): ${destPath} (size=${sizeBytes}B, quick_check=ok${summary ? ", " + summary : ""})`);
    } catch (err) {
      try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch {}
      throw err;
    }
  ' "$src_db" "$dest_db" "$label"
}

if [ "$MODE" = "daily" ]; then
  TARGET_DIR="$BACKUP_DIR/daily"
  STAMP="$(date +%Y%m%d)"
  KEEP_MAIN=14
  KEEP_ANALYTICS=14
  KEEP_KEY=14
else
  TARGET_DIR="$BACKUP_DIR"
  STAMP="$(date +%Y%m%d-%H%M%S)"
  KEEP_MAIN=20
  KEEP_ANALYTICS=7
  KEEP_KEY=20
fi

mkdir -p "$TARGET_DIR"

MAIN_DB="$DATA_DIR/yqhp.db"
ANALYTICS_DB="$DATA_DIR/analytics/analytics.db"
MASTER_KEY="$DATA_DIR/.ai-master.key"
BACKED_ANY=0

if [ -f "$MAIN_DB" ]; then
  vacuum_backup_db "$MAIN_DB" "$TARGET_DIR/yqhp-db-${STAMP}.sqlite" "yqhp"
  prune_keep "$TARGET_DIR" "yqhp-db-*.sqlite" "$KEEP_MAIN"
  BACKED_ANY=1
else
  echo "ℹ️ 未找到主 SQLite 库 ($MAIN_DB)，跳过主库热备"
fi

if [ -f "$ANALYTICS_DB" ]; then
  vacuum_backup_db "$ANALYTICS_DB" "$TARGET_DIR/analytics-db-${STAMP}.sqlite" "analytics"
  prune_keep "$TARGET_DIR" "analytics-db-*.sqlite" "$KEEP_ANALYTICS"
  BACKED_ANY=1
else
  echo "ℹ️ 未找到埋点 SQLite 库 ($ANALYTICS_DB)，跳过埋点库热备"
fi

if [ -f "$MASTER_KEY" ]; then
  KEY_DEST="$TARGET_DIR/ai-master-key-${STAMP}.key"
  KEY_TMP="${KEY_DEST}.tmp.$$"
  cp "$MASTER_KEY" "$KEY_TMP"
  chmod 600 "$KEY_TMP"
  mv -f "$KEY_TMP" "$KEY_DEST"
  prune_keep "$TARGET_DIR" "ai-master-key-*.key" "$KEEP_KEY"
  echo "🔐 已独立备份 AI 主密钥: $KEY_DEST (0600)"
fi

if [ "$BACKED_ANY" -eq 0 ]; then
  echo "⚠️ DATA_DIR ($DATA_DIR) 中尚未存在 SQLite 数据库文件"
fi

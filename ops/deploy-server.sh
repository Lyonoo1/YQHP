#!/usr/bin/env bash
set -euo pipefail

# 园区虎扑（YQHP）服务器端统一部署与回滚引擎
# 同时支持：
#   1. GitHub Actions 预构建模式（通过 GIT_BUNDLE + PREBUILT_DIST 零镜像依赖、零服务器构建负载）
#   2. 服务器本机/SSH 独立模式（多源 Git fallback + 隔离目录构建 + 原子软链切换）
#
# 用法：
#   bash ops/deploy-server.sh deploy [target_sha]
#   bash ops/deploy-server.sh rollback [target_commit]
#   bash ops/deploy-server.sh status
#   bash ops/deploy-server.sh health

export PATH="$HOME/.local/bin:$HOME/.npm-global/bin:/usr/local/bin:/usr/bin:/bin:$PATH"
if [ -s "$HOME/.nvm/nvm.sh" ]; then
  # shellcheck disable=SC1091
  source "$HOME/.nvm/nvm.sh"
fi

ACTION="${1:-deploy}"
TARGET_ARG="${2:-}"

APP_DIR="${APP_DIR:-$HOME/yqhp}"
BACKUP_DIR="${BACKUP_DIR:-$HOME/yqhp-backups}"
RELEASES_DIR="${RELEASES_DIR:-$HOME/yqhp-releases}"
PM2_APP="${PM2_APP:-yqhp}"
LOCK_FILE="${LOCK_FILE:-/tmp/yqhp-deploy.lock}"
MIN_FREE_MB="${MIN_FREE_MB:-500}"
HEALTH_STABLE_SECONDS="${HEALTH_STABLE_SECONDS:-6}"
TRIGGER_SOURCE="${TRIGGER_SOURCE:-manual}"
GIT_BUNDLE="${GIT_BUNDLE:-}"
PREBUILT_DIST="${PREBUILT_DIST:-}"
TARGET_SHA="${TARGET_SHA:-$TARGET_ARG}"
FORCE_NPM_INSTALL="${FORCE_NPM_INSTALL:-0}"
FORCE_REBUILD="${FORCE_REBUILD:-0}"

DATA_DIR=""
APP_PORT="3108"
APP_BASE_PATH="/yqhp"
PROMOTED_DIST=""
UNPROMOTED_STAGE_DIR=""

cleanup() {
  if [ -n "$GIT_BUNDLE" ] && [ -f "$GIT_BUNDLE" ]; then
    rm -f "$GIT_BUNDLE" || true
  fi
  if [ -n "$UNPROMOTED_STAGE_DIR" ] && [ -d "$UNPROMOTED_STAGE_DIR" ] && [ "$UNPROMOTED_STAGE_DIR" != "$PROMOTED_DIST" ]; then
    local active_real=""
    if [ -e "$APP_DIR/dist" ]; then
      active_real="$(readlink -f "$APP_DIR/dist" 2>/dev/null || true)"
    fi
    if [ "$(readlink -f "$UNPROMOTED_STAGE_DIR" 2>/dev/null || true)" != "$active_real" ]; then
      rm -rf "$UNPROMOTED_STAGE_DIR" || true
    fi
  fi
}
trap cleanup EXIT

require_cmd() {
  local c
  for c in "$@"; do
    if ! command -v "$c" >/dev/null 2>&1; then
      echo "❌ 缺少必要命令: $c (PATH=$PATH)"
      exit 1
    fi
  done
}

acquire_lock() {
  exec 9>"$LOCK_FILE"
  if ! flock -w 120 9; then
    echo "❌ 获取部署锁超时 (120s)：另一个部署或回滚任务正在执行 ($LOCK_FILE)"
    exit 1
  fi
}

check_disk_space() {
  local avail_mb
  avail_mb="$(df -Pm "$HOME" | awk 'NR==2 {print $4}')"
  if [ -z "$avail_mb" ] || [ "$avail_mb" -lt "$MIN_FREE_MB" ]; then
    echo "❌ 磁盘剩余空间不足：${avail_mb:-0}MB < ${MIN_FREE_MB}MB"
    df -h "$HOME" /tmp
    echo "💡 排查与清理建议：du -sh ~/yqhp-backups ~/yqhp-releases ~/.pm2/logs && pm2 flush"
    exit 1
  fi
  echo "💽 磁盘空间检查通过：剩余 ${avail_mb}MB"
}

resolve_env_config() {
  local env_file="$APP_DIR/.env"
  if [ ! -s "$env_file" ]; then
    echo "❌ 缺失或空的环境变量文件：$env_file"
    if [ -s "$BACKUP_DIR/.env.bak" ]; then
      echo "💡 检测到 .env 备份，请先确认并恢复："
      echo "   cp '$BACKUP_DIR/.env.bak' '$env_file' && chmod 600 '$env_file'"
    fi
    exit 1
  fi

  local raw_data_dir raw_port raw_base
  raw_data_dir="$(grep -E '^[[:space:]]*DATA_DIR=' "$env_file" | tail -n 1 | cut -d= -f2- | tr -d '\r' | sed -E 's/^[[:space:]]*"?//; s/"?[[:space:]]*$//' || true)"
  raw_port="$(grep -E '^[[:space:]]*PORT=' "$env_file" | tail -n 1 | cut -d= -f2- | tr -d '\r' | sed -E 's/^[[:space:]]*"?//; s/"?[[:space:]]*$//' || true)"
  raw_base="$(grep -E '^[[:space:]]*BASE_PATH=' "$env_file" | tail -n 1 | cut -d= -f2- | tr -d '\r' | sed -E 's/^[[:space:]]*"?//; s/"?[[:space:]]*$//' || true)"

  if [ -z "$raw_data_dir" ]; then
    echo "❌ $env_file 未配置 DATA_DIR！为防止服务回退到空的 $APP_DIR/data 导致“数据丢失假象”，已中止操作。"
    exit 1
  fi
  if [ ! -d "$raw_data_dir" ]; then
    echo "❌ DATA_DIR 指向的目录不存在：$raw_data_dir"
    exit 1
  fi
  if ! grep -qE '^[[:space:]]*SESSION_SECRET=.+' "$env_file"; then
    echo "⚠️ 警告：$env_file 未检测到非空 SESSION_SECRET"
  fi

  DATA_DIR="$raw_data_dir"
  APP_PORT="${raw_port:-3108}"
  APP_BASE_PATH="${raw_base:-/yqhp}"
  APP_BASE_PATH="/${APP_BASE_PATH#/}"
  APP_BASE_PATH="${APP_BASE_PATH%/}"
  echo "🔐 环境校验通过：DATA_DIR=$DATA_DIR, PORT=$APP_PORT, BASE_PATH=$APP_BASE_PATH"
}

prune_files_keep() {
  local glob_pattern="$1"
  local keep="$2"
  local files=()
  # shellcheck disable=SC2086
  mapfile -t files < <(ls -1t $glob_pattern 2>/dev/null || true)
  if [ "${#files[@]}" -gt "$keep" ]; then
    rm -f "${files[@]:$keep}"
  fi
}

backup_runtime_data() {
  mkdir -p "$BACKUP_DIR"
  local ts
  ts="$(date +%Y%m%d-%H%M%S)"

  local db_file="$DATA_DIR/park-hupu-db.json"
  if [ -f "$db_file" ]; then
    local db_bak="$BACKUP_DIR/park-hupu-db-${ts}.json"
    cp "$db_file" "$db_bak"
    chmod 600 "$db_bak"
    node -e '
      const fs = require("fs");
      const file = process.argv[1];
      const d = JSON.parse(fs.readFileSync(file, "utf8"));
      if (!Array.isArray(d.users)) throw new Error("invalid db: missing users array");
      console.log(`💾 已备份主业务库: ${file} (users=${d.users.length}, size=${fs.statSync(file).size}B)`);
    ' "$db_bak"
    prune_files_keep "$BACKUP_DIR/park-hupu-db-*.json" 20
  else
    echo "⚠️ 警告：未找到主业务库 $db_file"
  fi

  local ai_files=()
  local f
  for f in ai-store.json .ai-master.key ai-comment-prompts.json; do
    if [ -f "$DATA_DIR/$f" ]; then
      ai_files+=("$f")
    fi
  done
  if [ "${#ai_files[@]}" -gt 0 ]; then
    local ai_bak="$BACKUP_DIR/ai-state-${ts}.tar.gz"
    tar -czf "$ai_bak" -C "$DATA_DIR" "${ai_files[@]}"
    chmod 600 "$ai_bak"
    echo "💾 已备份 AI 配置与密钥: $ai_bak (${ai_files[*]})"
    prune_files_keep "$BACKUP_DIR/ai-state-*.tar.gz" 10
  fi

  if [ -s "$APP_DIR/.env" ]; then
    cp "$APP_DIR/.env" "$BACKUP_DIR/.env.bak.tmp"
    chmod 600 "$BACKUP_DIR/.env.bak.tmp"
    mv -f "$BACKUP_DIR/.env.bak.tmp" "$BACKUP_DIR/.env.bak"
  fi
}

pkg_hash() {
  sha256sum "$APP_DIR/package.json" | awk '{print $1}'
}

fetch_git_with_fallback() {
  local current_origin
  current_origin="$(git -C "$APP_DIR" remote get-url origin 2>/dev/null || true)"
  local urls=(
    "https://github.com/Lyonoo1/YQHP.git"
    "https://ghfast.top/https://github.com/Lyonoo1/YQHP.git"
    "https://gh-proxy.com/https://github.com/Lyonoo1/YQHP.git"
  )
  if [ -n "$current_origin" ]; then
    local seen=0 u
    for u in "${urls[@]}"; do
      if [ "$u" = "$current_origin" ]; then
        seen=1
        break
      fi
    done
    if [ "$seen" -eq 0 ]; then
      urls=("$current_origin" "${urls[@]}")
    fi
  fi

  local u attempt
  for u in "${urls[@]}"; do
    for attempt in 1 2; do
      echo "⬇️ 尝试拉取代码 ($u, 第 ${attempt} 次)..."
      if timeout 35 git -C "$APP_DIR" fetch --prune "$u" "+refs/heads/main:refs/remotes/origin/main"; then
        echo "✅ 代码拉取成功 ($u)"
        return 0
      fi
      echo "⚠️ 拉取失败 ($u, 第 ${attempt} 次)"
      sleep 2
    done
  done

  echo "❌ 所有 Git 源均拉取失败！"
  return 1
}

install_deps_with_fallback() {
  echo "📦 安装/同步 Node 依赖..."
  local registries=(
    ""
    "https://registry.npmmirror.com"
    "https://mirrors.tencentyun.com/npm"
    "https://registry.npmjs.org"
  )
  local reg
  for reg in "${registries[@]}"; do
    if [ -z "$reg" ]; then
      echo "  -> 使用服务器默认 npm 源..."
      if (cd "$APP_DIR" && npm install --no-audit --no-fund); then
        echo "✅ 依赖安装成功（默认源）"
        return 0
      fi
    else
      echo "  -> 切换镜像源重试: $reg"
      if (cd "$APP_DIR" && npm install --no-audit --no-fund --registry="$reg"); then
        echo "✅ 依赖安装成功 ($reg)"
        return 0
      fi
    fi
  done
  echo "❌ 所有 npm 源均安装失败！"
  return 1
}

verify_dist_dir() {
  local dir="$1"
  if [ ! -f "$dir/index.html" ]; then
    echo "❌ dist 产物校验失败：缺少 $dir/index.html"
    return 1
  fi
  if ! grep -q "${APP_BASE_PATH}/assets/" "$dir/index.html"; then
    echo "❌ dist 产物校验失败：$dir/index.html 未包含 ${APP_BASE_PATH}/assets/（疑似未用 VITE_BASE_PATH=${APP_BASE_PATH}/ 构建）"
    return 1
  fi
  return 0
}

build_dist_to_dir() {
  local out_dir="$1"
  echo "🔨 在隔离目录构建前端产物: $out_dir"
  mkdir -p "$out_dir"
  (
    cd "$APP_DIR"
    VITE_BASE_PATH="${APP_BASE_PATH}/" npx vite build --outDir "$out_dir" --emptyOutDir
  )
  # 兼容老 commit（旧版 vite.config.ts 的 copy-unbundled-src-assets 硬编码 dist）
  if [ -d "$APP_DIR/src/assets" ] && [ ! -d "$out_dir/src/assets" ]; then
    cp -a "$APP_DIR/src/assets" "$out_dir/src/assets"
  fi
  verify_dist_dir "$out_dir"
}

atomic_switch_dist() {
  local target_dir="$1"
  verify_dist_dir "$target_dir"

  local dist_path="$APP_DIR/dist"
  local tmp_link="$APP_DIR/.dist.next.$$"
  ln -sfn "$target_dir" "$tmp_link"

  if [ -L "$dist_path" ] || [ ! -e "$dist_path" ]; then
    # 单次 rename(2) 系统调用原子替换软链，0ms 切换、零 404 窗口
    mv -Tf "$tmp_link" "$dist_path"
  else
    # 首次迁移：原 dist 是普通目录，切为软链（仅首次执行一次）
    local legacy_dir="$APP_DIR/.dist.legacy.$$"
    mv "$dist_path" "$legacy_dir"
    mv -Tf "$tmp_link" "$dist_path"
    rm -rf "$legacy_dir"
  fi
  echo "🔗 dist 已原子切换 -> $(readlink -f "$dist_path")"
}

prune_old_releases() {
  local keep="${1:-5}"
  mkdir -p "$RELEASES_DIR"
  local active_real=""
  if [ -e "$APP_DIR/dist" ]; then
    active_real="$(readlink -f "$APP_DIR/dist" 2>/dev/null || true)"
  fi
  local dirs=()
  mapfile -t dirs < <(ls -1dt "$RELEASES_DIR"/dist-* 2>/dev/null || true)
  local kept=0 d real_d
  for d in "${dirs[@]}"; do
    real_d="$(readlink -f "$d" 2>/dev/null || true)"
    if [ -n "$active_real" ] && [ "$real_d" = "$active_real" ]; then
      kept=$((kept + 1))
      continue
    fi
    if [ "$kept" -lt "$keep" ]; then
      kept=$((kept + 1))
    else
      echo "🧹 清理旧前端产物: $d"
      rm -rf "$d"
    fi
  done
}

restart_pm2() {
  if pm2 describe "$PM2_APP" >/dev/null 2>&1; then
    pm2 restart "$PM2_APP" --update-env
  else
    (cd "$APP_DIR" && pm2 start ecosystem.config.cjs --update-env)
  fi
}

get_pm2_meta() {
  pm2 jlist | node -e '
    const list = JSON.parse(require("fs").readFileSync(0, "utf8"));
    const p = list.find((x) => x.name === process.argv[1]);
    if (!p) {
      console.log("MISSING 0 0");
      process.exit(0);
    }
    const st = p.pm2_env?.status || "unknown";
    const pid = Number(p.pid || 0);
    const restarts = Number(p.pm2_env?.restart_time || 0);
    console.log(`${st} ${pid} ${restarts}`);
  ' "$PM2_APP"
}

probe_http_and_api() {
  local base_url="http://127.0.0.1:${APP_PORT}${APP_BASE_PATH}"
  local html_file="/tmp/yqhp-health-html.$$"
  local api_file="/tmp/yqhp-health-api.$$"
  local html_code api_code js_path js_code

  html_code="$(curl -sS --max-time 5 -o "$html_file" -w '%{http_code}' "${base_url}/" 2>/dev/null || true)"
  html_code="${html_code:-000}"
  if [ "$html_code" != "200" ]; then
    rm -f "$html_file" "$api_file"
    echo "HTML_HTTP=${html_code}"
    return 1
  fi

  if ! grep -qi '<!doctype html\|<html' "$html_file" || ! grep -q "${APP_BASE_PATH}/assets/" "$html_file"; then
    rm -f "$html_file" "$api_file"
    echo "HTML_BODY_INVALID"
    return 1
  fi

  js_path="$(grep -oE "${APP_BASE_PATH}/assets/[^\"' )]+\.js" "$html_file" | head -n 1 || true)"
  if [ -z "$js_path" ]; then
    rm -f "$html_file" "$api_file"
    echo "ASSET_JS_NOT_FOUND_IN_HTML"
    return 1
  fi

  js_code="$(curl -sS --max-time 5 -o /dev/null -w '%{http_code}' "http://127.0.0.1:${APP_PORT}${js_path}" 2>/dev/null || true)"
  js_code="${js_code:-000}"
  if [ "$js_code" != "200" ]; then
    rm -f "$html_file" "$api_file"
    echo "ASSET_JS_HTTP=${js_code} (${js_path})"
    return 1
  fi

  api_code="$(curl -sS --max-time 5 --compressed -o "$api_file" -w '%{http_code}' "${base_url}/api/bootstrap" 2>/dev/null || true)"
  api_code="${api_code:-000}"
  if [ "$api_code" != "200" ]; then
    rm -f "$html_file" "$api_file"
    echo "API_HTTP=${api_code}"
    return 1
  fi

  local api_summary
  if ! api_summary="$(node -e '
    const d = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
    if (typeof d.currentDate !== "string" || !Array.isArray(d.players) || d.players.length === 0 || !Array.isArray(d.rooms)) {
      throw new Error("unexpected bootstrap schema");
    }
    console.log(`date=${d.currentDate},players=${d.players.length},rooms=${d.rooms.length}`);
  ' "$api_file" 2>/dev/null)"; then
    rm -f "$html_file" "$api_file"
    echo "API_JSON_INVALID"
    return 1
  fi

  rm -f "$html_file" "$api_file"
  echo "html=200, asset=${js_path}=200, bootstrap=200(${api_summary})"
  return 0
}

health_check() {
  local ready=0 i status pid restarts probe_out
  echo "🩺 开始四维健康检查（PM2 + HTML/静态资源 + /api/bootstrap + 防 crash-loop）..."
  for i in $(seq 1 15); do
    read -r status pid restarts <<< "$(get_pm2_meta)"
    if [ "$status" = "online" ] && [ "$pid" -gt 0 ]; then
      if probe_out="$(probe_http_and_api)"; then
        echo "✅ 服务就绪 (第 ${i} 次, pid=${pid}, restarts=${restarts}): ${probe_out}"
        ready=1
        break
      else
        echo "⏳ 等待接口就绪... (第 ${i}/15 次, pm2=${status}, ${probe_out})"
      fi
    else
      echo "⏳ 等待 PM2 上线... (第 ${i}/15 次, pm2=${status}, pid=${pid}, restarts=${restarts})"
    fi
    sleep 2
  done

  if [ "$ready" -ne 1 ]; then
    echo "❌ 健康检查失败：30s 内服务未就绪！"
    return 1
  fi

  local stable_pid="$pid"
  local stable_restarts="$restarts"
  local half=$(( HEALTH_STABLE_SECONDS / 2 ))
  [ "$half" -lt 2 ] && half=2

  echo "🔍 进入 ${HEALTH_STABLE_SECONDS}s 防 crash-loop 稳态观察窗 (pid=${stable_pid}, restarts=${stable_restarts})..."
  local step
  for step in 1 2; do
    sleep "$half"
    read -r status pid restarts <<< "$(get_pm2_meta)"
    if [ "$status" != "online" ] || [ "$pid" -ne "$stable_pid" ] || [ "$restarts" -ne "$stable_restarts" ]; then
      echo "❌ 检测到进程崩溃或 crash-loop！(期望 online/pid=${stable_pid}/restarts=${stable_restarts}，实际 ${status}/pid=${pid}/restarts=${restarts})"
      return 1
    fi
  done

  if ! probe_out="$(probe_http_and_api)"; then
    echo "❌ 稳态复检接口失败：${probe_out}"
    return 1
  fi

  local nginx_code
  nginx_code="$(curl -sS --max-time 5 -o /dev/null -w '%{http_code}' -H 'Host: 124.221.147.57' "http://127.0.0.1${APP_BASE_PATH}/" 2>/dev/null || true)"
  nginx_code="${nginx_code:-000}"
  if [ "$nginx_code" = "200" ]; then
    echo "🌐 Nginx 本机入口抽检通过 (HTTP 200)"
  else
    echo "⚠️ 警告：Nginx 本机入口返回 HTTP ${nginx_code}（应用 127.0.0.1:${APP_PORT} 已通过）"
  fi

  echo "✅ 深度健康检查与稳态观察全部通过！(pid=${stable_pid}, restarts=${stable_restarts}, ${probe_out})"
  return 0
}

find_cached_release_for_sha() {
  local short_sha="$1"
  local candidates=()
  mapfile -t candidates < <(ls -1dt "$RELEASES_DIR"/dist-"${short_sha}"-* 2>/dev/null || true)
  local c
  for c in "${candidates[@]}"; do
    if [ -d "$c" ] && verify_dist_dir "$c" >/dev/null 2>&1; then
      echo "$c"
      return 0
    fi
  done
  return 1
}

write_release_log() {
  local line="$1"
  mkdir -p "$BACKUP_DIR"
  echo "$(date '+%F %T') | ${line}" >> "$BACKUP_DIR/release-history.log"
}

cmd_status() {
  require_cmd git node pm2 curl
  resolve_env_config
  echo "=== CURRENT HEAD ==="
  git -C "$APP_DIR" log -n 1 --oneline
  echo "=== PREV RELEASE RECORD ==="
  cat "$BACKUP_DIR/prev-release-commit" 2>/dev/null || echo "(none)"
  echo "=== DIST TARGET ==="
  ls -ld "$APP_DIR/dist" 2>/dev/null || echo "(no dist)"
  [ -e "$APP_DIR/dist" ] && echo "real -> $(readlink -f "$APP_DIR/dist")"
  echo "=== PM2 ==="
  pm2 status "$PM2_APP" --no-color || true
  echo "=== DATA DIR ($DATA_DIR) ==="
  ls -lh "$DATA_DIR"
  echo "=== RECENT BACKUPS ==="
  ls -1t "$BACKUP_DIR"/park-hupu-db-*.json 2>/dev/null | head -n 5 || echo "(none)"
  echo "=== RECENT RELEASES ==="
  ls -1dt "$RELEASES_DIR"/dist-* 2>/dev/null | head -n 5 || echo "(none)"
  echo "=== RELEASE HISTORY (LAST 8) ==="
  tail -n 8 "$BACKUP_DIR/release-history.log" 2>/dev/null || echo "(none)"
}

cmd_health() {
  require_cmd node pm2 curl
  resolve_env_config
  health_check
}

cmd_rollback() {
  require_cmd git node npm pm2 curl flock
  acquire_lock
  check_disk_space
  resolve_env_config
  mkdir -p "$BACKUP_DIR" "$RELEASES_DIR"

  local target="$TARGET_ARG"
  if [ -z "$target" ]; then
    if [ -s "$BACKUP_DIR/prev-release-commit" ]; then
      target="$(tr -d ' \r\n' < "$BACKUP_DIR/prev-release-commit")"
    elif [ -s "$HOME/yqhp_last_good_commit" ]; then
      target="$(tr -d ' \r\n' < "$HOME/yqhp_last_good_commit")"
    else
      echo "❌ 未指定目标 commit，且未找到 $BACKUP_DIR/prev-release-commit！"
      echo "最近提交供参考："
      git -C "$APP_DIR" log -n 8 --oneline
      exit 1
    fi
  fi

  if ! [[ "$target" =~ ^[a-fA-F0-9]{4,40}$ ]]; then
    echo "❌ 非法的回滚 commit 格式：$target"
    exit 1
  fi

  if ! git -C "$APP_DIR" cat-file -e "${target}^{commit}" 2>/dev/null; then
    echo "ℹ️ 本地仓库缺少 commit $target，尝试多源拉取..."
    fetch_git_with_fallback
  fi

  local target_full target_short curr_commit curr_short curr_pkg_hash new_pkg_hash deps_changed=0
  target_full="$(git -C "$APP_DIR" rev-parse "${target}^{commit}")"
  target_short="$(git -C "$APP_DIR" rev-parse --short "$target_full")"
  curr_commit="$(git -C "$APP_DIR" rev-parse HEAD)"
  curr_short="$(git -C "$APP_DIR" rev-parse --short HEAD)"
  curr_pkg_hash="$(pkg_hash)"

  echo "⏪ 准备手动回滚：$curr_short -> $target_short ($target_full)"
  backup_runtime_data

  git -C "$APP_DIR" reset --hard "$target_full"
  new_pkg_hash="$(pkg_hash)"

  if [ "$new_pkg_hash" != "$curr_pkg_hash" ] || [ ! -x "$APP_DIR/node_modules/.bin/tsx" ] || [ "$FORCE_NPM_INSTALL" = "1" ]; then
    deps_changed=1
    install_deps_with_fallback
  else
    echo "⚡ package.json 无变化，跳过 npm install"
  fi

  local target_dist=""
  if [ "$FORCE_REBUILD" != "1" ] && target_dist="$(find_cached_release_for_sha "$target_short")"; then
    echo "⚡ 命中历史前端构建缓存（免重编秒切）：$target_dist"
  else
    target_dist="$RELEASES_DIR/dist-${target_short}-$(date +%Y%m%d-%H%M%S)"
    UNPROMOTED_STAGE_DIR="$target_dist"
    build_dist_to_dir "$target_dist"
  fi

  atomic_switch_dist "$target_dist"
  PROMOTED_DIST="$target_dist"
  restart_pm2

  if ! health_check; then
    echo "📋 回滚后健康检查失败，输出最近 60 行日志："
    pm2 logs "$PM2_APP" --lines 60 --nostream || true
    exit 1
  fi

  write_release_log "ROLLBACK | $curr_short -> $target_short | source=$TRIGGER_SOURCE | deps=$deps_changed"
  pm2 status "$PM2_APP" --no-color
  echo "✅ 手动回滚成功！当前线上版本: $(git -C "$APP_DIR" log -n 1 --oneline)"
  echo "💡 提醒：如需同步撤销 GitHub 远端坏提交，请在本地/手机端执行 git revert（严禁 git push --force）。"
}

cmd_deploy() {
  require_cmd git node npm pm2 curl flock
  acquire_lock
  check_disk_space
  resolve_env_config
  mkdir -p "$BACKUP_DIR" "$RELEASES_DIR"

  local prev_commit prev_short prev_pkg_hash prev_dist_real=""
  prev_commit="$(git -C "$APP_DIR" rev-parse HEAD)"
  prev_short="$(git -C "$APP_DIR" rev-parse --short HEAD)"
  prev_pkg_hash="$(pkg_hash)"

  echo "📌 当前线上版本: $prev_short ($prev_commit)"

  # 保护回滚用旧 dist 快照
  if [ -L "$APP_DIR/dist" ]; then
    prev_dist_real="$(readlink -f "$APP_DIR/dist" 2>/dev/null || true)"
  elif [ -d "$APP_DIR/dist" ]; then
    prev_dist_real="$RELEASES_DIR/dist-${prev_short}-prev-$(date +%Y%m%d-%H%M%S)"
    cp -a "$APP_DIR/dist" "$prev_dist_real"
    echo "📦 已归档旧版 dist 快照（用于零 404 回滚）：$prev_dist_real"
  fi

  local deps_touched=0
  local dist_switched=0
  local pm2_restarted=0

  auto_rollback() {
    echo "🚨 触发自动回滚：$prev_short ($prev_commit) ..."
    git -C "$APP_DIR" reset --hard "$prev_commit"

    if [ "$deps_touched" -eq 1 ] || [ ! -x "$APP_DIR/node_modules/.bin/tsx" ]; then
      echo "🔁 检测到依赖在失败部署中被改动，正在还原旧版本 node_modules..."
      install_deps_with_fallback
    fi

    if [ "$dist_switched" -eq 1 ]; then
      if [ -n "$prev_dist_real" ] && verify_dist_dir "$prev_dist_real" >/dev/null 2>&1; then
        atomic_switch_dist "$prev_dist_real"
      else
        local rb_dist="$RELEASES_DIR/dist-${prev_short}-rb-$(date +%Y%m%d-%H%M%S)"
        build_dist_to_dir "$rb_dist"
        atomic_switch_dist "$rb_dist"
      fi
    fi

    if [ "$pm2_restarted" -eq 1 ]; then
      restart_pm2
      if health_check; then
        echo "⏪ 自动回滚完成且健康检查通过：$(git -C "$APP_DIR" log -n 1 --oneline)"
      else
        echo "🆘 严重告警：自动回滚后健康检查仍未通过！请立即 SSH/OrcaTerm 介入排查！"
        pm2 logs "$PM2_APP" --lines 60 --nostream || true
      fi
    else
      echo "⏪ 已安全还原代码与依赖（未触碰线上运行中的服务与 dist）：$(git -C "$APP_DIR" log -n 1 --oneline)"
    fi

    write_release_log "AUTO-ROLLBACK | -> $prev_short | source=$TRIGGER_SOURCE | deps_restored=$deps_touched"
  }

  # 1. 同步代码（优先 Actions 增量 bundle，否则本地缓存/多源 fallback）
  if [ -n "$GIT_BUNDLE" ] && [ -f "$GIT_BUNDLE" ]; then
    echo "📦 从 GitHub Actions 同步的 Git Bundle 导入提交..."
    if ! git -C "$APP_DIR" fetch "$GIT_BUNDLE" "+HEAD:refs/remotes/origin/main"; then
      echo "❌ Git Bundle 导入失败，降级尝试多源拉取..."
      fetch_git_with_fallback
    fi
  elif [ -n "$TARGET_SHA" ] && git -C "$APP_DIR" cat-file -e "${TARGET_SHA}^{commit}" 2>/dev/null; then
    echo "⚡ 目标提交 $TARGET_SHA 已存在于本地仓库，跳过远端 fetch"
  else
    fetch_git_with_fallback
  fi

  local target_ref="${TARGET_SHA:-refs/remotes/origin/main}"
  local new_commit new_short
  new_commit="$(git -C "$APP_DIR" rev-parse "${target_ref}^{commit}")"
  new_short="$(git -C "$APP_DIR" rev-parse --short "$new_commit")"

  if [ "${SKIP_IF_SAME_HEAD:-0}" = "1" ] && [ "$prev_commit" = "$new_commit" ]; then
    echo "ℹ️ 线上已是目标版本 $new_short，跳过重复自动部署（避免与电脑端直推重复重启）"
    exit 0
  fi

  backup_runtime_data

  git -C "$APP_DIR" reset --hard "$new_commit"
  echo "📦 准备部署版本: $(git -C "$APP_DIR" log -n 1 --oneline)"

  # 2. 按需安装依赖（若变更则标记 deps_touched，失败自动回滚 node_modules）
  local new_pkg_hash
  new_pkg_hash="$(pkg_hash)"
  if [ "$new_pkg_hash" != "$prev_pkg_hash" ] || [ ! -x "$APP_DIR/node_modules/.bin/tsx" ] || [ "$FORCE_NPM_INSTALL" = "1" ]; then
    deps_touched=1
    if ! install_deps_with_fallback; then
      auto_rollback
      exit 1
    fi
  else
    echo "⚡ package.json 无变化，跳过 npm install"
  fi

  # 3. 准备前端产物（优先 Actions 预构建产物，否则隔离目录本地构建）
  local new_dist_dir=""
  if [ -n "$PREBUILT_DIST" ] && [ -d "$PREBUILT_DIST" ]; then
    new_dist_dir="$PREBUILT_DIST"
    UNPROMOTED_STAGE_DIR="$new_dist_dir"
    if ! verify_dist_dir "$new_dist_dir"; then
      auto_rollback
      exit 1
    fi
    echo "⚡ 校验通过，使用 Actions 预构建产物: $new_dist_dir"
  else
    new_dist_dir="$RELEASES_DIR/dist-${new_short}-$(date +%Y%m%d-%H%M%S)"
    UNPROMOTED_STAGE_DIR="$new_dist_dir"
    if ! build_dist_to_dir "$new_dist_dir"; then
      auto_rollback
      exit 1
    fi
  fi

  # 4. 原子切换 dist（零 404）
  if ! atomic_switch_dist "$new_dist_dir"; then
    auto_rollback
    exit 1
  fi
  dist_switched=1

  # 5. 重启 PM2 单实例（严禁操作其他项目）
  echo "🚀 重启 PM2 服务 ($PM2_APP)..."
  pm2_restarted=1
  if ! restart_pm2; then
    auto_rollback
    exit 1
  fi

  # 6. 四维深度健康检查 + 防 crash-loop 稳态观察
  if ! health_check; then
    echo "📋 最近 60 行错误与运行日志："
    pm2 logs "$PM2_APP" --lines 60 --nostream || true
    auto_rollback
    exit 1
  fi

  # 7. 部署成功留痕（仅当版本确实推进时才更新 prev-release-commit，防重复部署覆盖上一稳定版）
  PROMOTED_DIST="$new_dist_dir"
  if [ "$prev_commit" != "$new_commit" ]; then
    printf '%s\n' "$prev_commit" > "$BACKUP_DIR/prev-release-commit.tmp"
    mv -f "$BACKUP_DIR/prev-release-commit.tmp" "$BACKUP_DIR/prev-release-commit"
    echo "📝 已记录上一稳定版本: $prev_short ($prev_commit) -> $BACKUP_DIR/prev-release-commit"
  else
    echo "ℹ️ 重复部署同一 commit ($new_short)，保留原有 prev-release-commit 不覆盖"
  fi

  write_release_log "DEPLOY | $prev_short -> $new_short | source=$TRIGGER_SOURCE | deps=$deps_touched"
  prune_old_releases 5
  pm2 status "$PM2_APP" --no-color
  echo "🎉 部署成功！当前线上版本: $(git -C "$APP_DIR" log -n 1 --oneline)"
}

case "$ACTION" in
  deploy)
    cmd_deploy
    ;;
  rollback)
    cmd_rollback
    ;;
  status)
    cmd_status
    ;;
  health)
    cmd_health
    ;;
  *)
    echo "❌ 不支持的动作: $ACTION（允许：deploy | rollback | status | health）"
    exit 1
    ;;
esac

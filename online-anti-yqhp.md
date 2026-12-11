# YQHP 统一发版与回滚指南（手机端 & 电脑端共用）

本指南统一管理 **手机端 Antigravity** 与 **电脑端 Antigravity** 的发版、数据切库/热备、验收与回滚流程。
**新开对话直接发：`先看 online-anti-yqhp.md`，即可恢复全部统一约定。**

---

## 1. 统一架构（一套引擎、一个入口、自动选路）

手机端与电脑端不再分两套命令，全部收敛到 **同一套脚本与同一套线上标准**（底层数据已升级为基于 Node 22 内置 `node:sqlite` 的 **SQLite WAL 双库架构**，零新增 npm 依赖）：

- **自动 Push-to-Deploy（手机端 & 电脑端推代码即上线，永久免费、不受 GitHub Actions 账单限制）**：
  - 仓库 `Lyonoo1/YQHP` 已配置 **GitHub Webhook** → `http://124.221.147.57/yqhp-deploy-hook`（由腾讯云独立 PM2 进程 `yqhp-webhook` 监听 `127.0.0.1:3109`，强制 **HMAC-SHA256** 验签，与 `yqhp` 主进程隔离，即使主服务崩溃也能自动拉起修复或回滚）。
  - 推送非纯 `.md` 改动到 `origin/main`（或在 commit message 中带 `[deploy]`）→ GitHub 1 秒内投递 Webhook → 腾讯云自动执行 `ops/deploy-server.sh deploy`（内置连续 push 合并队列与 `SKIP_IF_SAME_HEAD=1` 去重，自动收敛到最新提交，约 15 秒零 404 完成上线）。
  - 手机端需要紧急回滚且无 SSH 时：**直接 `git revert --no-edit HEAD && git push origin main`**，Webhook 自动触发降级部署（若跨 SQLite → JSON 架构还会自动执行无损逆向导出），约 15 秒把线上切回稳定版本！
- **统一 CLI 入口**：[`ops/release.sh`](ops/release.sh)（已映射为 `package.json` 的 `npm run deploy` / `deploy:push` / `rollback` / `prod:status` / `prod:health`）
  - **电脑端（可免密 SSH 直连腾讯云）**：自动识别 SSH 可达 → 本地跑 `npm run lint && npm run build:yqhp` → 生成增量 `git bundle` + `rsync --link-dest` 预构建产物 → 管道执行最新 `ops/deploy-server.sh` → 公网验收通过后再延迟推送 `origin/main`（杜绝本地 push 与旧版 Webhook 抢锁）。
  - **手机端（无 SSH 权限的云端环境）**：
    - 未配额外环境变量：`npm run deploy:push`（或直接 `git push origin main`）自动校验推送，由 **GitHub Webhook** 自动完成上线并做公网验收；
    - 配置了 `YQHP_WEBHOOK_SECRET` 时：`npm run deploy` / `npm run rollback [SHA]` / `npm run prod:status` 直接走带 ±120s 防重放签名的 `/yqhp-deploy-hook/action` & `/status` 远程操控并回传服务器执行日志；
    - 也可切 `--mode actions` 走 [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml)（GitHub 账单解锁后可用）。
- **唯一服务器端执行引擎**：[`ops/deploy-server.sh`](ops/deploy-server.sh)（无论是 GitHub Webhook、GitHub Actions、电脑 SSH 还是腾讯云 OrcaTerm 应急，全部执行同一套逻辑）：
  - `flock` 并发互斥锁 + 磁盘空间预检（≥500MB）+ `.env`/`DATA_DIR` 强校验
  - **SQLite WAL 在线热备**：每次发版/回滚自动调用 [`ops/backup-sqlite.sh`](ops/backup-sqlite.sh) `--mode deploy`，使用 `VACUUM INTO` 在不停服的情况下热备 `yqhp.db`（留 20 份）与 `analytics/analytics.db`（留 7 份），自动执行 `PRAGMA quick_check(1)` 验真，并独立备份 `.ai-master.key`（`0600`，留 20 份）与 `.env.bak`；服务器另由 [`ops/install-backup-cron.sh`](ops/install-backup-cron.sh) 配置每日 `03:30` 定时热备到 `~/yqhp-backups/daily/`（各留 14 天）。（首次迁移前仍兼容旧 JSON 备份）
  - **首次 JSON → SQLite 无损切库门禁**：若检测到 `DATA_DIR/park-hupu-db.json` 存在且尚无 `yqhp.db`，自动短暂停服（~3 秒）刷盘落定异步写队列 → 整目录打包冷备 `pre-sqlite-migration-*.tar.gz` → 调用 `scripts/migrate-json-to-sqlite.ts` 事务迁移并逐表对账校验（`PARITY_OK`）；任一环节失败自动归档半成品 `.db*` 并恢复原 JSON 服务，原 JSON/JSONL 文件只读保留不动。
  - **跨架构回滚/降级无损逆向导出门禁**：无论是 `npm run rollback` 还是 `git revert && git push` 退回到 SQLite 之前的旧版 JSON 提交，引擎都会在切代码前停服并调用 `scripts/export-sqlite-to-json.ts` 将上线期间写入 SQLite 的最新数据无损逆向导出回 `park-hupu-db.json` / `archives/` / `ai-store.json` / `ai-comment-prompts.json` / `analytics/*`，同时将 `.db*` 安全归档至 `~/yqhp-backups/rolled-back-sqlite-<ts>/`（确保后续再次升 SQLite 时从最新 JSON 重迁）。若回滚/降级中途任一步骤失败，自动将 `.db*` 原样移回并拉起原 SQLite 服务。
  - 按 `package.json` 依赖字段（`dependencies`/`devDependencies` 等）SHA256 自动判断是否需要 `npm install`（仅改 `scripts` 零重装、秒切回滚；内置多源 npm fallback；失败自动连带回滚 `node_modules`）
  - 前端产物落盘 `/home/ubuntu/yqhp-releases/dist-<sha>-<ts>`（留 5 份），通过软链 `~/yqhp/dist` 单次 `mv -Tf` **0ms 原子切换（零 404 窗口）**
  - **四维深度健康检查 + 6s 防 crash-loop 稳态观察**（PM2 `online` + `/yqhp/` 200 与首屏 JS 200 + `/api/bootstrap` 非空 JSON + 6s 内 PID/重启次数无漂移）；任一步失败自动回滚并复检健康

---

## 2. 线上环境事实基准（勿改动）

- **GitHub 仓库**：`Lyonoo1/YQHP`（默认分支：`main`）
- **线上入口**：`http://124.221.147.57/yqhp/`（Nginx 反代到 `127.0.0.1:3108`，子路径 `BASE_PATH=/yqhp`）
- **Webhook 入口**：`http://124.221.147.57/yqhp-deploy-hook`（独立 PM2 进程 `yqhp-webhook`，监听 `127.0.0.1:3109`，配置与密钥在 `/home/ubuntu/yqhp-webhook/.env` 权限 `600`，日志在 `/home/ubuntu/yqhp-webhook/last-run.log`）
- **服务器**：腾讯云 `ubuntu@124.221.147.57`，代码目录 `/home/ubuntu/yqhp`，PM2 单实例 `fork` 进程名 `yqhp`（`ecosystem.config.cjs` 已配置 `NODE_OPTIONS=--disable-warning=ExperimentalWarning`）
- **真实数据目录**：`DATA_DIR=/home/ubuntu/yqhp-data`（**不在 `~/yqhp/data/`**；SQLite WAL 双库：`yqhp.db`、`analytics/analytics.db`；独立加密主密钥 `.ai-master.key` 权限 `0600`；本地头像 `avatars/`；首次切库前的遗留 JSON/JSONL 仅作只读冷备保留，不再写入）
- **备份与留痕目录**：`/home/ubuntu/yqhp-backups`（发版 `VACUUM INTO` 热备 `yqhp-db-*.sqlite` 留 20 份、`analytics-db-*.sqlite` 留 7 份、`ai-master-key-*.key` 留 20 份；每日 03:30 定时热备 `daily/` 各留 14 天；首次切库冷备 `pre-sqlite-migration-*.tar.gz`；跨架构回滚留存 `rolled-back-sqlite-*/`、`pre-rollback-legacy-json-*.tar.gz`、`pre-revert-legacy-json-*.tar.gz`；`.env.bak`、`prev-release-commit`、`release-history.log`）
- **前端版本目录**：`/home/ubuntu/yqhp-releases/dist-*`（`~/yqhp/dist` 为软链）
- **统一脚本资产**：`ops/release.sh`、`ops/deploy-server.sh`、`ops/backup-sqlite.sh`、`ops/install-backup-cron.sh`、`ops/webhook-server.mjs`、`.github/workflows/deploy.yml`、`scripts/migrate-json-to-sqlite.ts`、`scripts/export-sqlite-to-json.ts`
- **开发规范**：改前端 UI/交互前先读根目录 `PROJECT_GUIDELINES.md`；禁止提交 `package-lock.json`、`data/` 及本地临时调试脚本（如 `scripts/seed-mock.ts`）；正式迁库/导出工具 `scripts/migrate-json-to-sqlite.ts` 与 `scripts/export-sqlite-to-json.ts` 需纳入仓库管理。

---

## 3. 统一日常发版、热备与回滚操作（手机 & 电脑通用）

### 统一 CLI 指令（两端一模一样）
```bash
# 手机端最简发版：校验构建后直接 push，GitHub Webhook 1 秒触发腾讯云自动部署！
npm run lint && npm run build:yqhp && git push origin main

# 电脑/手机统一一键发版（电脑走 SSH 预构建直推并延迟 push，手机自动走 Webhook 推送并公网验收）
npm run deploy:push

# 一键回滚到上一稳定版（电脑走 SSH / 手机带 YQHP_WEBHOOK_SECRET 走签名 Webhook；跨 SQLite→JSON 自动无损逆向导出）
npm run rollback
npm run rollback -- <commit_sha>

# 手机端免密钥紧急回滚（直接生成反向提交，Webhook 约 15 秒自动切回；若撤销 SQLite 改造同样触发无损逆向导出门禁）
git revert --no-edit HEAD && git push origin main

# 查看线上版本、SQLite 行数/WAL 状态、发版与每日热备、发布历史 & 执行深度健康检查
npm run prod:status
npm run prod:health
```

### 数据库迁移 / 热备 / 定时任务指令
```bash
# 本地或服务器手工执行 SQLite 在线热备（VACUUM INTO + PRAGMA quick_check(1)）
npm run db:backup
# 安装/更新服务器每日 03:30 定时热备 Cron（留 14 天）并立刻试跑一次
ssh ubuntu@124.221.147.57 "bash ~/yqhp/ops/install-backup-cron.sh && bash ~/yqhp/ops/backup-sqlite.sh --mode daily"

# 手工迁库 / 仅对账 / 逆向导出（支持 --data-dir <dir>）
npm run db:migrate -- --data-dir <dir>
npm run db:verify -- --data-dir <dir>
npm run db:export-json -- --data-dir <dir>
```

> 可选手动指定通道：`bash ops/release.sh deploy --mode ssh|webhook|webhook-push|actions|standalone`。

### GitHub 网页端兜底（手机无命令行时）
- **Webhook 重放触发部署**：`https://github.com/Lyonoo1/YQHP/settings/hooks` → 点进 `124.221.147.57/yqhp-deploy-hook` → **Recent Deliveries** → **Redeliver**。
- **Actions 网页触发（账单解锁后可用）**：`https://github.com/Lyonoo1/YQHP/actions/workflows/deploy.yml` → **Run workflow** → `action` 选 `deploy` 或 `rollback`。

---

## 4. 紧急回滚与极端异常兜底预案

### 场景 1：构建失败 / 首次切库对账失败 / 启动崩溃 / 6 秒内 crash-loop
- `ops/deploy-server.sh` 自动回滚代码、按需还原 `node_modules`、0ms 切回旧 `dist`、重启 `yqhp` 并复检健康，**线上零数据丢失**。
- 若发生在首次 JSON → SQLite 切库阶段，自动将半成品 `.db*` 移入 `~/yqhp-backups/failed-sqlite-cutover-<ts>/`，保持原 JSON/JSONL 毫发无伤并重启旧版 JSON 服务。
- 若发生在 SQLite → JSON 降级阶段，自动将归档的 `.db*` 原样移回 `$DATA_DIR` 并恢复原 SQLite 服务。

### 场景 2：健康检查通过，但线上业务/交互异常（R1：默认首选）
- 立即执行 `npm run rollback`（或 `npm run rollback -- <SHA>`，手机网页端选 `rollback`）。
- 若目标 `<SHA>` 为 SQLite 改造前的旧 JSON 版，`ops/deploy-server.sh` 会自动停服 → 将上线期间 SQLite 写入的最新评分/评论/约球/AI/埋点数据无损逆向导出回旧 JSON/JSONL → 归档移开 `.db*` 到 `~/yqhp-backups/rolled-back-sqlite-<ts>/` → 切回旧代码与缓存 `dist` 并重启验收（**期间新数据零丢失**）。
- 如 SQLite 本身已损坏、需要跳过逆向导出直接退回切库前冷备 JSON，可在服务端加环境变量 `SKIP_SQLITE_REVERSE_EXPORT=1` 执行。
- 线上止血后，用 `git revert --no-edit <坏提交SHA> && git push origin main` 对齐远端仓库（**严禁 `git push --force`**）。
- **电脑端重要顺序提醒**：若要撤销 SQLite 升级提交，电脑端**务必先执行 `npm run rollback` 完成线上逆向导出与归档**，再 `git revert` 对齐仓库（或直接 `git revert --no-edit <SQLITE_SHA> && git push origin main` 交由腾讯云 Webhook 执行服务器端 SQLite 版 `deploy-server.sh`）；**切勿跳过 `npm run rollback` 直接在电脑端执行 `git revert <SQLITE_SHA> && npm run deploy:push`**（本地回退后经 SSH 管道传入的是旧版 `deploy-server.sh`，会绕过无损逆向导出门禁）。

### 场景 3：GitHub Actions 挂了 / 账号账单锁定 / SSH 不可达
- **排查 Actions 几秒内秒红**：用 `gh api /repos/Lyonoo1/YQHP/actions/runs/<run_id>/jobs` 查 annotation（如提示 `billing issue`，去 `https://github.com/settings/billing` 解锁）。
- **电脑端**：直接运行 `npm run deploy` / `npm run rollback`（自动走 SSH 通道，不依赖 Actions）。
- **手机端 / 无 SSH 时**：打开腾讯云控制台 **OrcaTerm** 直接调用同一引擎（内置 GitHub 直连 → `ghfast.top` → `gh-proxy.com` 多源 fallback）：
  ```bash
  bash ~/yqhp/ops/deploy-server.sh deploy
  bash ~/yqhp/ops/deploy-server.sh rollback [SHA]
  bash ~/yqhp/ops/deploy-server.sh status
  ```

### 场景 4：数据被误操作污染或 SQLite 库损坏（触发 Fail-Fast），需恢复 SQLite 快照（R2，OrcaTerm / SSH）
> SQLite 运行在 WAL 模式，且打开时强制 `PRAGMA quick_check(1)` Fail-Fast 保护（绝不静默用 Mock 覆盖）。**恢复快照前必须先验真目标 `.sqlite` 备份、再 `pm2 stop yqhp`、留存含 `-wal`/`-shm` 的事故现场并清理旧 `-wal`/`-shm` 后再原子替换！**

```bash
# 1. 查看发版热备与每日凌晨热备
ls -lh ~/yqhp-backups/yqhp-db-*.sqlite ~/yqhp-backups/daily/yqhp-db-*.sqlite 2>/dev/null | tail -n 15

# 2. 验真 -> 停服 -> 留现场 -> 清 WAL/SHM -> 原子替换 -> 用统一引擎启动验收（子 shell 防误粘贴退出终端）
(
set -euo pipefail
# 默认保持当前 SQLite 代码版本（仅回滚数据快照）；切勿留空以免误退回 pre-SQLite 旧 JSON 提交
TARGET="$(git -C /home/ubuntu/yqhp rev-parse HEAD)"
BACKUP="/home/ubuntu/yqhp-backups/<yqhp-db-YYYYMMDD-HHMMSS.sqlite>"
DB="/home/ubuntu/yqhp-data/yqhp.db"

test -s "$BACKUP"
node --disable-warning=ExperimentalWarning -e '
  const { DatabaseSync } = require("node:sqlite");
  const db = new DatabaseSync(process.argv[1], { readOnly: true });
  try {
    const status = Object.values(db.prepare("PRAGMA quick_check(1)").get() || {})[0];
    if (status !== "ok") throw new Error("quick_check=" + status);
    const users = Object.values(db.prepare("SELECT COUNT(*) AS c FROM users").get() || {})[0];
    console.log("BACKUP_VALID quick_check=ok users=" + users);
  } finally { db.close(); }
' "$BACKUP"

pm2 stop yqhp

TS="$(date +%F-%H%M%S)"
SCENE_DIR="$HOME/yqhp-backups/pre-rollback-sqlite-${TS}"
mkdir -p "$SCENE_DIR"
for f in yqhp.db yqhp.db-wal yqhp.db-shm; do
  if [ -f "/home/ubuntu/yqhp-data/$f" ]; then
    cp "/home/ubuntu/yqhp-data/$f" "$SCENE_DIR/$f"
    chmod 600 "$SCENE_DIR/$f"
  fi
done
echo "SCENE_SAVED=$SCENE_DIR"

rm -f "${DB}-wal" "${DB}-shm"
cp "$BACKUP" "${DB}.restore.tmp"
chmod 600 "${DB}.restore.tmp"
mv -f "${DB}.restore.tmp" "$DB"

TRIGGER_SOURCE="manual-r2-sqlite-rollback" bash /home/ubuntu/yqhp/ops/deploy-server.sh rollback "$TARGET"
)
```

> 如仅需恢复埋点库 `/home/ubuntu/yqhp-data/analytics/analytics.db`，将上述路径改为 `analytics-db-*.sqlite` 与 `/home/ubuntu/yqhp-data/analytics/analytics.db`（留存并清理 `analytics.db-wal` / `analytics.db-shm`），并将验真查询表从 `users` 改为 `track_events`。

### 场景 5：极端边界情况兜底清单

| 异常场景 | 自动防护 | 手动恢复命令 |
| :--- | :--- | :--- |
| **并发 push / 电脑手机同时发版** | Actions `concurrency: deploy-yqhp-prod` + SSH 延迟 push + Webhook 队列与 `SKIP_IF_SAME_HEAD=1` + 服务器 `flock -w 120 /tmp/yqhp-deploy.lock` | 等待或排查：`fuser /tmp/yqhp-deploy.lock` |
| **服务器磁盘满（<500MB）** | 前置拦截中止写入，防止写坏数据库 | `df -h && du -sh ~/yqhp-backups ~/yqhp-releases ~/.pm2/logs && pm2 flush` |
| **SQLite 文件损坏（Fail-Fast 启动报错）** | 打开时 `PRAGMA quick_check(1)` 拦截中止，严禁静默覆盖 Mock 种子 | 按「场景 4（R2）」从最近 `VACUUM INTO` 热备恢复，或带 `SKIP_SQLITE_REVERSE_EXPORT=1` 回退旧 JSON 冷备 |
| **`.env` 丢失或缺少 `DATA_DIR`** | 前置强校验阻断部署，并已自动保留 `~/yqhp-backups/.env.bak` | `cp ~/yqhp-backups/.env.bak ~/yqhp/.env && chmod 600 ~/yqhp/.env && pm2 restart yqhp --update-env` |
| **`pm2` 进程丢失** | `restart_pm2` 自动 `pm2 start ecosystem.config.cjs --update-env` | `cd ~/yqhp && pm2 start ecosystem.config.cjs --update-env && pm2 save` |

---

## 5. 严禁踩坑红线

1. **严禁直接在线上执行 `npm run build:yqhp`**：`~/yqhp/dist` 是指向 `~/yqhp-releases/dist-*` 的软链，直接覆盖会制造 404 窗口并污染回滚缓存；一切发布与构建必须走 `ops/release.sh` 或 `ops/deploy-server.sh`。
2. **严禁 `pm2 restart all` / `pm2 stop all` / 开启 cluster 模式**：SQLite WAL 为本地文件单实例架构，且同机运行其他项目，只能操作单实例 `yqhp`。
3. **严禁运行中直接覆盖或裸 `cp` 正在写入的 `yqhp.db` / `analytics.db`**：热备一律走 `ops/backup-sqlite.sh`（`VACUUM INTO`）；手动恢复数据前必须先 `pm2 stop yqhp`、留存含 `-wal`/`-shm` 的事故现场并清理旧 `-wal`/`-shm` 后再原子替换。
4. **严禁把备份散落在 `~/` 根目录**：所有备份与留痕统一归档在 `~/yqhp-backups/`。
5. **严禁对 `main` 执行 `git push --force`**：远端撤销一律用 `git revert`。
6. **严禁默认删除 `/home/ubuntu/yqhp-data/` 下的 `yqhp.db`、`analytics/analytics.db`、`.ai-master.key`、`avatars/` 以及首次切库保留的旧 JSON/JSONL 冷备**（冷备至少稳定运行一周确认无需回退后再手工归档清理）。

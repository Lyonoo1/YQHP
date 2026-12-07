# YQHP 统一发版与回滚指南（手机端 & 电脑端共用）

本指南统一管理 **手机端 Antigravity** 与 **电脑端 Antigravity** 的发版、验收与回滚流程。
**新开对话直接发：`先看 online-anti-yqhp.md`，即可恢复全部统一约定。**

---

## 1. 统一架构（一套引擎、一个入口、自动选路）

手机端与电脑端不再分两套命令，全部收敛到 **同一套脚本与同一套线上标准**：

- **自动 Push-to-Deploy（手机端 & 电脑端推代码即上线，永久免费、不受 GitHub Actions 账单限制）**：
  - 仓库 `Lyonoo1/YQHP` 已配置 **GitHub Webhook** → `http://124.221.147.57/yqhp-deploy-hook`（由腾讯云独立 PM2 进程 `yqhp-webhook` 监听 `127.0.0.1:3109`，强制 **HMAC-SHA256** 验签，与 `yqhp` 主进程隔离，即使主服务崩溃也能自动拉起修复或回滚）。
  - 推送非纯 `.md` 改动到 `origin/main`（或在 commit message 中带 `[deploy]`）→ GitHub 1 秒内投递 Webhook → 腾讯云自动执行 `ops/deploy-server.sh deploy`（内置连续 push 合并队列，自动收敛到最新提交，约 15 秒零 404 完成上线）。
  - 手机端需要紧急回滚且无 SSH 时：**直接 `git revert --no-edit HEAD && git push origin main`**，Webhook 15 秒自动把线上切回稳定代码！
- **统一 CLI 入口**：[`ops/release.sh`](ops/release.sh)（已映射为 `package.json` 的 `npm run deploy` / `deploy:push` / `rollback` / `prod:status` / `prod:health`）
  - **电脑端（可免密 SSH 直连腾讯云）**：自动识别 SSH 可达 → 本地跑 `npm run lint && npm run build:yqhp` → 生成增量 `git bundle` + `rsync --link-dest` 预构建产物 → 管道执行 `ops/deploy-server.sh` → 公网验收。
  - **手机端（无 SSH 权限的云端环境）**：
    - 未配额外环境变量：`npm run deploy:push`（或直接 `git push origin main`）自动校验推送，由 **GitHub Webhook** 自动完成上线并做公网验收；
    - 配置了 `YQHP_WEBHOOK_SECRET` 时：`npm run deploy` / `npm run rollback [SHA]` / `npm run prod:status` 直接走带 ±120s 防重放签名的 `/yqhp-deploy-hook/action` & `/status` 远程操控并回传服务器执行日志；
    - 也可切 `--mode actions` 走 [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml)（GitHub 账单解锁后可用）。
- **唯一服务器端执行引擎**：[`ops/deploy-server.sh`](ops/deploy-server.sh)（无论是 GitHub Webhook、GitHub Actions、电脑 SSH 还是腾讯云 OrcaTerm 应急，全部执行同一套逻辑）：
  - `flock` 并发互斥锁 + 磁盘空间预检（≥500MB）+ `.env`/`DATA_DIR` 强校验
  - 自动备份 `/home/ubuntu/yqhp-data/park-hupu-db.json`（含 JSON 校验，留 20 份）、AI 状态与 `.ai-master.key`（留 10 份）、`.env.bak` 到 `/home/ubuntu/yqhp-backups/`
  - 按 `package.json` SHA256 自动判断是否需要 `npm install`（内置多源 npm fallback；失败自动连带回滚 `node_modules`）
  - 前端产物落盘 `/home/ubuntu/yqhp-releases/dist-<sha>-<ts>`（留 5 份），通过软链 `~/yqhp/dist` 单次 `mv -Tf` **0ms 原子切换（零 404 窗口）**
  - **四维深度健康检查 + 6s 防 crash-loop 稳态观察**（PM2 `online` + `/yqhp/` 200 与首屏 JS 200 + `/api/bootstrap` 非空 JSON + 6s 内 PID/重启次数无漂移）；任一步失败自动回滚并复检健康

---

## 2. 线上环境事实基准（勿改动）

- **GitHub 仓库**：`Lyonoo1/YQHP`（默认分支：`main`）
- **线上入口**：`http://124.221.147.57/yqhp/`（Nginx 反代到 `127.0.0.1:3108`，子路径 `BASE_PATH=/yqhp`）
- **Webhook 入口**：`http://124.221.147.57/yqhp-deploy-hook`（独立 PM2 进程 `yqhp-webhook`，监听 `127.0.0.1:3109`，配置与密钥在 `/home/ubuntu/yqhp-webhook/.env` 权限 `600`，日志在 `/home/ubuntu/yqhp-webhook/last-run.log`）
- **服务器**：腾讯云 `ubuntu@124.221.147.57`，代码目录 `/home/ubuntu/yqhp`，PM2 单实例 `fork` 进程名 `yqhp`
- **真实数据目录**：`DATA_DIR=/home/ubuntu/yqhp-data`（**不在 `~/yqhp/data/`**；含 `park-hupu-db.json`、`ai-store.json`、`.ai-master.key`、`ai-comment-prompts.json`、`archives/`、`avatars/`）
- **备份与留痕目录**：`/home/ubuntu/yqhp-backups`（`park-hupu-db-*.json`、`ai-state-*.tar.gz`、`.env.bak`、`prev-release-commit`、`release-history.log`）
- **前端版本目录**：`/home/ubuntu/yqhp-releases/dist-*`（`~/yqhp/dist` 为软链）
- **开发规范**：改前端 UI/交互前先读根目录 `PROJECT_GUIDELINES.md`；禁止提交 `package-lock.json`、`data/`、`scripts/`。

---

## 3. 统一日常发版与回滚操作（手机 & 电脑通用）

### 统一 CLI 指令（两端一模一样）
```bash
# 手机端最简发版：校验构建后直接 push，GitHub Webhook 1 秒触发腾讯云自动部署！
npm run lint && npm run build:yqhp && git push origin main

# 电脑/手机统一一键发版（电脑走 SSH 预构建直推，手机自动走 Webhook 推送并公网验收）
npm run deploy:push

# 一键回滚到上一稳定版（电脑走 SSH / 手机带 YQHP_WEBHOOK_SECRET 走签名 Webhook）
npm run rollback
npm run rollback -- <commit_sha>

# 手机端免密钥紧急回滚（直接生成反向提交，Webhook 15 秒自动把线上切回稳定代码）
git revert --no-edit HEAD && git push origin main

# 查看线上版本/备份/发布历史 & 执行深度健康检查
npm run prod:status
npm run prod:health
```

> 可选手动指定通道：`bash ops/release.sh deploy --mode ssh|webhook|webhook-push|actions|standalone`。

### GitHub 网页端兜底（手机无命令行时）
- **Webhook 重放触发部署**：`https://github.com/Lyonoo1/YQHP/settings/hooks` → 点进 `124.221.147.57/yqhp-deploy-hook` → **Recent Deliveries** → **Redeliver**。
- **Actions 网页触发（账单解锁后可用）**：`https://github.com/Lyonoo1/YQHP/actions/workflows/deploy.yml` → **Run workflow** → `action` 选 `deploy` 或 `rollback`。

---

## 4. 紧急回滚与极端异常兜底预案

### 场景 1：构建失败 / 启动崩溃 / 6 秒内 crash-loop
- `ops/deploy-server.sh` 自动回滚代码、按需还原 `node_modules`、0ms 切回旧 `dist`、重启 `yqhp` 并复检健康，**线上零数据丢失**。

### 场景 2：健康检查通过，但线上业务/交互异常
- 立即执行 `npm run rollback`（或 `npm run rollback -- <SHA>`，手机网页端选 `rollback`）。
- 线上止血后，用 `git revert --no-edit <坏提交SHA> && git push origin main` 对齐远端仓库（**严禁 `git push --force`**）。

### 场景 3：GitHub Actions 挂了 / 账号账单锁定 / SSH 不可达
- **排查 Actions 几秒内秒红**：用 `gh api /repos/Lyonoo1/YQHP/actions/runs/<run_id>/jobs` 查 annotation（如提示 `billing issue`，去 `https://github.com/settings/billing` 解锁）。
- **电脑端**：直接运行 `npm run deploy` / `npm run rollback`（自动走 SSH 通道，不依赖 Actions）。
- **手机端 / 无 SSH 时**：打开腾讯云控制台 **OrcaTerm** 直接调用同一引擎（内置 GitHub 直连 → `ghfast.top` → `gh-proxy.com` 多源 fallback）：
  ```bash
  bash ~/yqhp/ops/deploy-server.sh deploy
  bash ~/yqhp/ops/deploy-server.sh rollback [SHA]
  bash ~/yqhp/ops/deploy-server.sh status
  ```

### 场景 4：新版本写坏业务数据，需要连带回滚 JSON（OrcaTerm / SSH）
> `ParkHupuStore` 开启了异步写盘（`asyncPersistence: true`），**必须先 `pm2 stop yqhp` 再覆盖 JSON**！

```bash
ls -lh ~/yqhp-backups/park-hupu-db-*.json | tail -n 10
BACKUP=~/yqhp-backups/<备份文件名>.json
DB=/home/ubuntu/yqhp-data/park-hupu-db.json
node -e 'const d=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")); if(!Array.isArray(d.users)) throw new Error("invalid"); console.log("OK users="+d.users.length)' "$BACKUP" \
  && pm2 stop yqhp \
  && cp "$DB" ~/yqhp-backups/pre-rollback-$(date +%F-%H%M%S).json \
  && cp "$BACKUP" "${DB}.tmp" && chmod 600 "${DB}.tmp" && mv -f "${DB}.tmp" "$DB" \
  && bash ~/yqhp/ops/deploy-server.sh rollback
```

### 场景 5：极端边界情况兜底清单

| 异常场景 | 自动防护 | 手动恢复命令 |
| :--- | :--- | :--- |
| **并发 push / 电脑手机同时发版** | Actions `concurrency: deploy-yqhp-prod` + 服务器 `flock -w 120 /tmp/yqhp-deploy.lock` 双层互斥 | 等待或排查：`fuser /tmp/yqhp-deploy.lock` |
| **服务器磁盘满（<500MB）** | 前置拦截中止写入，防止写坏数据库 | `df -h && du -sh ~/yqhp-backups ~/yqhp-releases ~/.pm2/logs && pm2 flush` |
| **`.env` 丢失或缺少 `DATA_DIR`** | 前置强校验阻断部署，并已自动保留 `~/yqhp-backups/.env.bak` | `cp ~/yqhp-backups/.env.bak ~/yqhp/.env && chmod 600 ~/yqhp/.env && pm2 restart yqhp --update-env` |
| **`pm2` 进程丢失** | `restart_pm2` 自动 `pm2 start ecosystem.config.cjs --update-env` | `cd ~/yqhp && pm2 start ecosystem.config.cjs --update-env && pm2 save` |

---

## 5. 严禁踩坑红线

1. **严禁直接在线上执行 `npm run build:yqhp`**：`~/yqhp/dist` 是指向 `~/yqhp-releases/dist-*` 的软链，直接覆盖会制造 404 窗口并污染回滚缓存；一切发布与构建必须走 `ops/release.sh` 或 `ops/deploy-server.sh`。
2. **严禁 `pm2 restart all` / `pm2 stop all` / 开启 cluster 模式**：只能操作单实例 `yqhp`。
3. **严禁运行中直接覆盖 `/home/ubuntu/yqhp-data/park-hupu-db.json`**：必须先 `pm2 stop yqhp` 并留事故现场快照。
4. **严禁对 `main` 执行 `git push --force`**：远端撤销一律用 `git revert`。
5. **严禁删除 `/home/ubuntu/yqhp-data/` 下的 `ai-store.json`、`.ai-master.key`、`archives/`、`avatars/`**。

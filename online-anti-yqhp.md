# online-anti-yqhp 操作指南

本指南用于手机端远程使用 **Antigravity** 开发、验证、自动上线及应急回滚 **园区虎扑（YQHP）** 项目。
**新开对话时直接发：`先看 online-anti-yqhp.md`，即可恢复全部环境事实、发版流程与兜底预案。**

---

## 1. 线上环境事实基准（勿改动路径约定）

- **GitHub 仓库**：`Lyonoo1/YQHP`（默认分支：`main`）
- **线上入口**：`http://124.221.147.57/yqhp/`（Nginx 反代到 `127.0.0.1:3108`，子路径 `BASE_PATH=/yqhp`）
- **腾讯云服务器**：`ubuntu@124.221.147.57`（腾讯云控制台 **OrcaTerm** / SSH）
- **线上代码目录**：`/home/ubuntu/yqhp`（全小写）
- **服务进程**：PM2 单实例 `fork`，应用名 `yqhp`（配置 `ecosystem.config.cjs`，监听 `3108`；**同机跑其他服务，严禁 `pm2 restart all` / `stop all` / cluster 模式**）
- **线上真实数据目录**：`DATA_DIR=/home/ubuntu/yqhp-data`（**不在 `~/yqhp/data/`**！由 `/home/ubuntu/yqhp/.env` 指定）
  - 主业务库：`/home/ubuntu/yqhp-data/park-hupu-db.json`
  - AI 配置与主密钥：`/home/ubuntu/yqhp-data/ai-store.json`、`/home/ubuntu/yqhp-data/.ai-master.key`（权限 `600`）、`ai-comment-prompts.json`
  - 永久周榜归档与用户头像：`/home/ubuntu/yqhp-data/archives/`、`/home/ubuntu/yqhp-data/avatars/`
- **统一备份与留痕目录**：`/home/ubuntu/yqhp-backups`
  - 主库备份：`park-hupu-db-*.json`（保留最近 20 份，权限 `600`）
  - AI 状态与密钥备份：`ai-state-*.tar.gz`（保留最近 10 份，权限 `600`）
  - 环境文件备份：`.env.bak`（权限 `600`）
  - 版本留痕：`prev-release-commit`（上一稳定版本 SHA）、`release-history.log`
- **前端产物与原子切换目录**：`/home/ubuntu/yqhp-releases/dist-<sha>-<ts>`（保留最近 5 份），`~/yqhp/dist` 为软链，切换仅需一次 `mv -Tf` 原子替换，**零 404 窗口**。
- **核心开发规范**：修改前端 UI/交互前先读根目录 `PROJECT_GUIDELINES.md`。

---

## 2. 手机端标准开发与自动上线（Push-to-Deploy）

### 第一步：改代码、校验并推送到 `main`

1. 按需求改代码并遵守 `PROJECT_GUIDELINES.md`；涉及 `store.ts` / `aiStore.ts` 持久化结构改动时必须向后兼容。
2. 本地/云端执行类型检查与子路径构建：
   ```bash
   npm run lint && npm run build:yqhp
   ```
3. 提交并推送至 `origin/main`（**不要提交** `package-lock.json`、`data/`、`scripts/`）：
   ```bash
   git add <业务文件> && git commit -m "简明提交说明" && git push origin main
   ```

### 第二步：GitHub Actions 全自动部署（[`.github/workflows/deploy.yml`](.github/workflows/deploy.yml) + [`ops/deploy-server.sh`](ops/deploy-server.sh)）

推送非纯 `.md` 改动到 `main` 后自动执行：
1. **Actions 侧前置闸门**：在 GitHub Runner (Node 22) 完成 `npm install` + `npm run lint` + `npm run build:yqhp`（校验 `dist/index.html` 含 `/yqhp/assets/`），编译失败直接拦截，不碰服务器。
2. **消除国内拉 GitHub 单点故障**：在 Actions 侧生成增量 `git bundle` + `rsync --link-dest` 增量同步预构建 `dist/` 到 `~/yqhp-releases/dist-<sha>-<ts>`（未变图片硬链接复用，不消耗腾讯云 CPU/内存跑 Vite）。
3. **服务器端安全发布（`ops/deploy-server.sh`）**：
   - `flock` 互斥锁 → 磁盘空间校验（≥500MB）→ `.env` 与 `DATA_DIR` 强校验
   - 自动备份 `/home/ubuntu/yqhp-data/park-hupu-db.json` + AI 状态/主密钥 + `.env` 到 `/home/ubuntu/yqhp-backups/`
   - 仅在 `package.json` 变动时执行 `npm install`（内置默认源 → `npmmirror` → `tencentyun` → `npmjs` 自动 fallback）
   - 原子软链切换 `~/yqhp/dist` → `pm2 restart yqhp --update-env`
   - **四维深度健康检查 + 6 秒防 crash-loop 稳态观察**：校验 PM2 `online`、`/yqhp/` HTTP 200 及 `/yqhp/assets/*.js` 可访问、`/yqhp/api/bootstrap` 返回合法非空 JSON、且 6 秒内 PID 无漂移/`restart_time` 无增长。
4. **失败自动回滚**：任一步骤失败（含 6 秒内 crash-loop）自动回退到上一稳定 commit；若期间改动过依赖自动还原 `node_modules`，原子切回旧 `dist`，重启 `yqhp` 并复检健康状态。

### 一次性密钥配置（已配好可跳过）

```bash
# 1. 在腾讯云生成专用密钥并去重写入 authorized_keys（权限 600）
ssh-keygen -t ed25519 -C "github-actions-yqhp" -f ~/.ssh/github_actions_yqhp -N ""
grep -qxF "$(cat ~/.ssh/github_actions_yqhp.pub)" ~/.ssh/authorized_keys || cat ~/.ssh/github_actions_yqhp.pub >> ~/.ssh/authorized_keys
chmod 700 ~/.ssh && chmod 600 ~/.ssh/authorized_keys ~/.ssh/github_actions_yqhp

# 2. 写入 GitHub Repository Secrets（需要 repo 权限）
gh secret set SERVER_HOST --repo Lyonoo1/YQHP --body "124.221.147.57"
gh secret set SERVER_USER --repo Lyonoo1/YQHP --body "ubuntu"
gh secret set SERVER_SSH_KEY --repo Lyonoo1/YQHP < ~/.ssh/github_actions_yqhp
```

---

## 3. 紧急回滚与极端异常兜底预案

### 场景 1：构建失败 / 启动崩溃 / 6 秒内 crash-loop
- **自动兜底**：Workflow 与 `ops/deploy-server.sh` 自动回滚代码、按需还原 `node_modules`、0ms 切回旧 `dist` 并重启验证，**线上不丢数据**。
- **处理**：执行 `gh run view --log-failed` 看报错，修好后重新 push。

### 场景 2：健康检查通过，但线上业务/交互异常（手机端手动一键回滚）

> 优先代码回滚，**不要轻易回滚数据**（避免丢失期间球友的新评分/评论/房间）。

- **方式 A（手机端 Antigravity / `gh` CLI 一键回滚）**：
  ```bash
  # 回滚到上一稳定版本（读取 ~/yqhp-backups/prev-release-commit，命中缓存 dist 免重编秒切）
  gh workflow run deploy.yml -f action=rollback
  # 或回滚到指定历史 commit
  gh workflow run deploy.yml -f action=rollback -f rollback_commit=<commit_hash>
  # 盯回滚进度
  gh run watch
  ```
- **方式 B（GitHub App / 手机浏览器网页端兜底，无需任何 CLI）**：
  1. 打开 `https://github.com/Lyonoo1/YQHP/actions/workflows/deploy.yml`
  2. 点击右上角 **Run workflow**
  3. `action` 选 **`rollback`**，`rollback_commit` 留空（回退上一稳定版）或填指定 7 位 SHA
  4. 点击绿色 **Run workflow**，等待绿勾。
- **回滚后仓库对齐（必做）**：线上止血后，在本地/手机端用 `git revert --no-edit <坏提交SHA> && git push origin main` 正式撤销坏提交（**严禁 `git push --force`**）。

### 场景 3：GitHub Actions 挂了 / 账号账单锁定 / SSH 从外网连不上

- **排查 Actions 异常**：若 workflow 几秒内失败且无日志，用 `gh api /repos/Lyonoo1/YQHP/actions/runs/<run_id>/jobs` 查 annotation（如遇 `account is locked due to a billing issue`，去 `https://github.com/settings/billing` 解锁）。
- **备用路径 A（有本机免密 SSH 时，直接绕过 GitHub Actions）**：
  ```bash
  # 直接用同一套加固引擎部署或回滚（支持多源 Git fallback）
  ssh ubuntu@124.221.147.57 "bash -s -- deploy" < ops/deploy-server.sh
  ssh ubuntu@124.221.147.57 "bash -s -- rollback" < ops/deploy-server.sh
  ```
- **备用路径 B（SSH 也不通，腾讯云控制台 OrcaTerm 终端直连）**：
  ```bash
  # 安全部署（自动按 GitHub 直连 -> ghfast.top -> gh-proxy.com 多源 fallback，隔离构建 + 原子切换）
  bash ~/yqhp/ops/deploy-server.sh deploy
  # 一键回滚（本地已有历史 commit 时完全不依赖外网，断网也能秒回滚！）
  bash ~/yqhp/ops/deploy-server.sh rollback
  # 指定版本回滚 / 查看状态与健康
  bash ~/yqhp/ops/deploy-server.sh rollback <commit_hash>
  bash ~/yqhp/ops/deploy-server.sh status
  ```

### 场景 4：新版本写坏业务数据，需要连带回滚 JSON（OrcaTerm / SSH）

> `ParkHupuStore` 开启了异步写盘（`asyncPersistence: true`），**必须先 `pm2 stop yqhp` 再覆盖 JSON**，否则内存脏状态会瞬间覆写磁盘！

```bash
# 1. 查看最近可用备份（位于 ~/yqhp-backups/）
ls -lh ~/yqhp-backups/park-hupu-db-*.json | tail -n 10

# 2. 校验备份 -> 停服 -> 留事故现场快照 -> 原子覆盖主库（不动 ai-store.json/.ai-master.key/archives/avatars）-> 启服
BACKUP=~/yqhp-backups/<备份文件名>.json
DB=/home/ubuntu/yqhp-data/park-hupu-db.json
node -e 'const d=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")); if(!Array.isArray(d.users)) throw new Error("invalid"); console.log("OK users="+d.users.length)' "$BACKUP" \
  && pm2 stop yqhp \
  && cp "$DB" ~/yqhp-backups/pre-rollback-$(date +%F-%H%M%S).json \
  && cp "$BACKUP" "${DB}.tmp" && chmod 600 "${DB}.tmp" && mv -f "${DB}.tmp" "$DB" \
  && bash ~/yqhp/ops/deploy-server.sh rollback
```

### 场景 5：极端边界情况兜底清单

| 异常场景 | 自动防护机制 | 手动排查与恢复命令 |
| :--- | :--- | :--- |
| **连续多次并发 push / 同时手动操作** | Actions `concurrency: deploy-yqhp-prod` 串行排队 + 服务器 `flock -w 120 /tmp/yqhp-deploy.lock` 双层互斥锁，绝不写坏代码和 `dist` | 等待当前任务完成，或查看占用锁进程：`fuser /tmp/yqhp-deploy.lock` |
| **服务器磁盘满（<500MB）** | `deploy-server.sh` 前置拦截，拒绝写入防写坏数据库 | `df -h && du -sh ~/yqhp-backups ~/yqhp-releases ~/.pm2/logs && pm2 flush`；删旧备份/旧 release 后重试 |
| **`.env` 丢失或缺少 `DATA_DIR`** | 前置强校验直接中止部署（防止服务回退到空的 `~/yqhp/data` 出现“全站清空假象”）；每次部署自动更新 `~/yqhp-backups/.env.bak` | `cp ~/yqhp-backups/.env.bak ~/yqhp/.env && chmod 600 ~/yqhp/.env && pm2 restart yqhp --update-env` |
| **`pm2` 进程丢失或未自启** | `restart_pm2` 自动 fallback 到 `pm2 start ecosystem.config.cjs --update-env` | `cd ~/yqhp && pm2 start ecosystem.config.cjs --update-env && pm2 save` |
| **服务器本地 Git 冲突 / 工作区脏** | `deploy-server.sh` 统一使用 `git reset --hard <target>`（不影响 `.env` 与 `~/yqhp-data/`） | `git -C ~/yqhp status -sb` |

---

## 4. 严禁踩坑红线

1. **严禁 `pm2 restart all` / `pm2 stop all`**：同机运行其他服务，只能操作 `yqhp`。
2. **严禁开启 PM2 cluster 多进程**：必须保持单实例 `fork`。
3. **严禁运行中覆盖 `/home/ubuntu/yqhp-data/park-hupu-db.json`**：必须先 `pm2 stop yqhp` 并留现场快照。
4. **严禁在 `main` 上执行 `git push --force`**：远端撤销一律用 `git revert`。
5. **严禁用 `npm run build` 替代 `npm run build:yqhp`**：缺少 `/yqhp/` 前缀会导致静态资源全 404（脚本已内置拦截）。
6. **严禁随意删除 `/home/ubuntu/yqhp-data/` 下的 `ai-store.json`、`.ai-master.key`、`archives/`、`avatars/`**。

---

## 5. 手机端速查指令

- **发版**：`git push origin main && gh run watch`
- **手动触发发版**：`gh workflow run deploy.yml -f action=deploy && gh run watch`
- **一键回滚上一版**：`gh workflow run deploy.yml -f action=rollback && gh run watch`
- **回滚指定版本**：`gh workflow run deploy.yml -f action=rollback -f rollback_commit=<SHA>`
- **看最近发版记录**：`gh run list --workflow=deploy.yml -L 5`
- **Actions 不可用时兜底（OrcaTerm）**：`bash ~/yqhp/ops/deploy-server.sh deploy` / `rollback`

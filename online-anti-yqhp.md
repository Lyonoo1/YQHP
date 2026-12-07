# online-anti-yqhp 操作指南

本指南用于手机端远程使用 **Antigravity** 开发、验证、上线及应急回滚 **园区虎扑（YQHP）** 项目。
**每次重新登录或新开对话时，直接发一句：`先看 online-anti-yqhp.md`，即可让 Antigravity 快速恢复项目部署约定、开发规范与回滚方案。**

---

## 1. 项目与线上环境速览

- **GitHub 仓库**：`Lyonoo1/YQHP`（默认分支：`main`）
- **线上服务器**：腾讯云轻量应用服务器 `124.221.147.57`（通过腾讯云控制台 **OrcaTerm** 登录，默认用户 `ubuntu`）
- **线上代码目录**：`~/yqhp`（**注意：全小写 `yqhp`**）
- **服务进程管理**：`pm2`（配置文件：`ecosystem.config.cjs`）
  - 应用名：`yqhp`
  - 运行端口：`3108`
  - 访问前缀：`BASE_PATH=/yqhp`（对应前端构建命令 `npm run build:yqhp`）
  - 运行模式：单实例 `fork`（因数据持久化在本地 `data/park-hupu-db.json`，**禁止多实例集群模式**）
- **核心开发规范**：修改前端 UI 或交互前，务必先阅读根目录的 `PROJECT_GUIDELINES.md`（统一复用 `BottomSheetModal`、不放 `X` 关闭按钮等）。

---

## 2. 手机端标准开发与上线流程

### 第一步：在 Antigravity 中改代码并推送到 GitHub

给 Antigravity 下达需求后，Antigravity 应按以下顺序完成：
1. 阅读 `PROJECT_GUIDELINES.md`，确保改动符合项目视觉与弹窗规范。
2. 完成代码修改；如涉及 `data/park-hupu-db.json` 结构变更，必须做好**向后兼容**，并主动提醒上线前备份数据。
3. 执行构建与类型检查，确保无报错：
   ```bash
   npm run lint && npm run build:yqhp
   ```
4. 如需在云端预览页面效果，执行根路径构建并启动预览服务（端口 `3000`）：
   ```bash
   npm run build && npm run start
   ```
5. 确认无误后提交并推送至 `origin/main`：
   ```bash
   git add -A && git commit -m "简明提交说明" && git push origin main
   ```

### 第二步：自动部署到腾讯云（推荐：GitHub Actions 全自动）

仓库已内置 [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml)：
- **自动触发**：每次推送代码到 `main`（非纯 `.md` 文档改动），GitHub Actions 自动 SSH 连上 `124.221.147.57` 执行：
  **记录稳定版本 → 备份 `data/park-hupu-db.json` → 备份旧 `dist` → 拉取代码 → 安装依赖与构建 → 重启 `pm2` → 连续健康检查**。
- **失败自动回滚**：
  - 构建阶段报错：自动还原代码与旧 `dist`，**不重启线上服务**；
  - 重启后健康检查失败：打印最近 50 行报错日志并**自动回滚到上一稳定版本**。
- **Antigravity 远程操控**：配置完成后，Antigravity 可直接通过 `gh` 命令监控部署或远程触发回滚，手机端无需再开 OrcaTerm：
  - 查看部署进度与日志：`gh run list --workflow=deploy.yml -L 5` / `gh run watch`
  - 远程手动触发部署：`gh workflow run deploy.yml -f action=deploy`
  - 远程一键回滚：`gh workflow run deploy.yml -f action=rollback`（或加 `-f rollback_commit=<hash>`）

#### GitHub Actions 一次性配置步骤（仅首次需要，约 2 分钟）

1. **在腾讯云 OrcaTerm 终端生成专用部署密钥并授权**：
   ```bash
   ssh-keygen -t ed25519 -C "github-actions-yqhp" -f ~/.ssh/github_actions_yqhp -N "" && cat ~/.ssh/github_actions_yqhp.pub >> ~/.ssh/authorized_keys && chmod 600 ~/.ssh/authorized_keys && cat ~/.ssh/github_actions_yqhp
   ```
   复制终端输出的完整私钥内容（从 `-----BEGIN OPENSSH PRIVATE KEY-----` 到 `-----END OPENSSH PRIVATE KEY-----`）。

2. **在 GitHub 仓库配置 Secrets**：
   打开 `https://github.com/Lyonoo1/YQHP/settings/secrets/actions`，点击 **New repository secret**，添加以下 3 项：
   - `SERVER_HOST`：`124.221.147.57`
   - `SERVER_USER`：`ubuntu`
   - `SERVER_SSH_KEY`：粘贴第 1 步复制的私钥全文
   - *（可选）* `SERVER_PORT`：默认 `22`，如修改过 SSH 端口则填写。

---

### 备用：手动在腾讯云 OrcaTerm 终端部署

如果尚未配置 GitHub Actions 或需要手工介入，可在腾讯云 **OrcaTerm 终端**执行以下命令。

**推荐：带备份与版本留底的安全上线命令（一键复制）：**
```bash
cd yqhp && git rev-parse HEAD > ~/yqhp_last_good_commit && (cp data/park-hupu-db.json "data/park-hupu-db.json.bak.$(date +%Y%m%d_%H%M%S)" 2>/dev/null || true) && git pull origin main && npm install && npm run build:yqhp && pm2 restart yqhp && sleep 2 && pm2 status yqhp
```
> 作用：自动把当前稳定版本的 commit 写入 `~/yqhp_last_good_commit`，同时备份 `data/park-hupu-db.json`，再执行拉取、安装、构建、重启。全程使用 `&&` 串联，任何前置步骤失败都会中止，不会误重启线上服务。

**精简更新命令（确认无数据风险、仅小改动时可用）：**
```bash
cd yqhp && git pull origin main && npm install && npm run build:yqhp && pm2 restart yqhp
```

### 第三步：上线后快速验收

部署完成后建议确认以下三项：
```bash
pm2 status yqhp && curl -I http://127.0.0.1:3108/yqhp/ && pm2 logs yqhp --lines 30 --nostream
```
- `pm2 status yqhp` 状态为 `online`，且重启次数 `↺` 没有持续飙升；
- `curl -I` 返回 `200 OK`（或正常跳转），无 `502`/`500`；
- 日志无明显异常报错，手机打开线上页面快速点一遍核心功能。

---

## 3. 异常上线与回滚方案

### 场景 A：拉取或构建阶段失败（`npm install` / `npm run build:yqhp` 报错）
- **影响范围**：由于命令使用 `&&` 串联，构建失败时**不会触发 `pm2 restart yqhp`**，线上老版本仍在正常运行。
- **处理方式**：
  1. 无需恐慌，直接把终端报错截图或文本发给 Antigravity 修复并重新推送。
  2. 如果已拉下问题代码想先还原本地代码目录，执行场景 B 的回滚命令即可。

### 场景 B：重启后服务崩溃、接口报错或页面白屏（紧急回滚代码）
- **方式 1：一键回滚到上线前的稳定版本**（配合上面的「安全上线命令」使用）：
  ```bash
  cd yqhp && git reset --hard "$(cat ~/yqhp_last_good_commit)" && npm install && npm run build:yqhp && pm2 restart yqhp && pm2 status yqhp
  ```
- **方式 2：手动指定任意历史稳定 commit 回滚**：
  1. 查看最近 10 条提交记录：
     ```bash
     cd yqhp && git log -n 10 --oneline
     ```
  2. 回滚到目标 `<commit_hash>`：
     ```bash
     cd yqhp && git reset --hard <commit_hash> && npm install && npm run build:yqhp && pm2 restart yqhp
     ```
- **回滚后必做（GitHub 层面同步撤销）**：
  线上紧急恢复服务后，在手机上通知 Antigravity 对 `main` 分支执行 `git revert <问题提交>` 并 `git push origin main`，防止下次 `git pull` 再次把有问题的提交拉回线上。

### 场景 C：新版本导致本地数据异常/损坏（回滚数据文件）
> 注意：必须**先停 pm2 再覆盖数据文件**，防止运行中的进程把内存脏数据写回磁盘。

1. 查看最近的数据备份：
   ```bash
   cd yqhp && ls -lt data/park-hupu-db.json.bak.* | head -n 5
   ```
2. 停服、恢复指定备份并重启（替换 `<备份文件名>`）：
   ```bash
   cd yqhp && pm2 stop yqhp && cp data/<备份文件名> data/park-hupu-db.json && pm2 start yqhp && pm2 status yqhp
   ```

### 场景 D：`git pull` 提示本地文件冲突导致无法拉取
1. 先查看变更状态：`cd yqhp && git status`
2. 确认线上无需要保留的手工修改后，强制与远程 `origin/main` 对齐并重新部署（不影响 `.gitignore` 中的 `data/` 和 `.env`）：
   ```bash
   cd yqhp && git fetch origin && git reset --hard origin/main && npm install && npm run build:yqhp && pm2 restart yqhp
   ```

### 场景 E：`pm2` 进程丢失或环境变量未生效
```bash
cd yqhp && pm2 start ecosystem.config.cjs --update-env && pm2 save
```

---

## 4. 常用线上运维命令速查（OrcaTerm 终端）

- **查看服务状态**：`pm2 status yqhp`
- **查看实时日志**：`pm2 logs yqhp --lines 100`
- **查看当前线上运行版本**：`cd yqhp && git log -n 1 --oneline`
- **清理过旧的数据备份（只保留最近 10 份）**：
  ```bash
  cd yqhp && ls -t data/park-hupu-db.json.bak.* | tail -n +11 | xargs -r rm -f
  ```

---

## 5. 手机端高频快捷指令（直接复制发给 Antigravity）

- **新对话恢复记忆**：
  > 先看 online-anti-yqhp.md 和 PROJECT_GUIDELINES.md
- **提需求并自动推送**：
  > 按 online-anti-yqhp.md 流程，帮我实现「具体需求」，检查构建通过后直接 push 到 main，并给我线上安全上线命令。
- **线上报错排查**：
  > 线上部署/运行报这个错，帮我排查并修复 push：【粘贴 pm2 logs 输出】
- **线上已紧急回滚，让 GitHub 同步撤销**：
  > 线上刚回滚了，帮我检查最新提交并 revert 掉有问题的 commit，push 到 main。

---

## 6. 注意事项

1. **不要改动或删除线上 `data/park-hupu-db.json` 与 `.env`**，二者已被 `.gitignore` 忽略，`git pull` / `git reset --hard` 不会覆盖它们。
2. 线上带 `/yqhp/` 子路径，构建**必须**使用 `npm run build:yqhp`；切勿误用 `npm run build` 覆盖线上静态资源，否则页面资源会 404。
3. 每次大功能上线或数据结构调整前，务必使用带备份的「安全上线命令」，确保代码与数据都能秒级回滚。

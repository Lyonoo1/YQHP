# online-anti-yqhp 操作指南

本指南用于手机端远程使用 **Antigravity** 开发、验证并部署 **园区虎扑（YQHP）** 项目。
**每次重新登录或新开对话时，直接发一句：`先看 online-anti-yqhp.md`，即可让 Antigravity 快速恢复项目部署约定与开发规范。**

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
2. 完成代码修改。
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

### 第二步：在线上服务器拉取并更新部署

> 说明：云端 Antigravity 无法直接 SSH 登录线上服务器，推送完成后需在腾讯云 **OrcaTerm 终端**执行以下命令。

**标准更新部署命令（一键复制）：**
```bash
cd yqhp && git pull origin main && npm install && npm run build:yqhp && pm2 restart yqhp
```

---

## 3. 常用线上运维命令（OrcaTerm 终端）

- **查看服务运行状态**：
  ```bash
  pm2 status yqhp
  ```
- **查看最近 100 行日志（排查报错用）**：
  ```bash
  pm2 logs yqhp --lines 100
  ```
- **首次启动或环境变量变更后重载**：
  ```bash
  cd ~/yqhp && pm2 start ecosystem.config.cjs --update-env
  ```
- **大改前手动备份本地数据**：
  ```bash
  cp ~/yqhp/data/park-hupu-db.json ~/yqhp/data/park-hupu-db.json.bak.$(date +%Y%m%d_%H%M%S)
  ```

---

## 4. 手机端高频快捷指令（直接复制发给 Antigravity）

- **新对话恢复记忆**：
  > 先看 online-anti-yqhp.md 和 PROJECT_GUIDELINES.md
- **提需求并自动推送**：
  > 按 online-anti-yqhp.md 流程，帮我实现「具体需求」，检查构建通过后直接 push 到 main，并给我线上更新命令。
- **只看线上部署命令**：
  > 给我 yqhp 的线上拉取部署命令
- **线上报错排查**：
  > 线上部署/运行报这个错，帮我排查并修复 push：【粘贴 pm2 logs 输出】

---

## 5. 注意事项

1. **不要改动或删除线上 `data/park-hupu-db.json` 与 `.env`**，二者已被 `.gitignore` 忽略，拉取代码不会覆盖。
2. 线上带 `/yqhp/` 子路径，构建**必须**使用 `npm run build:yqhp`；切勿误用 `npm run build` 覆盖线上静态资源，否则静态资源路径会 404。
3. 若线上 `git pull` 提示本地有未提交冲突（通常不该出现），先用 `git status` 检查，确认无重要改动后再处理。

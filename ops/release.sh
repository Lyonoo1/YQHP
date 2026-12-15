#!/usr/bin/env bash
set -euo pipefail

# 园区虎扑（YQHP）手机端 & 电脑端统一发版/回滚总入口
# 自动识别环境：
#   - 可免密 SSH 直连腾讯云（电脑端） -> 本地校验构建 + 增量 git bundle + rsync --link-dest + ops/deploy-server.sh
#   - 无 SSH 直连权限（手机端/云端）  -> 自动走 gh CLI 触发 GitHub Actions (deploy.yml) 并实时盯日志
#
# 用法：
#   bash ops/release.sh deploy [--push] [--mode auto|ssh|actions|standalone]
#   bash ops/release.sh rollback [commit_sha] [--mode auto|ssh|actions]
#   bash ops/release.sh status [--mode auto|ssh|actions]
#   bash ops/release.sh health [--mode auto|ssh|actions]

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
cd "$REPO_ROOT"

REPO_SLUG="${YQHP_REPO:-Lyonoo1/YQHP}"
SERVER_HOST="${YQHP_SERVER_HOST:-124.221.147.57}"
SERVER_USER="${YQHP_SERVER_USER:-ubuntu}"
SERVER_PORT="${YQHP_SERVER_PORT:-22}"
PUBLIC_BASE_URL="${YQHP_PUBLIC_URL:-https://petpalapp.cn/yqhp}"

ACTION="${1:-deploy}"
shift || true

MODE="auto"
DO_PUSH=0
TARGET_COMMIT=""

while [ "$#" -gt 0 ]; do
  case "$1" in
    --push)
      DO_PUSH=1
      shift
      ;;
    --mode)
      MODE="${2:-}"
      shift 2
      ;;
    --mode=*)
      MODE="${1#*=}"
      shift
      ;;
    -h|--help)
      sed -n '3,14p' "$0"
      exit 0
      ;;
    *)
      if [ -z "$TARGET_COMMIT" ]; then
        TARGET_COMMIT="$1"
        shift
      else
        echo "❌ 未知参数: $1"
        exit 1
      fi
      ;;
  esac
done

case "$ACTION" in
  deploy|rollback|status|health) ;;
  *)
    echo "❌ 不支持的子命令: $ACTION（支持：deploy | rollback | status | health）"
    exit 1
    ;;
esac

case "$MODE" in
  auto|ssh|webhook|webhook-push|actions|standalone) ;;
  *)
    echo "❌ 不支持的 --mode: $MODE（支持：auto | ssh | webhook | webhook-push | actions | standalone）"
    exit 1
    ;;
esac

WEBHOOK_BASE_URL="${YQHP_WEBHOOK_URL:-http://${SERVER_HOST}/yqhp-deploy-hook}"
WEBHOOK_SECRET="${YQHP_WEBHOOK_SECRET:-}"

if [ -n "$TARGET_COMMIT" ] && ! [[ "$TARGET_COMMIT" =~ ^[a-fA-F0-9]{4,40}$ ]]; then
  echo "❌ 非法的 commit SHA 格式: $TARGET_COMMIT"
  exit 1
fi

SSH_OPTS=(
  -p "$SERVER_PORT"
  -o BatchMode=yes
  -o ConnectTimeout=6
  -o StrictHostKeyChecking=accept-new
  -o ServerAliveInterval=15
)

can_ssh() {
  ssh "${SSH_OPTS[@]}" "${SERVER_USER}@${SERVER_HOST}" "true" >/dev/null 2>&1
}

can_webhook_health() {
  curl --noproxy "${SERVER_HOST}" -fsS --max-time 4 "${WEBHOOK_BASE_URL}/health" 2>/dev/null | grep -q '"ok":true'
}

resolve_channel() {
  if [ "$MODE" != "auto" ]; then
    echo "$MODE"
    return 0
  fi
  if can_ssh; then
    echo "ssh"
  elif [ -n "$WEBHOOK_SECRET" ]; then
    echo "webhook"
  elif [ "$ACTION" = "deploy" ] && can_webhook_health; then
    echo "webhook-push"
  else
    echo "actions"
  fi
}

NEEDS_DEFERRED_PUSH=0

check_git_clean_and_synced() {
  local defer_push="${1:-0}"
  NEEDS_DEFERRED_PUSH=0

  if ! git diff --quiet || ! git diff --cached --quiet; then
    echo "❌ 本地有未提交的已追踪文件改动，请先 commit 后再发版："
    git status -sb
    exit 1
  fi

  local branch
  branch="$(git rev-parse --abbrev-ref HEAD)"
  if [ "$branch" != "main" ]; then
    echo "❌ 当前分支为 $branch，仅允许从 main 分支发版。"
    exit 1
  fi

  git fetch origin main --quiet
  local local_sha remote_sha
  local_sha="$(git rev-parse HEAD)"
  remote_sha="$(git rev-parse origin/main)"

  if [ "$local_sha" != "$remote_sha" ]; then
    if git merge-base --is-ancestor "$remote_sha" "$local_sha"; then
      if [ "$DO_PUSH" -eq 1 ]; then
        if [ "$defer_push" -eq 1 ]; then
          NEEDS_DEFERRED_PUSH=1
          echo "ℹ️ SSH 预构建模式：将在服务器部署验收通过后再推送 origin/main (${remote_sha:0:7}..${local_sha:0:7})，避免与旧版 Webhook 并发抢锁"
        else
          echo "⬆️ 推送最新提交到 origin/main (${remote_sha:0:7}..${local_sha:0:7})..."
          git push origin main
        fi
      else
        echo "❌ 本地 main 领先于 origin/main，请先执行 git push origin main，或使用 npm run deploy:push"
        exit 1
      fi
    else
      echo "❌ 本地 main 落后于或分叉于 origin/main，请先 git pull --ff-only origin main 同步。"
      exit 1
    fi
  fi
}

run_local_build_checks() {
  echo "🔎 执行类型检查与 /yqhp/ 生产构建..."
  npm run lint
  npm run build:yqhp
  if [ ! -f dist/index.html ] || ! grep -q '/yqhp/assets/' dist/index.html; then
    echo "❌ 本地构建产物校验失败：dist/index.html 缺失或未包含 /yqhp/assets/"
    exit 1
  fi
  echo "✅ 本地类型检查与构建通过"
}

check_public_health() {
  echo "🌐 抽检公网入口: ${PUBLIC_BASE_URL}/"
  local code
  code="$(curl -sS --max-time 8 -o /dev/null -w '%{http_code}' "${PUBLIC_BASE_URL}/" 2>/dev/null || true)"
  code="${code:-000}"
  if [ "$code" != "200" ]; then
    echo "❌ 公网首页检查失败: HTTP ${code}"
    return 1
  fi
  curl -sS --max-time 8 --compressed "${PUBLIC_BASE_URL}/api/bootstrap" | node -e '
    const d = JSON.parse(require("fs").readFileSync(0, "utf8"));
    if (typeof d.currentDate !== "string" || !Array.isArray(d.players) || d.players.length === 0) {
      throw new Error("invalid bootstrap response");
    }
    console.log(`✅ 公网验收通过: HTTP 200 | date=${d.currentDate} | players=${d.players.length} | rooms=${d.rooms?.length ?? 0}`);
  '
}

deploy_via_ssh_prebuilt() {
  check_git_clean_and_synced 1
  run_local_build_checks

  local target_sha short_sha ts remote_meta remote_home server_head prev_dist_real stage_dist
  target_sha="$(git rev-parse HEAD)"
  short_sha="$(git rev-parse --short HEAD)"
  ts="$(date +%Y%m%d-%H%M%S)"

  remote_meta="$(ssh "${SSH_OPTS[@]}" "${SERVER_USER}@${SERVER_HOST}" '
    mkdir -p "$HOME/yqhp-releases"
    printf "YQHP_HOME=%s\n" "$HOME"
    printf "YQHP_HEAD=%s\n" "$(git -C "$HOME/yqhp" rev-parse HEAD 2>/dev/null || true)"
    printf "YQHP_DIST=%s\n" "$(readlink -f "$HOME/yqhp/dist" 2>/dev/null || true)"
  ')"
  remote_home="$(printf '%s\n' "$remote_meta" | awk -F= '/^YQHP_HOME=/{print substr($0,11); exit}')"
  server_head="$(printf '%s\n' "$remote_meta" | awk -F= '/^YQHP_HEAD=/{print substr($0,11); exit}')"
  prev_dist_real="$(printf '%s\n' "$remote_meta" | awk -F= '/^YQHP_DIST=/{print substr($0,11); exit}')"
  stage_dist="${remote_home}/yqhp-releases/dist-${short_sha}-${ts}"

  local remote_bundle=""
  if [ "$server_head" != "$target_sha" ]; then
    local bundle_local="/tmp/yqhp-release-${ts}.bundle"
    if [ -n "$server_head" ] \
      && git cat-file -e "${server_head}^{commit}" 2>/dev/null \
      && git merge-base --is-ancestor "$server_head" "$target_sha" 2>/dev/null; then
      git bundle create "$bundle_local" "${server_head}..HEAD" >/dev/null
      echo "📦 生成增量 Git bundle (${server_head:0:7}..${short_sha}): $(du -h "$bundle_local" | awk '{print $1}')"
    else
      git bundle create "$bundle_local" HEAD >/dev/null
      echo "📦 生成完整 Git bundle (${short_sha}): $(du -h "$bundle_local" | awk '{print $1}')"
    fi
    remote_bundle="/tmp/yqhp-release-${ts}.bundle"
    scp -q -P "$SERVER_PORT" -o BatchMode=yes -o StrictHostKeyChecking=accept-new "$bundle_local" "${SERVER_USER}@${SERVER_HOST}:${remote_bundle}"
    rm -f "$bundle_local"
  else
    echo "ℹ️ 服务器已是目标提交 ${short_sha}，跳过 Git bundle 传输"
  fi

  local rsync_args=(-az --delete -e "ssh -p ${SERVER_PORT} -o BatchMode=yes -o StrictHostKeyChecking=accept-new")
  if [ -n "$prev_dist_real" ]; then
    rsync_args+=(--link-dest="$prev_dist_real")
  fi
  rsync "${rsync_args[@]}" dist/ "${SERVER_USER}@${SERVER_HOST}:${stage_dist}/"
  echo "🚀 已增量同步预构建 dist -> ${stage_dist}"

  ssh "${SSH_OPTS[@]}" "${SERVER_USER}@${SERVER_HOST}" \
    "TARGET_SHA=$(printf '%q' "$target_sha") GIT_BUNDLE=$(printf '%q' "$remote_bundle") PREBUILT_DIST=$(printf '%q' "$stage_dist") TRIGGER_SOURCE='unified-cli-ssh' bash -s -- deploy" \
    < ops/deploy-server.sh

  check_public_health

  if [ "$NEEDS_DEFERRED_PUSH" -eq 1 ]; then
    echo "⬆️ 服务器部署验收已通过，同步推送最新提交到 origin/main..."
    git push origin main
  fi
}

deploy_via_ssh_standalone() {
  check_git_clean_and_synced
  ssh "${SSH_OPTS[@]}" "${SERVER_USER}@${SERVER_HOST}" \
    "TRIGGER_SOURCE='unified-cli-standalone' bash -s -- deploy" \
    < ops/deploy-server.sh
  check_public_health
}

watch_latest_actions_run() {
  local prev_run_id="${1:-}"
  local run_id=""
  local i
  for i in $(seq 1 12); do
    run_id="$(gh api "/repos/${REPO_SLUG}/actions/workflows/deploy.yml/runs?event=workflow_dispatch&per_page=1" --jq '.workflow_runs[0].id // empty' 2>/dev/null || true)"
    if [ -n "$run_id" ] && [ "$run_id" != "$prev_run_id" ]; then
      break
    fi
    run_id=""
    sleep 2
  done

  if [ -z "$run_id" ]; then
    echo "⚠️ 未查到刚触发的新 workflow run，请手动执行：gh run list --repo ${REPO_SLUG} --workflow=deploy.yml -L 5"
    exit 1
  fi

  echo "👀 实时跟踪 GitHub Actions Run #${run_id}..."
  if ! gh run watch "$run_id" --repo "$REPO_SLUG" --exit-status; then
    echo "❌ GitHub Actions Run #${run_id} 执行失败！"
    local job_id ann
    job_id="$(gh api "/repos/${REPO_SLUG}/actions/runs/${run_id}/jobs" --jq '.jobs[0].id // empty' 2>/dev/null || true)"
    if [ -n "$job_id" ]; then
      ann="$(gh api "/repos/${REPO_SLUG}/check-runs/${job_id}/annotations" --jq '.[].message' 2>/dev/null || true)"
      if [ -n "$ann" ]; then
        echo "📌 GitHub 系统提示：$ann"
      fi
    fi
    echo "💡 若 Actions 不可用，可直接在腾讯云 OrcaTerm 执行：bash ~/yqhp/ops/deploy-server.sh ${ACTION} ${TARGET_COMMIT}"
    exit 1
  fi
  check_public_health
}

trigger_via_actions() {
  if ! command -v gh >/dev/null 2>&1; then
    echo "❌ 当前环境既无法免密 SSH 直连腾讯云，也未安装 gh CLI。"
    echo "💡 兜底：打开 GitHub Actions 网页手动触发，或在腾讯云 OrcaTerm 执行 bash ~/yqhp/ops/deploy-server.sh ${ACTION}"
    exit 1
  fi

  local prev_run_id=""
  case "$ACTION" in
    deploy)
      check_git_clean_and_synced
      run_local_build_checks
      prev_run_id="$(gh api "/repos/${REPO_SLUG}/actions/workflows/deploy.yml/runs?event=workflow_dispatch&per_page=1" --jq '.workflow_runs[0].id // empty' 2>/dev/null || true)"
      echo "🚀 通过 GitHub Actions 触发自动部署..."
      gh workflow run deploy.yml --repo "$REPO_SLUG" -f action=deploy
      sleep 2
      watch_latest_actions_run "$prev_run_id"
      ;;
    rollback)
      prev_run_id="$(gh api "/repos/${REPO_SLUG}/actions/workflows/deploy.yml/runs?event=workflow_dispatch&per_page=1" --jq '.workflow_runs[0].id // empty' 2>/dev/null || true)"
      echo "⏪ 通过 GitHub Actions 触发远程回滚 ${TARGET_COMMIT:-(上一稳定版)}..."
      if [ -n "$TARGET_COMMIT" ]; then
        gh workflow run deploy.yml --repo "$REPO_SLUG" -f action=rollback -f rollback_commit="$TARGET_COMMIT"
      else
        gh workflow run deploy.yml --repo "$REPO_SLUG" -f action=rollback
      fi
      sleep 2
      watch_latest_actions_run "$prev_run_id"
      ;;
    status)
      gh run list --repo "$REPO_SLUG" --workflow=deploy.yml -L 5
      check_public_health
      ;;
    health)
      check_public_health
      ;;
  esac
}

webhook_signed_post() {
  local endpoint="$1"
  local body_json="$2"
  local ts sig
  ts="$(date +%s)"
  sig="$(WEBHOOK_SECRET="$WEBHOOK_SECRET" node -e '
    const crypto = require("node:crypto");
    const ts = process.argv[1];
    const body = process.argv[2];
    const secret = process.env.WEBHOOK_SECRET || "";
    const hex = crypto.createHmac("sha256", secret).update(`${ts}.${body}`).digest("hex");
    process.stdout.write(`sha256=${hex}`);
  ' "$ts" "$body_json")"

  curl --noproxy "${SERVER_HOST}" -sS --max-time 15 -X POST \
    -H "Content-Type: application/json" \
    -H "X-Yqhp-Timestamp: ${ts}" \
    -H "X-Yqhp-Signature-256: ${sig}" \
    -d "$body_json" \
    "${WEBHOOK_BASE_URL}${endpoint}"
}

poll_webhook_job() {
  local target_job_id="$1"
  local i resp parsed status head_after exit_code
  echo "👀 等待腾讯云 Webhook 任务 #${target_job_id} 完成..."
  for i in $(seq 1 90); do
    sleep 3
    resp="$(webhook_signed_post "/status" "{}" 2>/dev/null || true)"
    parsed="$(node -e '
      try {
        const d = JSON.parse(process.argv[1]);
        const target = process.argv[2];
        if (d.running && d.currentJob && d.currentJob.id === target) {
          console.log("RUNNING");
          process.exit(0);
        }
        if (d.lastJob && d.lastJob.id === target) {
          console.log(`DONE ${d.lastJob.status} ${d.lastJob.exitCode ?? -1} ${d.lastJob.headAfter || d.serverHead || ""}`);
          process.exit(0);
        }
        console.log(d.running ? "RUNNING" : "WAIT");
      } catch {
        console.log("RETRY");
      }
    ' "$resp" "$target_job_id")"
    case "$parsed" in
      DONE*)
        read -r _ status exit_code head_after <<< "$parsed"
        echo "📋 服务器执行日志（尾部）："
        node -e 'const d=JSON.parse(process.argv[1]); console.log(d.logTail || "(empty)");' "$resp"
        if [ "$status" = "success" ]; then
          echo "✅ Webhook 任务 #${target_job_id} 成功 (HEAD=${head_after})"
          return 0
        else
          echo "❌ Webhook 任务 #${target_job_id} 失败 (exitCode=${exit_code})"
          return 1
        fi
        ;;
      *)
        echo "  ⏳ 执行中... (${i}/90)"
        ;;
    esac
  done
  echo "❌ 等待 Webhook 任务超时！"
  return 1
}

trigger_via_webhook() {
  if [ -z "$WEBHOOK_SECRET" ]; then
    echo "❌ 使用 --mode webhook 需要设置环境变量 YQHP_WEBHOOK_SECRET。"
    exit 1
  fi

  case "$ACTION" in
    deploy)
      check_git_clean_and_synced
      run_local_build_checks
      local resp job_id
      resp="$(webhook_signed_post "/action" '{"action":"deploy"}')"
      job_id="$(node -e 'const d=JSON.parse(process.argv[1]); if(!d.ok){console.error(d.error||"failed"); process.exit(1);} console.log(d.jobId||"");' "$resp")"
      poll_webhook_job "$job_id"
      check_public_health
      ;;
    rollback)
      local payload resp job_id
      payload="$(node -e 'console.log(JSON.stringify({action:"rollback", commit: process.argv[1] || ""}))' "$TARGET_COMMIT")"
      resp="$(webhook_signed_post "/action" "$payload")"
      job_id="$(node -e 'const d=JSON.parse(process.argv[1]); if(!d.ok){console.error(d.error||"failed"); process.exit(1);} console.log(d.jobId||"");' "$resp")"
      poll_webhook_job "$job_id"
      check_public_health
      ;;
    status)
      local resp
      resp="$(webhook_signed_post "/status" '{}')"
      node -e '
        const d = JSON.parse(process.argv[1]);
        if (!d.ok) { console.error(d.error || "failed"); process.exit(1); }
        console.log(JSON.stringify({
          running: d.running,
          serverHead: d.serverHead,
          prevReleaseCommit: d.prevReleaseCommit,
          currentJob: d.currentJob,
          lastJob: d.lastJob
        }, null, 2));
        if (d.logTail) {
          console.log("=== LAST LOG TAIL ===");
          console.log(d.logTail);
        }
      ' "$resp"
      check_public_health
      ;;
    health)
      check_public_health
      ;;
  esac
}

trigger_via_webhook_push() {
  check_git_clean_and_synced
  run_local_build_checks
  echo "🪝 已推送至 origin/main，GitHub Webhook 已自动通知腾讯云开始零 404 构建部署（通常 15~25 秒完成）..."
  echo "⏳ 等待 18 秒后执行公网验收（如未配 YQHP_WEBHOOK_SECRET，也可在 GitHub Settings → Webhooks 查看 202 投递记录）..."
  sleep 18
  check_public_health
}

CHANNEL="$(resolve_channel)"
echo "🧭 统一发版入口：action=${ACTION} | channel=${CHANNEL}"

case "$CHANNEL" in
  ssh)
    case "$ACTION" in
      deploy)
        deploy_via_ssh_prebuilt
        ;;
      rollback)
        ssh "${SSH_OPTS[@]}" "${SERVER_USER}@${SERVER_HOST}" \
          "TRIGGER_SOURCE='unified-cli-ssh-rollback' bash -s -- rollback $(printf '%q' "$TARGET_COMMIT")" \
          < ops/deploy-server.sh
        check_public_health
        ;;
      status)
        ssh "${SSH_OPTS[@]}" "${SERVER_USER}@${SERVER_HOST}" "bash -s -- status" < ops/deploy-server.sh
        check_public_health
        ;;
      health)
        ssh "${SSH_OPTS[@]}" "${SERVER_USER}@${SERVER_HOST}" "bash -s -- health" < ops/deploy-server.sh
        check_public_health
        ;;
    esac
    ;;
  webhook)
    trigger_via_webhook
    ;;
  webhook-push)
    trigger_via_webhook_push
    ;;
  standalone)
    if [ "$ACTION" = "deploy" ]; then
      deploy_via_ssh_standalone
    else
      ssh "${SSH_OPTS[@]}" "${SERVER_USER}@${SERVER_HOST}" \
        "TRIGGER_SOURCE='unified-cli-standalone' bash -s -- $(printf '%q' "$ACTION") $(printf '%q' "$TARGET_COMMIT")" \
        < ops/deploy-server.sh
      check_public_health
    fi
    ;;
  actions)
    trigger_via_actions
    ;;
esac

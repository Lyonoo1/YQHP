import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const PROJECT_ROOT = path.resolve(import.meta.dirname, '..');
const NEW_FILE_MAX_LINES = 500;
const LEGACY_HEADROOM_LINES = 120;

/**
 * 存量超过 500 行的历史文件基线（仅作存量豁免，防止继续向巨石文件堆砌新功能）。
 * 任何不在此名单中的文件（包括所有本次及后续新增的 .ts/.tsx）均严格执行 <= 500 行硬红线。
 */
const LEGACY_BASELINE_LINES: Record<string, number> = {
  'server.ts': 3292,
  'server/admin.test.ts': 810,
  'server/aiCommentAssist.ts': 834,
  'server/aiLeaderboardDigest.ts': 1084,
  'server/aiStore.ts': 1132,
  'server/aiSuggestions.ts': 1061,
  'server/analyticsApi.test.ts': 1019,
  'server/analyticsStore.test.ts': 947,
  'server/analyticsStore.ts': 1017,
  'server/dailyCommentPrompts.ts': 1306,
  'server/db/legacyExport.ts': 589,
  'server/db/legacyMigration.ts': 1549,
  'server/db/mainSchema.ts': 549,
  'server/highlights.test.ts': 517,
  'server/highlightsCommentsStore.ts': 639,
  'server/highlightsMediaStore.ts': 866,
  'server/highlightsStore.ts': 768,
  'server/notifications.test.ts': 509,
  'server/ratings.test.ts': 664,
  'server/rooms.test.ts': 1574,
  'server/sqliteMigration.test.ts': 1188,
  'server/store.ts': 10061,
  'src/App.tsx': 1951,
  'src/components/AdminAiDashboard.tsx': 2132,
  'src/components/AiChatSheet.tsx': 2139,
  'src/components/AuthModal.tsx': 567,
  'src/components/BottomSheetModal.tsx': 547,
  'src/components/DiningRoomCard.tsx': 708,
  'src/components/EditProfileModal.tsx': 1651,
  'src/components/HalfCourtBallSpinModal.tsx': 796,
  'src/components/InviteLinkDialog.tsx': 739,
  'src/components/LeaderboardView.tsx': 1505,
  'src/components/NotificationsSheet.tsx': 971,
  'src/components/PlayerAvatar.tsx': 616,
  'src/components/PlayerDetailSheet.tsx': 1846,
  'src/components/ProfileView.tsx': 753,
  'src/components/RatingFeedView.tsx': 831,
  'src/components/RoomInviteModal.tsx': 603,
  'src/components/RoomsView.tsx': 4519,
  'src/components/StarRating.tsx': 553,
  'src/components/SummaryDigestSheet.tsx': 601,
  'src/components/UserActivityModal.tsx': 1271,
  'src/components/WaterDropPullToRefresh.tsx': 520,
  'src/components/WeeklyVotePanel.tsx': 643,
  'src/components/admin/ai/AiDashboard.tsx': 1102,
  'src/components/admin/ai/AiLogsPage.tsx': 512,
  'src/components/admin/ai/AiModelSheet.tsx': 574,
  'src/components/admin/ai/AiUsagePage.tsx': 768,
  'src/components/admin/ai/AiUserSheet.tsx': 578,
  'src/components/admin/ai/useAiAdmin.ts': 1217,
  'src/components/admin/analytics/AnalyticsCharts.tsx': 831,
  'src/components/admin/analytics/AnalyticsFeaturesPage.tsx': 1242,
  'src/components/admin/analytics/AnalyticsMembersPage.tsx': 640,
  'src/components/admin/analytics/useAnalyticsAdmin.ts': 577,
  'src/components/admin/users/CreateUserSheet.tsx': 633,
  'src/components/admin/users/UserDetailPage.tsx': 723,
  'src/components/admin/users/UserEditSheet.tsx': 1262,
  'src/components/admin/users/UsersGrid.tsx': 540,
  'src/components/admin/users/useAdminUsers.ts': 623,
  'src/components/highlights/HighlightDetailSheet.tsx': 582,
  'src/components/highlights/HighlightFullscreenViewer.tsx': 512,
  'src/components/highlights/HighlightsView.tsx': 515,
  'src/components/ios/List.tsx': 604,
  'src/components/ios/NavigationStack.tsx': 825,
  'src/hooks/useVisualViewportLock.ts': 504,
  'src/lib/api.ts': 1404,
  'src/lib/highlightsApi.ts': 513,
  'src/lib/hupuPosterRenderer.ts': 1173,
  'src/lib/pwaInstall.ts': 527,
  'src/lib/track/queue.ts': 549,
  'src/lib/track/tracker.test.ts': 948,
  'src/lib/track/tracker.ts': 824,
  'src/lib/visualViewport.test.ts': 622,
  'src/lib/visualViewport.ts': 553,
  'src/shared/aiAnalytics.ts': 633,
  'src/shared/aiPrompts.ts': 1054,
  'src/shared/hotCommentTags.test.ts': 895,
  'src/shared/hotCommentTags.ts': 1368,
  'src/shared/hupuQuickSentences.ts': 1518,
  'src/shared/scoring.test.ts': 2035,
  'src/shared/scoring.ts': 2971,
  'src/shared/trackAnalytics.test.ts': 1417,
  'src/shared/trackAnalytics.ts': 2076,
  'src/shared/types.ts': 1433,
};

function collectTsFiles(relDir: string, out: string[]): void {
  const absDir = path.join(PROJECT_ROOT, relDir);
  if (!fs.existsSync(absDir)) return;
  for (const entry of fs.readdirSync(absDir, { withFileTypes: true })) {
    const relPath = path.posix.join(relDir, entry.name);
    if (entry.isDirectory()) {
      collectTsFiles(relPath, out);
    } else if (/\.(ts|tsx)$/.test(entry.name)) {
      out.push(relPath);
    }
  }
}

function countFileLines(relPath: string): number {
  const content = fs.readFileSync(path.join(PROJECT_ROOT, relPath), 'utf8');
  return content.split(/\r?\n/).length;
}

test('all new/non-legacy .ts/.tsx files stay within 500 lines and legacy monoliths do not bloat', () => {
  const files: string[] = ['server.ts'];
  collectTsFiles('src', files);
  collectTsFiles('server', files);

  const violations: string[] = [];
  for (const relPath of files) {
    const lines = countFileLines(relPath);
    const baseline = LEGACY_BASELINE_LINES[relPath];
    if (baseline === undefined) {
      if (lines > NEW_FILE_MAX_LINES) {
        violations.push(`${relPath}: ${lines} lines (limit ${NEW_FILE_MAX_LINES})`);
      }
    } else {
      const cap = baseline + LEGACY_HEADROOM_LINES;
      if (lines > cap) {
        violations.push(
          `${relPath}: ${lines} lines (legacy baseline ${baseline}, max allowed ${cap})`,
        );
      }
    }
  }

  assert.equal(
    violations.length,
    0,
    `Codebase line-limit violations found:\n${violations.join('\n')}`,
  );
});

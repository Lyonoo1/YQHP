import type {
  PublicPlayer,
  SummaryDigestRecord,
} from '../src/shared/types';
import { estimateTokenCount } from '../src/shared/aiAnalytics';
import type { AiStore } from './aiStore';
import {
  defaultSuggestionLlmExecutor,
  type SuggestionLlmExecutor,
} from './aiSuggestions';

export const SUMMARY_DIGEST_LLM_TIMEOUT_MS = 18_000;
export const SUMMARY_DIGEST_LLM_MAX_TOKENS = 240;

export const SYSTEM_SUMMARY_DIGEST_USER: PublicPlayer = {
  id: 'system_summary_digest',
  account: 'SYS_SUMMARY',
  nickname: '早报总结任务',
  jerseyNumber: '00',
  role: 'super_admin',
  hiddenFromRoster: true,
  createdAt: '2026-01-01T00:00:00.000Z',
};

const PRIVACY_DENY_RE = /(登录账号|密码|微信号|手机号|身份证|sk-[A-Za-z0-9._-]+)/i;

export function buildFallbackSummaryLeadIn(digest: Omit<SummaryDigestRecord, 'aiLeadIn' | 'aiSource'>): string {
  const top1 = digest.topPlayers[0];
  const avgNote =
    typeof digest.parkAverageScore === 'number' ? `全园均分 ${digest.parkAverageScore.toFixed(1)}` : '';
  const mostRated = digest.spotlights?.find((s) => s.kind === 'most_rated');

  if (digest.kind === 'weekly') {
    const parts: string[] = [];
    if (digest.weeklyMvpWinner) {
      parts.push(`「${digest.weeklyMvpWinner.nickname}」以 ${digest.weeklyMvpWinner.voteCount} 票当选上周周最佳`);
    } else if (top1) {
      parts.push(`「${top1.nickname}」以 ${top1.averageScore.toFixed(1)} 分领跑上周评分榜`);
    }
    if (digest.weeklyDarkestWinner) {
      parts.push(`「${digest.weeklyDarkestWinner.nickname}」收获上周周最黑`);
    }
    if (parts.length > 0) {
      return `上周全园共收 ${digest.totalRatings} 次评分${avgNote ? `（${avgNote}）` : ''}，${parts.join('，')}，新一周球场继续见真章！`;
    }
    return `上周全园共收 ${digest.totalRatings} 次评分、${digest.totalComments} 条锐评，新一周继续场边见分晓！`;
  }

  if (top1) {
    const extra =
      mostRated && mostRated.playerId !== top1.playerId
        ? `，「${mostRated.nickname}」凭 ${mostRated.metricText} 成为昨日人气焦点`
        : typeof digest.fullScoreCount === 'number' && digest.fullScoreCount > 0
          ? `，全场共轰出 ${digest.fullScoreCount} 个 10 分满分`
          : '';
    return `昨日 ${digest.raterCount} 位球友共给出 ${digest.totalRatings} 次评分${avgNote ? `（${avgNote}）` : ''}，「${top1.nickname}」以 ${top1.averageScore.toFixed(1)} 分强势领跑${extra}。`;
  }
  return `昨日共有 ${digest.raterCount} 位球友参与评分，留下了 ${digest.totalComments} 条场边热评，快来看看昨日战况！`;
}

export async function generateSummaryLeadInWithAi(params: {
  digest: Omit<SummaryDigestRecord, 'aiLeadIn' | 'aiSource'>;
  aiStore?: AiStore | null;
  executor?: SuggestionLlmExecutor;
}): Promise<{ aiLeadIn: string; aiSource: 'ai' | 'fallback' }> {
  const fallback = buildFallbackSummaryLeadIn(params.digest);
  const aiStore = params.aiStore;
  if (!aiStore) {
    return { aiLeadIn: fallback, aiSource: 'fallback' };
  }

  const creds = aiStore.getRuntimeCredentials();
  const pubStatus = aiStore.getPublicStatus();
  if (!creds || !pubStatus.bubbleEnabled) {
    return { aiLeadIn: fallback, aiSource: 'fallback' };
  }

  const executor = params.executor ?? defaultSuggestionLlmExecutor;
  const { digest } = params;
  const topLines = digest.topPlayers
    .slice(0, 5)
    .map((p, idx) => `${idx + 1}. ${p.nickname}(${p.averageScore.toFixed(1)}分/${p.ratingCount}评)`)
    .join('，');
  const spotlightLines = (digest.spotlights ?? [])
    .slice(0, 4)
    .map((s) => `${s.badge}：${s.nickname}(${s.metricText})`)
    .join('；');
  const roomsLine =
    digest.roomsSummary &&
    (digest.roomsSummary.basketballCount > 0 || digest.roomsSummary.diningCount > 0)
      ? `同期活动：约球 ${digest.roomsSummary.basketballCount} 场、聚餐 ${digest.roomsSummary.diningCount} 场（共 ${digest.roomsSummary.participantCount} 人次）`
      : '';
  const voteLine =
    digest.kind === 'weekly'
      ? `周最佳票选冠军：${digest.weeklyMvpWinner ? `${digest.weeklyMvpWinner.nickname}(${digest.weeklyMvpWinner.voteCount}票)` : '暂无'}；周最黑票选冠军：${digest.weeklyDarkestWinner ? `${digest.weeklyDarkestWinner.nickname}(${digest.weeklyDarkestWinner.voteCount}票)` : '暂无'}`
      : '';
  const commentLine = digest.brightestComment
    ? `最亮神评（评${digest.brightestComment.playerNickname}，${digest.brightestComment.likeCount}亮）：${digest.brightestComment.content || '[图片评论]'}`
    : '';

  const systemPrompt =
    '你是“园区虎扑”篮球评分社区的早报主编。请根据给定真实数据，写两句紧凑有梗的中文早报导语（45~90字），融合榜首表现、场边热度或评分氛围，风格轻松幽默带虎扑锐评感、不低俗不人身攻击、绝不编造未出现的球手或数据。只输出导语正文，不要引号、不要标题、不要换行。';
  const userPrompt = [
    digest.kind === 'weekly' ? `【上周评分周报】周期：${digest.rangeLabel}` : `【昨日评分早报】日期：${digest.rangeLabel}`,
    `总评分数：${digest.totalRatings}，参与人数：${digest.raterCount}，热评数：${digest.totalComments}${
      typeof digest.parkAverageScore === 'number' ? `，全园均分：${digest.parkAverageScore.toFixed(1)}` : ''
    }${typeof digest.fullScoreCount === 'number' ? `，满分(10分)次数：${digest.fullScoreCount}` : ''}`,
    `高分前列：${topLines || '暂无'}`,
    spotlightLines ? `场边亮点：${spotlightLines}` : '',
    roomsLine,
    voteLine,
    commentLine,
  ]
    .filter(Boolean)
    .join('\n');

  const startedAt = Date.now();
  try {
    const res = await executor({
      creds,
      systemPrompt,
      userPrompt,
      maxTokens: SUMMARY_DIGEST_LLM_MAX_TOKENS,
      timeoutMs: SUMMARY_DIGEST_LLM_TIMEOUT_MS,
    });
    const cleaned = res.content
      .replace(/<think>[\s\S]*?<\/think>/gi, '')
      .replace(/^["“「]+|["”」]+$/g, '')
      .replace(/[\r\n]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    const hasExactUsage =
      typeof res.promptTokens === 'number' && typeof res.completionTokens === 'number';
    const promptTokens = hasExactUsage
      ? res.promptTokens!
      : estimateTokenCount(systemPrompt + userPrompt);
    const completionTokens = hasExactUsage
      ? res.completionTokens!
      : estimateTokenCount(cleaned);
    aiStore.recordUsage({
      user: SYSTEM_SUMMARY_DIGEST_USER,
      model: creds.model,
      enableThinking: false,
      promptTokens,
      completionTokens,
      reasoningTokens: 0,
      usageSource: hasExactUsage ? 'exact' : 'estimated',
      ttftMs: Math.max(0, Date.now() - startedAt),
      durationMs: Math.max(0, Date.now() - startedAt),
      status: 'completed',
      presetTag: digest.kind === 'weekly' ? '周一早报导语' : '每日早报导语',
    });

    if (cleaned.length >= 12 && cleaned.length <= 150 && !PRIVACY_DENY_RE.test(cleaned)) {
      return { aiLeadIn: cleaned, aiSource: 'ai' };
    }
    return { aiLeadIn: fallback, aiSource: 'fallback' };
  } catch {
    return { aiLeadIn: fallback, aiSource: 'fallback' };
  }
}

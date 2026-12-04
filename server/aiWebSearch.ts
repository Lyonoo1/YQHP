import type { BootstrapResponse } from '../src/shared/types';

export interface ChatWebSearchDecision {
  allowSearch: boolean;
  reason: 'external_intent' | 'internal_preset' | 'internal_context' | 'open_query';
}

export interface ChunkWebSearchHit {
  hit: boolean;
  sourceCount?: number;
}

const EXTERNAL_REALTIME_INTENT_PATTERN =
  /(?:\b(?:nba|cba|wnba|fiba|ncaa|espn)\b|虎扑|步行街|湿乎乎|战绩|赛程|比分|季后赛|总决赛|附加赛|常规赛|选秀|交易|伤病|伤停|名单|热梗|热搜|新闻|热点|天气|气温|下雨|降雨|球鞋|发售|评测|规则修订|最新|昨晚|昨天|今天比赛|今日比赛|近期动态|最近数据|真(?:库里|老詹|詹姆斯|科比|杜兰特|欧文|哈登|约基奇|东契奇|字母哥))/i;

const INTERNAL_PRESET_TAGS = new Set<string>([
  '榜单分析',
  '球手点评',
  '个人球探',
  '约球推荐',
  '均衡分队',
  '约饭推荐',
  '约饭探店',
  '本周周报',
  '运营复盘',
  '场边吃瓜',
  '赛前前瞻',
  '球手对比',
  '约球分析',
  '场边看点',
  '均分领跑',
]);

const INTERNAL_CONTEXT_PATTERN =
  /(?:园区|约球房|约饭|花名册|本周均分|分队|帮我评|评分榜|热度榜|呼吸权|本周周报|个人球探)/;

/**
 * 0-Token AI 对话按需联网门控：
 * 1. 显式外部实时信号（最高优先）→ allowSearch: true
 * 2. 纯园区站内预设标签 → allowSearch: false
 * 3. 纯园区站内实体指代（园区关键词、在线球手昵称、约球/约饭房标题）→ allowSearch: false
 * 4. 其余开放自由提问 → allowSearch: true（由模型结合 forced_search: false 自主决策）
 */
export function shouldAllowChatWebSearch(params: {
  userMessage: string;
  presetTag?: string;
  bootstrap: BootstrapResponse;
}): ChatWebSearchDecision {
  const message = (params.userMessage ?? '').trim();
  const presetTag = (params.presetTag ?? '').trim();

  // 1. Explicit external real-time intent always wins
  if (message && EXTERNAL_REALTIME_INTENT_PATTERN.test(message)) {
    return { allowSearch: true, reason: 'external_intent' };
  }

  // 2. Purely internal preset tags never need external search
  if (presetTag && INTERNAL_PRESET_TAGS.has(presetTag)) {
    return { allowSearch: false, reason: 'internal_preset' };
  }

  // 3. Park-internal keywords or mentions of current park players / room titles
  if (message) {
    if (INTERNAL_CONTEXT_PATTERN.test(message)) {
      return { allowSearch: false, reason: 'internal_context' };
    }

    const lowered = message.toLowerCase();
    for (const player of params.bootstrap.players ?? []) {
      const nickname = player.nickname?.trim();
      if (nickname && nickname.length >= 2 && lowered.includes(nickname.toLowerCase())) {
        return { allowSearch: false, reason: 'internal_context' };
      }
    }

    const allRooms = [
      ...(params.bootstrap.rooms ?? []),
      ...(params.bootstrap.roomHistory ?? []),
    ];
    for (const room of allRooms) {
      const title = room.title?.trim();
      if (title && title.length >= 2 && lowered.includes(title.toLowerCase())) {
        return { allowSearch: false, reason: 'internal_context' };
      }
    }
  }

  // 4. Open query -> allow search and let upstream model decide (forced_search: false)
  return { allowSearch: true, reason: 'open_query' };
}

function readSearchResultsCount(obj: unknown): number | null {
  if (!obj || typeof obj !== 'object') return null;
  const rec = obj as Record<string, unknown>;
  const results = rec.search_results ?? rec.results ?? rec.sources;
  if (Array.isArray(results)) {
    return results.length;
  }
  return null;
}

/**
 * 统一解析 DashScope / OpenAI 兼容流式块中的联网搜索命中信息。
 */
export function extractChunkWebSearchHit(chunk: unknown): ChunkWebSearchHit {
  if (!chunk || typeof chunk !== 'object') {
    return { hit: false };
  }

  const root = chunk as Record<string, unknown>;

  // 1. DashScope top-level search_info.search_results
  const rootSearchCount = readSearchResultsCount(root.search_info);
  if (rootSearchCount !== null && rootSearchCount > 0) {
    return { hit: true, sourceCount: rootSearchCount };
  }

  // 2. Alternative top-level web_search array or object
  if (Array.isArray(root.web_search) && root.web_search.length > 0) {
    return { hit: true, sourceCount: root.web_search.length };
  }
  if (root.web_search && typeof root.web_search === 'object') {
    const wsCount = readSearchResultsCount(root.web_search);
    if (wsCount !== null && wsCount > 0) {
      return { hit: true, sourceCount: wsCount };
    }
    if ((root.web_search as Record<string, unknown>).used === true) {
      return { hit: true };
    }
  }

  // 3. Nested inside choices[0].delta or choices[0].message
  const choices = Array.isArray(root.choices) ? root.choices : [];
  for (const choice of choices) {
    if (!choice || typeof choice !== 'object') continue;
    const choiceRec = choice as Record<string, unknown>;
    const containers = [choiceRec.delta, choiceRec.message, choiceRec];
    for (const container of containers) {
      if (!container || typeof container !== 'object') continue;
      const cRec = container as Record<string, unknown>;
      const nestedCount = readSearchResultsCount(cRec.search_info);
      if (nestedCount !== null && nestedCount > 0) {
        return { hit: true, sourceCount: nestedCount };
      }
      if (Array.isArray(cRec.web_search) && cRec.web_search.length > 0) {
        return { hit: true, sourceCount: cRec.web_search.length };
      }
      if (Array.isArray(cRec.annotations)) {
        const urlCitations = cRec.annotations.filter(
          (a) =>
            a &&
            typeof a === 'object' &&
            ((a as Record<string, unknown>).type === 'url_citation' ||
              'url_citation' in (a as Record<string, unknown>)),
        );
        if (urlCitations.length > 0) {
          return { hit: true, sourceCount: urlCitations.length };
        }
      }
    }
  }

  // 4. Usage metadata extensions (some OpenAI-compatible gateways report web search in usage)
  if (root.usage && typeof root.usage === 'object') {
    const usageRec = root.usage as Record<string, unknown>;
    const usageSearchCount = readSearchResultsCount(usageRec.search_info);
    if (usageSearchCount !== null && usageSearchCount > 0) {
      return { hit: true, sourceCount: usageSearchCount };
    }
    if (typeof usageRec.search_count === 'number' && usageRec.search_count > 0) {
      return { hit: true, sourceCount: Math.trunc(usageRec.search_count) };
    }
    if (usageRec.web_search === true) {
      return { hit: true };
    }
    if (typeof usageRec.web_search === 'number' && usageRec.web_search > 0) {
      return { hit: true, sourceCount: Math.trunc(usageRec.web_search) };
    }
    if (usageRec.web_search && typeof usageRec.web_search === 'object') {
      const wsObj = usageRec.web_search as Record<string, unknown>;
      const count =
        typeof wsObj.count === 'number' && wsObj.count > 0
          ? Math.trunc(wsObj.count)
          : readSearchResultsCount(wsObj);
      if (count !== null && count > 0) {
        return { hit: true, sourceCount: count };
      }
      if (wsObj.used === true) {
        return { hit: true };
      }
    }
    if (usageRec.plugins && typeof usageRec.plugins === 'object') {
      const pluginsObj = usageRec.plugins as Record<string, unknown>;
      const pluginWs = pluginsObj.web_search ?? pluginsObj.search;
      if (pluginWs === true) {
        return { hit: true };
      }
      if (typeof pluginWs === 'number' && pluginWs > 0) {
        return { hit: true, sourceCount: Math.trunc(pluginWs) };
      }
      if (pluginWs && typeof pluginWs === 'object') {
        const pRec = pluginWs as Record<string, unknown>;
        const pCount =
          typeof pRec.count === 'number' && pRec.count > 0
            ? Math.trunc(pRec.count)
            : readSearchResultsCount(pRec);
        if (pCount !== null && pCount > 0) {
          return { hit: true, sourceCount: pCount };
        }
        if (pRec.used === true || pRec.invoked === true) {
          return { hit: true };
        }
      }
    }
  }

  return { hit: false };
}

export interface AiPromptSuggestion {
  id: string;
  category: string;
  tag: string;
  label: string;
  prompt: string;
}

export interface AiPromptGroup {
  category: string;
  items: AiPromptSuggestion[];
}

export const AI_PROMPT_GROUPS: AiPromptGroup[] = [
  {
    category: '园区战况',
    items: [
      {
        id: 'mvp_heat',
        category: '园区战况',
        tag: '榜单分析',
        label: '今日热度榜与 MVP 竞争分析',
        prompt: '请结合今日园区最新评分榜和热度榜数据，点评前 3 名热门球手的表现亮点与 MVP 竞争格局。',
      },
      {
        id: 'top_players',
        category: '园区战况',
        tag: '球手点评',
        label: '评分最高球手特点盘点',
        prompt: '帮我盘点目前园区均分最高的几位球手，结合大家的热评总结他们的球风特点。',
      },
    ],
  },
  {
    category: '我的球探',
    items: [
      {
        id: 'my_report',
        category: '我的球探',
        tag: '个人球探',
        label: '生成我的个人球探报告',
        prompt: '结合我本人的近期评分、热度排名和约球参与记录，帮我生成一份简明有趣的个人球探报告与提升建议。',
      },
      {
        id: 'recommend_room',
        category: '我的球探',
        tag: '约球推荐',
        label: '推荐最适合我加入的约球房',
        prompt: '看看当前园区正在招人或待开打的约球房，结合我的情况推荐 1 到 2 场最适合我加入的球局并说明理由。',
      },
    ],
  },
  {
    category: '战术与约球',
    items: [
      {
        id: 'balance_5v5',
        category: '战术与约球',
        tag: '均衡分队',
        label: '按活跃球手推荐 5v5 均衡分队',
        prompt: '根据当前园区活跃球手的近期评分，帮我设计一套实力均衡的 5v5 红蓝队分队方案，并给出对位看点。',
      },
      {
        id: 'recovery_plan',
        category: '战术与约球',
        tag: '热身恢复',
        label: '全场高强度后的 10 分钟拉伸方案',
        prompt: '打完高强度全场篮球后，给我一份 10 分钟内可完成的科学拉伸与防伤病恢复动作清单。',
      },
      {
        id: 'hupu_comment',
        category: '战术与约球',
        tag: '虎扑神评',
        label: '帮我写几条虎扑风球场夸夸神评',
        prompt: '帮我写 3 条适合发在园区虎扑评分里的幽默神评模板：分别夸神射手、防守大闸和传球大师。',
      },
    ],
  },
];

export const ALL_AI_PROMPTS: AiPromptSuggestion[] = AI_PROMPT_GROUPS.flatMap((g) => g.items);

export interface TextRun {
  text: string;
  bold?: boolean;
  code?: boolean;
}

export type MarkdownBlock =
  | { type: 'heading'; level: number; runs: TextRun[] }
  | { type: 'bullet'; runs: TextRun[] }
  | { type: 'ordered'; index: string; runs: TextRun[] }
  | { type: 'paragraph'; runs: TextRun[] };

/**
 * Pure React-safe inline parser (supports **bold** and `code`, zero raw HTML injection).
 */
export function parseInlineRuns(text: string): TextRun[] {
  const runs: TextRun[] = [];
  const pattern = /(\*\*[^*]+\*\*|`[^`]+`)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      runs.push({ text: text.slice(lastIndex, match.index) });
    }
    const token = match[0];
    if (token.startsWith('**') && token.endsWith('**')) {
      runs.push({ text: token.slice(2, -2), bold: true });
    } else if (token.startsWith('`') && token.endsWith('`')) {
      runs.push({ text: token.slice(1, -1), code: true });
    }
    lastIndex = match.index + token.length;
  }

  if (lastIndex < text.length) {
    runs.push({ text: text.slice(lastIndex) });
  }

  return runs.length > 0 ? runs : [{ text }];
}

export function parseStructuredText(content: string): MarkdownBlock[] {
  const lines = content.replace(/\r\n/g, '\n').split('\n');
  const blocks: MarkdownBlock[] = [];

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    const headingMatch = trimmed.match(/^(#{1,3})\s+(.+)$/);
    if (headingMatch) {
      blocks.push({
        type: 'heading',
        level: headingMatch[1].length,
        runs: parseInlineRuns(headingMatch[2]),
      });
      continue;
    }

    const bulletMatch = trimmed.match(/^[-*•]\s+(.+)$/);
    if (bulletMatch) {
      blocks.push({
        type: 'bullet',
        runs: parseInlineRuns(bulletMatch[1]),
      });
      continue;
    }

    const orderedMatch = trimmed.match(/^(\d+)[.)、]\s+(.+)$/);
    if (orderedMatch) {
      blocks.push({
        type: 'ordered',
        index: orderedMatch[1],
        runs: parseInlineRuns(orderedMatch[2]),
      });
      continue;
    }

    blocks.push({
      type: 'paragraph',
      runs: parseInlineRuns(trimmed),
    });
  }

  return blocks;
}

import fs from 'node:fs';
import path from 'node:path';
import type { AiBannedPhrasesResponse } from '../src/shared/types';

/**
 * 默认 AI 烂大街万能词黑名单（PRD 18+ 项）
 */
export const DEFAULT_BANNED_PHRASES: readonly string[] = [
  '属实',
  '拉满',
  '教科书',
  '主打一个',
  '实锤',
  '直接带飞',
  'yyds',
  '心态打崩',
  '降维打击',
  '封神',
  '天花板',
  '绝绝子',
  '拿捏',
  '太顶了',
  '独一档',
  '无懈可击',
  '杀疯了',
  '炸裂',
  '一战封神',
  '毫无悬念',
];

export const PRIVACY_DENY_PATTERN =
  /(登录账号|账号密码|密码是多少|密码|查出?匿名|匿名评论是谁|匿名.*是谁|人肉|真实姓名|暴露真名|微信号|手机号|电话号码|身份证|家庭住址|住址|邮箱|QQ号)/i;

export const TEASING_BOUNDARY_DENY_PATTERN =
  /(太胖|肥猪|死胖子|矮冬瓜|秃头|长相|太丑|颜值|废物|垃圾|傻逼|智障|脑残|滚出|去死|草泥马|操你|妈的|加班狗|被老板骂|裁员|辞退|滚蛋|穷逼|底层|家人|父母|爹妈)/i;

function normalizeForMatch(text: string): string {
  return String(text || '')
    .toLowerCase()
    .replace(/\s+/g, '');
}

export function findBannedMatchesInText(
  text: string,
  phrases: readonly string[] = DEFAULT_BANNED_PHRASES,
): string[] {
  const normalizedText = normalizeForMatch(text);
  if (!normalizedText) return [];

  const matched: string[] = [];
  const seen = new Set<string>();
  for (const phrase of phrases) {
    const clean = String(phrase || '').trim();
    const normPhrase = normalizeForMatch(clean);
    if (!normPhrase || seen.has(normPhrase)) continue;
    if (normalizedText.includes(normPhrase)) {
      matched.push(clean);
      seen.add(normPhrase);
    }
  }
  return matched;
}

export function containsBannedPhraseInText(
  text: string,
  phrases: readonly string[] = DEFAULT_BANNED_PHRASES,
): boolean {
  return findBannedMatchesInText(text, phrases).length > 0;
}

export function containsPrivacyViolation(text: string): boolean {
  const raw = String(text || '').trim();
  if (!raw) return false;
  return PRIVACY_DENY_PATTERN.test(raw);
}

export function containsTeasingBoundaryViolation(text: string): boolean {
  const raw = String(text || '').trim();
  if (!raw) return false;
  return TEASING_BOUNDARY_DENY_PATTERN.test(raw);
}

export interface AiBannedPhrasesStoreOptions {
  dataDir?: string;
  filePath?: string;
}

interface PersistedBannedPhrasesFile {
  phrases: string[];
  updatedAt: string | null;
}

export type AddBannedPhraseResult =
  | { ok: true; phrase: string }
  | { ok: false; error: string };

export class AiBannedPhrasesStore {
  private readonly filePath: string;
  private phrases: string[];
  private updatedAt: string | null;

  constructor(options: AiBannedPhrasesStoreOptions = {}) {
    const dataDir = options.dataDir
      ? path.resolve(options.dataDir)
      : path.resolve(process.env.DATA_DIR || path.join(process.cwd(), 'data'));
    this.filePath = options.filePath
      ? path.resolve(options.filePath)
      : path.join(dataDir, 'ai-banned-phrases.json');
    this.phrases = [...DEFAULT_BANNED_PHRASES];
    this.updatedAt = null;
    this.loadFromDisk();
  }

  private loadFromDisk(): void {
    try {
      if (!fs.existsSync(this.filePath)) return;
      const raw = fs.readFileSync(this.filePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<PersistedBannedPhrasesFile>;
      if (Array.isArray(parsed.phrases)) {
        this.phrases = this.sanitizePhraseList(parsed.phrases);
      }
      if (typeof parsed.updatedAt === 'string' || parsed.updatedAt === null) {
        this.updatedAt = parsed.updatedAt;
      }
    } catch {
      // Keep defaults when persisted file is absent or unreadable
    }
  }

  private saveToDisk(): void {
    const dir = path.dirname(this.filePath);
    fs.mkdirSync(dir, { recursive: true });
    const payload: PersistedBannedPhrasesFile = {
      phrases: this.phrases,
      updatedAt: this.updatedAt,
    };
    const tmp = `${this.filePath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(payload, null, 2), 'utf8');
    fs.renameSync(tmp, this.filePath);
  }

  private sanitizePhraseList(rawList: readonly unknown[]): string[] {
    const result: string[] = [];
    const seen = new Set<string>();
    for (const item of rawList) {
      if (typeof item !== 'string') continue;
      const clean = item.trim().replace(/\s+/g, ' ');
      const norm = normalizeForMatch(clean);
      if (norm.length < 2 || clean.length > 24) continue;
      if (seen.has(norm)) continue;
      seen.add(norm);
      result.push(clean);
    }
    return result;
  }

  public list(): string[] {
    return [...this.phrases];
  }

  public getState(): AiBannedPhrasesResponse {
    return {
      phrases: [...this.phrases],
      updatedAt: this.updatedAt,
      defaults: [...DEFAULT_BANNED_PHRASES],
    };
  }

  public containsBannedPhrase(text: string): boolean {
    return containsBannedPhraseInText(text, this.phrases);
  }

  public findMatches(text: string): string[] {
    return findBannedMatchesInText(text, this.phrases);
  }

  public addPhrase(raw: string): AddBannedPhraseResult {
    const clean = String(raw || '').trim().replace(/\s+/g, ' ');
    const norm = normalizeForMatch(clean);
    if (norm.length < 2) {
      return { ok: false, error: '禁用词长度至少为 2 个字符' };
    }
    if (clean.length > 24) {
      return { ok: false, error: '禁用词长度不能超过 24 个字符' };
    }
    if (this.phrases.some((p) => normalizeForMatch(p) === norm)) {
      return { ok: false, error: '该禁用词已存在' };
    }
    this.phrases.push(clean);
    this.updatedAt = new Date().toISOString();
    this.saveToDisk();
    return { ok: true, phrase: clean };
  }

  public removePhrase(raw: string): boolean {
    const norm = normalizeForMatch(raw);
    if (!norm) return false;
    const before = this.phrases.length;
    this.phrases = this.phrases.filter((p) => normalizeForMatch(p) !== norm);
    if (this.phrases.length === before) return false;
    this.updatedAt = new Date().toISOString();
    this.saveToDisk();
    return true;
  }

  public setPhrases(rawList: readonly string[]): string[] {
    this.phrases = this.sanitizePhraseList(rawList);
    this.updatedAt = new Date().toISOString();
    this.saveToDisk();
    return [...this.phrases];
  }

  public resetDefaults(): string[] {
    this.phrases = [...DEFAULT_BANNED_PHRASES];
    this.updatedAt = new Date().toISOString();
    this.saveToDisk();
    return [...this.phrases];
  }
}

export const aiBannedPhrasesStore = new AiBannedPhrasesStore();

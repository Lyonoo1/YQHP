import crypto from 'node:crypto';

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const POSTER_ID_PATTERN = /^[a-f0-9]{32}$/;

export interface TempPosterStoreOptions {
  maxEntries?: number;
  maxBytesPerPoster?: number;
  ttlMs?: number;
}

export interface StoredPosterMeta {
  id: string;
  expiresAt: number;
  ttlMs: number;
}

interface StoredPosterEntry {
  buffer: Buffer;
  expiresAt: number;
}

export function isPngBuffer(buf: Buffer): boolean {
  if (!Buffer.isBuffer(buf) || buf.length < PNG_MAGIC.length) {
    return false;
  }
  return buf.subarray(0, PNG_MAGIC.length).equals(PNG_MAGIC);
}

export class TempPosterStore {
  private readonly entries = new Map<string, StoredPosterEntry>();
  private readonly maxEntries: number;
  private readonly maxBytesPerPoster: number;
  private readonly ttlMs: number;

  constructor(options: TempPosterStoreOptions = {}) {
    this.maxEntries = options.maxEntries ?? 48;
    this.maxBytesPerPoster = options.maxBytesPerPoster ?? 4 * 1024 * 1024;
    this.ttlMs = options.ttlMs ?? 10 * 60 * 1000;
  }

  private pruneExpired(now: number): void {
    for (const [id, entry] of this.entries) {
      if (entry.expiresAt <= now) {
        this.entries.delete(id);
      }
    }
  }

  save(buffer: Buffer, now = Date.now()): StoredPosterMeta {
    if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
      throw new Error('海报数据不能为空');
    }
    if (buffer.length > this.maxBytesPerPoster) {
      throw new Error('海报体积超出限制');
    }
    if (!isPngBuffer(buffer)) {
      throw new Error('仅支持 PNG 格式海报');
    }

    this.pruneExpired(now);

    while (this.entries.size >= this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      if (!oldestKey) break;
      this.entries.delete(oldestKey);
    }

    const id = crypto.randomBytes(16).toString('hex');
    const expiresAt = now + this.ttlMs;
    this.entries.set(id, { buffer: Buffer.from(buffer), expiresAt });

    return { id, expiresAt, ttlMs: this.ttlMs };
  }

  get(id: string, now = Date.now()): Buffer | null {
    if (!POSTER_ID_PATTERN.test(id)) {
      return null;
    }
    const entry = this.entries.get(id);
    if (!entry) {
      return null;
    }
    if (entry.expiresAt <= now) {
      this.entries.delete(id);
      return null;
    }
    return entry.buffer;
  }

  size(): number {
    return this.entries.size;
  }
}

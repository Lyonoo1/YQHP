import type {
  FavoriteStickerRecord,
  FavoriteStickersResponse,
  SiteStorageCleanupResult,
  SiteStorageOverview,
  TrendingStickersResponse,
} from '../shared/stickerTypes';
import type { CommentImageRecord } from '../shared/types';
import { getAuthToken } from './api';
import { getTrackingHeaders } from './track';

const BASE_PATH = import.meta.env.BASE_URL.replace(/\/$/, '');

function buildHeaders(extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Requested-With': 'XMLHttpRequest',
    ...getTrackingHeaders(),
    ...(extra ?? {}),
  };
  const token = getAuthToken();
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

async function stickerRequest<T>(path: string, options: RequestInit = {}): Promise<T> {
  const url = path.startsWith('/') ? `${BASE_PATH}${path}` : path;
  const res = await fetch(url, {
    ...options,
    headers: buildHeaders((options.headers as Record<string, string>) ?? {}),
    credentials: 'same-origin',
  });

  const text = await res.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      if (res.ok) throw new Error('服务响应格式异常');
    }
  }
  if (!res.ok) {
    const errMsg =
      data && typeof data === 'object' && 'error' in data && typeof (data as { error?: unknown }).error === 'string'
        ? (data as { error: string }).error
        : `请求失败 (${res.status})`;
    throw new Error(errMsg);
  }
  return data as T;
}

const listeners = new Set<() => void>();

export function notifyStickersChanged(): void {
  for (const cb of listeners) {
    try {
      cb();
    } catch {
      // ignore listener errors
    }
  }
}

export function subscribeStickersChanged(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

export const stickersApi = {
  listFavorites(): Promise<FavoriteStickersResponse> {
    return stickerRequest<FavoriteStickersResponse>('/api/stickers/favorites');
  },

  async addFavorite(
    img: Pick<CommentImageRecord, 'filename' | 'width' | 'height' | 'mimeType' | 'bytes'>,
  ): Promise<{ sticker: FavoriteStickerRecord; alreadyExisted: boolean }> {
    const res = await stickerRequest<{ sticker: FavoriteStickerRecord; alreadyExisted: boolean }>(
      '/api/stickers/favorites',
      {
        method: 'POST',
        body: JSON.stringify(img),
      },
    );
    notifyStickersChanged();
    return res;
  },

  async removeFavorite(filename: string): Promise<{ ok: true; removed: boolean }> {
    const res = await stickerRequest<{ ok: true; removed: boolean }>(
      `/api/stickers/favorites/${encodeURIComponent(filename)}`,
      { method: 'DELETE' },
    );
    notifyStickersChanged();
    return res;
  },

  listTrending(limit = 40): Promise<TrendingStickersResponse> {
    return stickerRequest<TrendingStickersResponse>(
      `/api/stickers/trending?limit=${encodeURIComponent(String(limit))}`,
    );
  },

  getSiteStorageOverview(): Promise<SiteStorageOverview> {
    return stickerRequest<SiteStorageOverview>('/api/admin/storage/overview');
  },

  cleanupSiteStorageOrphans(forceAll = true): Promise<SiteStorageCleanupResult> {
    return stickerRequest<SiteStorageCleanupResult>('/api/admin/storage/cleanup', {
      method: 'POST',
      body: JSON.stringify({ forceAll }),
    });
  },
};

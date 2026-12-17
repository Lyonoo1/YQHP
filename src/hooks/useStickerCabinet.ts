import { useCallback, useEffect, useState } from 'react';
import { uploadSingleCommentImageFile } from '../lib/commentImageUpload';
import { stickersApi, subscribeStickersChanged } from '../lib/stickersApi';
import {
  USER_FAVORITE_STICKER_LIMIT,
  type FavoriteStickerRecord,
  type TrendingStickerRecord,
} from '../shared/stickerTypes';
import type { CommentImageRecord } from '../shared/types';

export interface UseStickerCabinetOptions {
  enabled: boolean;
  isAuthenticated: boolean;
  onRequireAuth?: () => void;
  onToast?: (msg: string) => void;
}

export function useStickerCabinet({
  enabled,
  isAuthenticated,
  onRequireAuth,
  onToast,
}: UseStickerCabinetOptions) {
  const [favorites, setFavorites] = useState<FavoriteStickerRecord[]>([]);
  const [favoriteLimit, setFavoriteLimit] = useState(USER_FAVORITE_STICKER_LIMIT);
  const [trending, setTrending] = useState<TrendingStickerRecord[]>([]);
  const [loadingFavorites, setLoadingFavorites] = useState(false);
  const [loadingTrending, setLoadingTrending] = useState(false);
  const [uploadingFavorite, setUploadingFavorite] = useState(false);

  const loadFavorites = useCallback(async () => {
    if (!isAuthenticated) {
      setFavorites([]);
      return;
    }
    setLoadingFavorites(true);
    try {
      const res = await stickersApi.listFavorites();
      setFavorites(res.stickers);
      setFavoriteLimit(res.limit);
    } catch {
      // keep existing state on transient failure
    } finally {
      setLoadingFavorites(false);
    }
  }, [isAuthenticated]);

  const loadTrending = useCallback(async () => {
    setLoadingTrending(true);
    try {
      const res = await stickersApi.listTrending(40);
      setTrending(res.stickers);
    } catch {
      // keep existing state
    } finally {
      setLoadingTrending(false);
    }
  }, []);

  useEffect(() => {
    if (!enabled) return;
    void loadFavorites();
    void loadTrending();
  }, [enabled, loadFavorites, loadTrending]);

  useEffect(() => {
    if (!enabled) return;
    return subscribeStickersChanged(() => {
      void loadFavorites();
      void loadTrending();
    });
  }, [enabled, loadFavorites, loadTrending]);

  const uploadAndFavoriteFiles = useCallback(
    async (files: FileList | File[]): Promise<CommentImageRecord[]> => {
      if (!isAuthenticated) {
        onRequireAuth?.();
        return [];
      }
      const list = Array.from(files).slice(0, 6);
      if (list.length === 0) return [];
      setUploadingFavorite(true);
      const added: CommentImageRecord[] = [];
      try {
        for (const file of list) {
          try {
            const uploaded = await uploadSingleCommentImageFile(file);
            const res = await stickersApi.addFavorite(uploaded);
            added.push({
              filename: res.sticker.filename,
              width: res.sticker.width,
              height: res.sticker.height,
              mimeType: res.sticker.mimeType,
              bytes: res.sticker.bytes,
            });
          } catch (err) {
            onToast?.(err instanceof Error ? err.message : '上传收藏表情失败');
          }
        }
        if (added.length > 0) {
          onToast?.(added.length > 1 ? `已添加 ${added.length} 个表情到收藏` : '已添加到收藏表情');
        }
      } finally {
        setUploadingFavorite(false);
      }
      return added;
    },
    [isAuthenticated, onRequireAuth, onToast],
  );

  const removeFavorite = useCallback(
    async (filename: string) => {
      if (!isAuthenticated) {
        onRequireAuth?.();
        return;
      }
      const prev = favorites;
      setFavorites((list) => list.filter((s) => s.filename !== filename));
      try {
        await stickersApi.removeFavorite(filename);
        onToast?.('已从收藏表情移除');
      } catch (err) {
        setFavorites(prev);
        onToast?.(err instanceof Error ? err.message : '移除失败');
      }
    },
    [favorites, isAuthenticated, onRequireAuth, onToast],
  );

  return {
    favorites,
    favoriteLimit,
    trending,
    loadingFavorites,
    loadingTrending,
    uploadingFavorite,
    refreshFavorites: loadFavorites,
    refreshTrending: loadTrending,
    uploadAndFavoriteFiles,
    removeFavorite,
  };
}

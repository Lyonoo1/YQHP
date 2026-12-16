import React from 'react';
import { Film, Lightbulb, Pin, Play } from 'lucide-react';
import { getHighlightsBasePath } from '../../lib/highlightsApi';
import {
  buildHighlightMediaUrl,
  formatHighlightDuration,
} from '../../shared/highlightsRules';
import type { HighlightPostRecord } from '../../shared/types';
import { DefaultCommentAvatar, PlayerAvatar } from '../PlayerAvatar';

interface HighlightPostCardProps {
  post: HighlightPostRecord;
  liking?: boolean;
  onToggleLike: (post: HighlightPostRecord) => void;
  onOpenNote: (post: HighlightPostRecord) => void;
  onViewActivity: (userId: string) => void;
}

interface TextCoverPalette {
  bg: string;
  titleColor: string;
  quoteColor: string;
  tagBg: string;
  tagText: string;
}

const TEXT_COVER_PALETTES: ReadonlyArray<TextCoverPalette> = [
  {
    bg: 'bg-gradient-to-br from-[#23262F] via-[#1B1E26] to-[#12141A]',
    titleColor: 'text-white',
    quoteColor: 'text-white/20',
    tagBg: 'bg-white/12',
    tagText: 'text-white/75',
  },
  {
    bg: 'bg-gradient-to-br from-[#FAF6F0] via-[#F4EEE4] to-[#ECE4D7]',
    titleColor: 'text-[#1F1D1A]',
    quoteColor: 'text-[#B59F84]/35',
    tagBg: 'bg-black/[0.06]',
    tagText: 'text-[#6B6155]',
  },
  {
    bg: 'bg-gradient-to-br from-[#591518] via-[#3E0F12] to-[#26090B]',
    titleColor: 'text-white',
    quoteColor: 'text-rose-200/20',
    tagBg: 'bg-white/12',
    tagText: 'text-rose-100/80',
  },
  {
    bg: 'bg-gradient-to-br from-[#1C2F4A] via-[#15243A] to-[#0E1828]',
    titleColor: 'text-white',
    quoteColor: 'text-sky-200/20',
    tagBg: 'bg-white/12',
    tagText: 'text-sky-100/80',
  },
];

function pickTextCoverPalette(postId: string): TextCoverPalette {
  let hash = 0;
  for (let i = 0; i < postId.length; i += 1) {
    hash = (hash * 31 + postId.charCodeAt(i)) | 0;
  }
  return TEXT_COVER_PALETTES[Math.abs(hash) % TEXT_COVER_PALETTES.length];
}

export function estimateHighlightCardWeight(post: HighlightPostRecord): number {
  const first = post.media[0];
  let ratio = 1.12; // default ~4:4.5
  if (first) {
    if (first.width && first.height) {
      const naturalHOverW = first.height / first.width;
      ratio = Math.min(Math.max(naturalHOverW, 0.72), 1.38);
    } else {
      ratio = first.kind === 'video' ? 1.25 : 1.08;
    }
  } else {
    ratio = 1.05;
  }
  const hasTwoLines = (post.title || post.content).length > 14;
  return ratio + (hasTwoLines ? 0.36 : 0.24);
}

export const HighlightPostCard: React.FC<HighlightPostCardProps> = ({
  post,
  liking = false,
  onToggleLike,
  onOpenNote,
  onViewActivity,
}) => {
  const basePath = getHighlightsBasePath();
  const primary = post.media[0] ?? null;
  const isVideo = primary?.kind === 'video';
  const isGif = primary?.kind === 'gif';
  const coverFilename = isVideo ? primary?.posterFilename : primary?.filename;
  const coverSrc = coverFilename ? buildHighlightMediaUrl(coverFilename, basePath) : '';

  const aspectRatio = (() => {
    if (!primary) return undefined;
    if (primary.width && primary.height) {
      const wOverH = primary.width / primary.height;
      return Math.min(Math.max(wOverH, 0.72), 1.38);
    }
    return isVideo ? 0.8 : 0.92;
  })();

  const headline = (post.title || post.content || '').trim();
  const palette = !primary ? pickTextCoverPalette(post.id) : null;
  const canClickAuthor = !post.anonymous && post.authorId !== 'anonymous';

  return (
    <article
      data-testid={`highlight-post-card-${post.id}`}
      onClick={() => onOpenNote(post)}
      className="group bg-white rounded-[14px] overflow-hidden ring-1 ring-black/[0.045] shadow-[0_1px_4px_rgba(0,0,0,0.035)] active:scale-[0.985] transition-transform duration-150 cursor-pointer select-none"
    >
      {/* Cover Media OR Xiaohongshu Editorial Text Cover */}
      {primary ? (
        <div
          data-testid="highlight-media-tile-0"
          style={aspectRatio ? { aspectRatio: `${aspectRatio}` } : undefined}
          className="relative w-full bg-[#141518] overflow-hidden"
        >
          {coverSrc ? (
            <img
              src={coverSrc}
              alt={headline || '集锦封面'}
              loading="lazy"
              decoding="async"
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover block"
            />
          ) : (
            <div className="w-full h-full min-h-[150px] flex flex-col items-center justify-center gap-1.5 bg-gradient-to-br from-[#232734] to-[#111318] text-white/70 px-3">
              <Film className="w-6 h-6 text-white/55" strokeWidth={1.7} aria-hidden="true" />
              <span className="text-[11px] font-medium">园区高光视频</span>
            </div>
          )}

          {/* Top-left Pin badge */}
          {post.pinned && (
            <span className="absolute left-2 top-2 px-1.5 py-0.5 rounded-full bg-[#C60100]/90 backdrop-blur-sm text-white text-[9.5px] font-semibold inline-flex items-center gap-0.5 leading-none shadow-sm">
              <Pin className="w-2.5 h-2.5" strokeWidth={2.4} aria-hidden="true" />
              置顶
            </span>
          )}

          {/* Top-right Video Play Badge OR Multi-media Counter (Xiaohongshu style) */}
          {isVideo ? (
            <span
              aria-hidden="true"
              className="absolute right-2 top-2 w-6 h-6 rounded-full bg-black/45 backdrop-blur-[2px] ring-1 ring-white/25 text-white flex items-center justify-center"
            >
              <Play className="w-3 h-3 fill-white ml-0.5" />
            </span>
          ) : post.media.length > 1 ? (
            <span className="absolute right-2 top-2 px-1.5 py-0.5 rounded-full bg-black/45 backdrop-blur-[2px] text-white text-[10px] font-medium tabular-nums leading-none">
              1/{post.media.length}
            </span>
          ) : null}

          {/* Bottom-right Duration / GIF tag */}
          {isVideo && typeof primary.durationSec === 'number' && primary.durationSec > 0 && (
            <span className="absolute right-2 bottom-2 px-1.5 py-0.5 rounded bg-black/55 text-white text-[10px] font-semibold tabular-nums leading-none">
              {formatHighlightDuration(primary.durationSec)}
            </span>
          )}
          {isGif && (
            <span className="absolute right-2 bottom-2 px-1.5 py-0.5 rounded bg-black/55 text-white text-[9.5px] font-bold tracking-wide leading-none">
              GIF
            </span>
          )}
        </div>
      ) : (
        <div
          className={`relative w-full aspect-[1/1.02] p-3.5 flex flex-col justify-between overflow-hidden ${palette?.bg}`}
        >
          <div className="flex items-center justify-between gap-1">
            {post.pinned ? (
              <span className="px-1.5 py-0.5 rounded-full bg-[#C60100] text-white text-[9.5px] font-semibold inline-flex items-center gap-0.5 leading-none">
                <Pin className="w-2.5 h-2.5" strokeWidth={2.4} />
                置顶
              </span>
            ) : (
              <span
                className={`px-1.5 py-0.5 rounded-md text-[9.5px] font-semibold tracking-wide leading-none ${palette?.tagBg} ${palette?.tagText}`}
              >
                园区锐评
              </span>
            )}
            <span
              aria-hidden="true"
              className={`font-serif text-[28px] leading-none font-bold select-none -mt-1 ${palette?.quoteColor}`}
            >
              “
            </span>
          </div>

          <p
            className={`text-[14.5px] font-bold leading-[1.42] line-clamp-4 break-words tracking-[-0.01em] ${palette?.titleColor}`}
          >
            {headline || '园区球场锐评'}
          </p>

          {post.linkedPlayers.length > 0 ? (
            <div className="flex flex-wrap gap-1 pt-1">
              {post.linkedPlayers.slice(0, 2).map((p) => (
                <span
                  key={p.id}
                  className={`px-1.5 py-0.5 rounded text-[10px] font-medium leading-none ${palette?.tagBg} ${palette?.tagText}`}
                >
                  @{p.nickname}
                </span>
              ))}
            </div>
          ) : (
            <div className="h-2" />
          )}
        </div>
      )}

      {/* Compact Xiaohongshu Footer: 2-line title + mini author + mini like button */}
      <div className="px-2.5 pt-2 pb-2.5">
        {headline && (
          <h3 className="text-[13px] font-semibold text-[#141518] leading-[1.38] line-clamp-2 break-words">
            {headline}
          </h3>
        )}

        <div className={`flex items-center justify-between gap-1.5 ${headline ? 'mt-2' : ''}`}>
          <div
            onClick={(e) => {
              if (!canClickAuthor) return;
              e.stopPropagation();
              onViewActivity(post.authorId);
            }}
            className="flex items-center gap-1.5 min-w-0 flex-1"
          >
            {post.anonymous ? (
              <DefaultCommentAvatar className="w-5 h-5 shrink-0" />
            ) : (
              <div className="w-5 h-5 shrink-0 flex items-center justify-center">
                <div className="scale-[0.78] origin-center">
                  <PlayerAvatar
                    nickname={post.authorNickname}
                    jerseyNumber={post.authorJerseyNumber ?? ''}
                    avatarBg={post.authorAvatarBg}
                    avatarPreset={post.authorAvatarPreset}
                    role={post.authorRole}
                    size="xs"
                    shape="circle"
                  />
                </div>
              </div>
            )}
            <span className="text-[11px] text-[#6B7280] truncate leading-none">
              {post.authorNickname}
            </span>
          </div>

          {/* Mini Like Button (Xiaohongshu style) */}
          <button
            type="button"
            data-testid={`highlight-like-btn-${post.id}`}
            disabled={liking}
            onClick={(e) => {
              e.stopPropagation();
              onToggleLike(post);
            }}
            aria-label="亮了"
            className={`shrink-0 inline-flex items-center gap-0.5 py-0.5 px-1 -mr-1 rounded-md text-[11px] font-medium tabular-nums transition-colors active:scale-90 ${
              post.likedByMe
                ? 'text-[#C60100]'
                : 'text-[#8E8E93] hover:text-[#374151]'
            }`}
          >
            <Lightbulb
              className={`w-3.5 h-3.5 ${post.likedByMe ? 'fill-[#C60100]/20 text-[#C60100]' : ''}`}
              strokeWidth={2}
              aria-hidden="true"
            />
            <span>{post.likeCount > 0 ? post.likeCount : ''}</span>
          </button>
        </div>
      </div>
    </article>
  );
};

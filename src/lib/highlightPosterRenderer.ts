import {
  buildHighlightMediaUrl,
  formatHighlightDuration,
} from '../shared/highlightsRules';
import type { PosterBackdropTheme } from '../shared/posterThemes';
import type { HighlightPostRecord } from '../shared/types';
import { getHighlightsBasePath } from './highlightsApi';

const FONT_STACK =
  '"PingFang SC", -apple-system, BlinkMacSystemFont, "Helvetica Neue", "Microsoft YaHei", sans-serif';

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number,
): string[] {
  const clean = text.replace(/\r\n/g, '\n').trim();
  if (!clean) return [];
  const paragraphs = clean.split('\n');
  const lines: string[] = [];

  for (const para of paragraphs) {
    if (lines.length >= maxLines) break;
    if (!para.trim()) {
      if (lines.length > 0) lines.push('');
      continue;
    }
    let current = '';
    for (const ch of Array.from(para)) {
      const test = current + ch;
      if (ctx.measureText(test).width > maxWidth && current) {
        lines.push(current);
        current = ch;
        if (lines.length >= maxLines) break;
      } else {
        current = test;
      }
    }
    if (lines.length < maxLines && current) {
      lines.push(current);
    }
  }

  if (lines.length === maxLines) {
    const joined = lines.join('');
    if (joined.length < clean.replace(/\n/g, '').length) {
      let last = lines[maxLines - 1];
      while (last.length > 1 && ctx.measureText(`${last}…`).width > maxWidth) {
        last = last.slice(0, -1);
      }
      lines[maxLines - 1] = `${last}…`;
    }
  }
  return lines;
}

function loadImage(url: string): Promise<HTMLImageElement | null> {
  if (!url) return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

export async function renderHighlightPosterDataUrl(params: {
  post: HighlightPostRecord;
  theme: PosterBackdropTheme;
}): Promise<string> {
  const { post, theme } = params;
  const W = 750;
  const PAD = 42;
  const CARD_W = W - PAD * 2;
  const INNER_PAD = 36;
  const CONTENT_W = CARD_W - INNER_PAD * 2;
  const DPR = 2;

  const basePath = getHighlightsBasePath();
  const primaryMedia = post.media[0] ?? null;
  const coverFilename =
    primaryMedia?.kind === 'video' ? primaryMedia.posterFilename : primaryMedia?.filename;
  const coverUrl = coverFilename ? buildHighlightMediaUrl(coverFilename, basePath) : '';
  const coverImg = await loadImage(coverUrl);

  // Measure dynamic text height on scratch context
  const scratch = document.createElement('canvas').getContext('2d')!;
  scratch.font = `700 34px ${FONT_STACK}`;
  const titleLines = post.title ? wrapTextLines(scratch, post.title, CONTENT_W, 2) : [];

  scratch.font = `400 26px ${FONT_STACK}`;
  const bodyLines = post.content ? wrapTextLines(scratch, post.content, CONTENT_W, 5) : [];

  const mediaBoxH = primaryMedia ? (coverImg ? 380 : 220) : 0;
  const titleH = titleLines.length > 0 ? titleLines.length * 46 + 14 : 0;
  const bodyH = bodyLines.length > 0 ? bodyLines.length * 38 + 16 : 0;
  const linkedH = post.linkedPlayers.length > 0 ? 48 : 0;

  const headerH = 128;
  const cardTop = headerH;
  const cardBodyH =
    INNER_PAD +
    (mediaBoxH > 0 ? mediaBoxH + 24 : 0) +
    titleH +
    bodyH +
    linkedH +
    96 + // author + stats footer inside card
    INNER_PAD;
  const footerH = 92;
  const H = Math.max(760, cardTop + cardBodyH + footerH);

  const canvas = document.createElement('canvas');
  canvas.width = W * DPR;
  canvas.height = H * DPR;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(DPR, DPR);

  // 1. Backdrop gradient
  const grad = ctx.createLinearGradient(0, 0, W, H);
  grad.addColorStop(0, theme.gradient[0]);
  grad.addColorStop(0.55, theme.gradient[1]);
  grad.addColorStop(1, theme.gradient[2]);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);

  // Ambient glows
  const glow1 = ctx.createRadialGradient(W * 0.85, H * 0.1, 20, W * 0.85, H * 0.1, 360);
  glow1.addColorStop(0, theme.spotlightColor);
  glow1.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = glow1;
  ctx.fillRect(0, 0, W, H);

  const glow2 = ctx.createRadialGradient(W * 0.15, H * 0.88, 20, W * 0.15, H * 0.88, 340);
  glow2.addColorStop(0, theme.accentGlowColor);
  glow2.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = glow2;
  ctx.fillRect(0, 0, W, H);

  // 2. Top brand header
  ctx.fillStyle = '#C60100';
  drawRoundedRect(ctx, PAD, 44, 152, 40, 20);
  ctx.fill();
  ctx.fillStyle = '#FFFFFF';
  ctx.font = `700 20px ${FONT_STACK}`;
  ctx.textBaseline = 'middle';
  ctx.fillText('YBA 集锦锐评', PAD + 16, 64);

  const dateStr = (post.createdAt || '').slice(0, 10);
  ctx.fillStyle = 'rgba(255,255,255,0.68)';
  ctx.font = `500 18px ${FONT_STACK}`;
  ctx.textAlign = 'right';
  ctx.fillText(dateStr, W - PAD, 64);
  ctx.textAlign = 'left';

  // 3. White Apple-style main card
  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.25)';
  ctx.shadowBlur = 32;
  ctx.shadowOffsetY = 12;
  ctx.fillStyle = '#FFFFFF';
  drawRoundedRect(ctx, PAD, cardTop, CARD_W, cardBodyH, 28);
  ctx.fill();
  ctx.restore();

  let curY = cardTop + INNER_PAD;
  const contentX = PAD + INNER_PAD;

  // 4. Primary media preview
  if (primaryMedia) {
    ctx.save();
    drawRoundedRect(ctx, contentX, curY, CONTENT_W, mediaBoxH, 20);
    ctx.clip();
    ctx.fillStyle = '#111827';
    ctx.fillRect(contentX, curY, CONTENT_W, mediaBoxH);

    if (coverImg) {
      const imgRatio = coverImg.width / Math.max(1, coverImg.height);
      const boxRatio = CONTENT_W / mediaBoxH;
      let drawW = CONTENT_W;
      let drawH = mediaBoxH;
      let dx = contentX;
      let dy = curY;
      if (imgRatio > boxRatio) {
        drawW = mediaBoxH * imgRatio;
        dx = contentX - (drawW - CONTENT_W) / 2;
      } else {
        drawH = CONTENT_W / imgRatio;
        dy = curY - (drawH - mediaBoxH) / 2;
      }
      ctx.drawImage(coverImg, dx, dy, drawW, drawH);
    } else {
      // Elegant fallback for video without decoded poster
      ctx.fillStyle = '#1F2937';
      ctx.fillRect(contentX, curY, CONTENT_W, mediaBoxH);
      ctx.fillStyle = 'rgba(255,255,255,0.75)';
      ctx.font = `600 24px ${FONT_STACK}`;
      ctx.textAlign = 'center';
      ctx.fillText('园区高光视频', contentX + CONTENT_W / 2, curY + mediaBoxH / 2 + 44);
      ctx.textAlign = 'left';
    }

    if (primaryMedia.kind === 'video') {
      const cx = contentX + CONTENT_W / 2;
      const cy = curY + mediaBoxH / 2;
      ctx.fillStyle = 'rgba(0, 0, 0, 0.52)';
      ctx.beginPath();
      ctx.arc(cx, cy, 34, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.moveTo(cx - 10, cy - 14);
      ctx.lineTo(cx - 10, cy + 14);
      ctx.lineTo(cx + 16, cy);
      ctx.closePath();
      ctx.fill();

      if (primaryMedia.durationSec) {
        const durText = formatHighlightDuration(primaryMedia.durationSec);
        ctx.font = `600 18px ${FONT_STACK}`;
        const bw = ctx.measureText(durText).width + 20;
        ctx.fillStyle = 'rgba(0,0,0,0.65)';
        drawRoundedRect(ctx, contentX + CONTENT_W - bw - 14, curY + mediaBoxH - 38, bw, 26, 13);
        ctx.fill();
        ctx.fillStyle = '#FFFFFF';
        ctx.fillText(durText, contentX + CONTENT_W - bw - 4, curY + mediaBoxH - 25);
      }
    } else if (primaryMedia.kind === 'gif') {
      ctx.fillStyle = 'rgba(0,0,0,0.65)';
      drawRoundedRect(ctx, contentX + CONTENT_W - 64, curY + mediaBoxH - 38, 50, 26, 13);
      ctx.fill();
      ctx.fillStyle = '#FFFFFF';
      ctx.font = `700 16px ${FONT_STACK}`;
      ctx.fillText('GIF', contentX + CONTENT_W - 52, curY + mediaBoxH - 25);
    }

    if (post.media.length > 1) {
      const badge = `共 ${post.media.length} 项媒体`;
      ctx.font = `600 16px ${FONT_STACK}`;
      const bw = ctx.measureText(badge).width + 22;
      ctx.fillStyle = 'rgba(0,0,0,0.58)';
      drawRoundedRect(ctx, contentX + 14, curY + 14, bw, 28, 14);
      ctx.fill();
      ctx.fillStyle = '#FFFFFF';
      ctx.fillText(badge, contentX + 25, curY + 28);
    }

    ctx.restore();
    curY += mediaBoxH + 24;
  }

  // 5. Title
  if (titleLines.length > 0) {
    ctx.fillStyle = '#111827';
    ctx.font = `700 34px ${FONT_STACK}`;
    ctx.textBaseline = 'top';
    for (const line of titleLines) {
      ctx.fillText(line, contentX, curY);
      curY += 46;
    }
    curY += 14;
  }

  // 6. Body content
  if (bodyLines.length > 0) {
    ctx.fillStyle = '#374151';
    ctx.font = `400 26px ${FONT_STACK}`;
    ctx.textBaseline = 'top';
    for (const line of bodyLines) {
      ctx.fillText(line, contentX, curY);
      curY += 38;
    }
    curY += 16;
  }

  // 7. Linked players pills
  if (post.linkedPlayers.length > 0) {
    let pillX = contentX;
    ctx.font = `600 19px ${FONT_STACK}`;
    ctx.textBaseline = 'middle';
    for (const p of post.linkedPlayers.slice(0, 4)) {
      const label = `@${p.nickname}`;
      const pw = ctx.measureText(label).width + 22;
      if (pillX + pw > contentX + CONTENT_W) break;
      ctx.fillStyle = '#FEF2F2';
      drawRoundedRect(ctx, pillX, curY, pw, 32, 16);
      ctx.fill();
      ctx.fillStyle = '#B91C1C';
      ctx.fillText(label, pillX + 11, curY + 16);
      pillX += pw + 10;
    }
    curY += 48;
  }

  // Divider
  ctx.fillStyle = '#F3F4F6';
  ctx.fillRect(contentX, curY + 6, CONTENT_W, 1.5);
  curY += 26;

  // 8. Author & stats footer inside card
  ctx.fillStyle = post.anonymous ? '#E5E7EB' : (post.authorAvatarBg || '#1F2937');
  ctx.beginPath();
  ctx.arc(contentX + 24, curY + 24, 24, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = post.anonymous ? '#6B7280' : '#FFFFFF';
  ctx.font = `700 20px ${FONT_STACK}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText((post.authorNickname || '球').slice(0, 1), contentX + 24, curY + 25);
  ctx.textAlign = 'left';

  ctx.fillStyle = '#111827';
  ctx.font = `600 23px ${FONT_STACK}`;
  ctx.fillText(post.authorNickname, contentX + 60, curY + 16);
  ctx.fillStyle = '#6B7280';
  ctx.font = `400 18px ${FONT_STACK}`;
  ctx.fillText('园区虎扑 · 集锦锐评', contentX + 60, curY + 40);

  ctx.textAlign = 'right';
  ctx.fillStyle = '#C60100';
  ctx.font = `700 22px ${FONT_STACK}`;
  ctx.fillText(`${post.likeCount} 亮了`, contentX + CONTENT_W, curY + 16);
  ctx.fillStyle = '#6B7280';
  ctx.font = `500 18px ${FONT_STACK}`;
  ctx.fillText(`${post.commentCount} 条锐评`, contentX + CONTENT_W, curY + 40);
  ctx.textAlign = 'left';

  // 9. Bottom watermark
  ctx.fillStyle = 'rgba(255,255,255,0.72)';
  ctx.font = `500 19px ${FONT_STACK}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('园区虎扑 YQHP · 记录球场高光与神吐槽', W / 2, H - 46);
  ctx.textAlign = 'left';

  return canvas.toDataURL('image/png');
}

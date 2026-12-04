import {
  formatJerseyNumber,
  starsToHupuScore,
} from '../shared/scoring';
import { derivePlayerStyleTitle, type PlayerStyleTitle } from '../shared/hotCommentTags';
import { pickRandomPosterTheme, type PosterBackdropTheme } from '../shared/posterThemes';
import type { CommentRecord, PlayerSummary } from '../shared/types';
import { getCustomAvatarImageSrc, getDefaultAvatarBgHex } from '../components/PlayerAvatar';

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function drawPlumpStar(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  outerRadius: number,
  color: string,
  alpha = 1,
) {
  const innerRadius = outerRadius * 0.48;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.beginPath();
  for (let i = 0; i < 10; i += 1) {
    const angle = (Math.PI / 5) * i - Math.PI / 2;
    const rad = i % 2 === 0 ? outerRadius : innerRadius;
    const x = cx + Math.cos(angle) * rad;
    const y = cy + Math.sin(angle) * rad;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
  ctx.restore();
}

function drawHalfRedStar(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  outerRadius: number,
) {
  drawPlumpStar(ctx, cx, cy, outerRadius, '#F4BFC0', 0.82);
  ctx.save();
  ctx.beginPath();
  ctx.rect(cx - outerRadius - 2, cy - outerRadius - 2, outerRadius + 2, outerRadius * 2 + 4);
  ctx.clip();
  drawPlumpStar(ctx, cx, cy, outerRadius, '#C60100', 1);
  ctx.restore();
}

function drawLightbulbIcon(ctx: CanvasRenderingContext2D, cx: number, cy: number, size: number) {
  ctx.save();
  ctx.strokeStyle = '#F59E0B';
  ctx.fillStyle = '#FFFBEB';
  ctx.lineWidth = 2.6;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const r = size * 0.36;
  ctx.beginPath();
  ctx.arc(cx, cy - size * 0.08, r, Math.PI * 0.78, Math.PI * 0.22, false);
  ctx.lineTo(cx + r * 0.46, cy + size * 0.31);
  ctx.lineTo(cx - r * 0.46, cy + size * 0.31);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Inner filament bolt
  ctx.beginPath();
  ctx.moveTo(cx + 1, cy - size * 0.19);
  ctx.lineTo(cx - 3.2, cy - size * 0.02);
  ctx.lineTo(cx + 2.5, cy - size * 0.02);
  ctx.lineTo(cx - 1, cy + size * 0.14);
  ctx.strokeStyle = '#F59E0B';
  ctx.lineWidth = 2;
  ctx.stroke();

  // Base line
  ctx.beginPath();
  ctx.moveTo(cx - r * 0.36, cy + size * 0.43);
  ctx.lineTo(cx + r * 0.36, cy + size * 0.43);
  ctx.stroke();
  ctx.restore();
}

function drawSearchMagnifier(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number) {
  ctx.save();
  ctx.strokeStyle = 'rgba(255,255,255,0.9)';
  ctx.lineWidth = 2.6;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(cx + r * 0.72, cy + r * 0.72);
  ctx.lineTo(cx + r * 1.45, cy + r * 1.45);
  ctx.stroke();
  ctx.restore();
}

function wrapLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number,
): string[] {
  const paragraphs = text.replace(/\r\n/g, '\n').split('\n');
  const lines: string[] = [];

  for (const para of paragraphs) {
    const chars = Array.from(para.trim());
    if (chars.length === 0) continue;
    let current = '';
    for (const ch of chars) {
      const next = current + ch;
      if (ctx.measureText(next).width > maxWidth && current.length > 0) {
        lines.push(current);
        current = ch;
        if (lines.length === maxLines) {
          const last = lines[maxLines - 1];
          lines[maxLines - 1] =
            last.length > 1 ? `${last.slice(0, last.length - 1)}…` : `${last}…`;
          return lines;
        }
      } else {
        current = next;
      }
    }
    if (current) {
      lines.push(current);
      if (lines.length === maxLines) return lines;
    }
  }
  return lines;
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

async function drawSquareAvatar(
  ctx: CanvasRenderingContext2D,
  player: PlayerSummary,
  x: number,
  y: number,
  size: number,
  radius: number,
  fontSans: string,
  fontScore: string,
) {
  const customSrc = getCustomAvatarImageSrc(player.avatarPreset);
  const jersey = formatJerseyNumber(player.jerseyNumber);
  const framePad = 4;
  const innerX = x + framePad;
  const innerY = y + framePad;
  const innerSize = size - framePad * 2;
  const innerRadius = Math.max(6, radius - 3);

  // Soft elevation shadow + crisp white portrait card frame so avatar stands out effortlessly on any dark/colored backdrop
  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.30)';
  ctx.shadowBlur = 22;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 8;
  drawRoundedRect(ctx, x, y, size, size, radius);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.94)';
  ctx.fill();
  ctx.restore();

  ctx.save();
  drawRoundedRect(ctx, innerX, innerY, innerSize, innerSize, innerRadius);
  ctx.clip();

  // Neutral light mat behind image avatars
  ctx.fillStyle = '#F5F5F7';
  ctx.fillRect(innerX, innerY, innerSize, innerSize);

  if (customSrc) {
    try {
      const img = await loadImage(customSrc);
      ctx.drawImage(img, innerX, innerY, innerSize, innerSize);
    } catch {
      const grad = ctx.createLinearGradient(innerX, innerY, innerX + innerSize, innerY + innerSize);
      grad.addColorStop(0, '#C60100');
      grad.addColorStop(1, '#1D2432');
      ctx.fillStyle = grad;
      ctx.fillRect(innerX, innerY, innerSize, innerSize);
    }
  } else {
    ctx.fillStyle = player.avatarBg ?? getDefaultAvatarBgHex(player.nickname, player.jerseyNumber);
    ctx.fillRect(innerX, innerY, innerSize, innerSize);
    ctx.fillStyle = '#FFFFFF';
    ctx.textAlign = 'center';
    ctx.font = `800 52px ${fontScore}`;
    ctx.fillText(jersey, innerX + innerSize / 2, innerY + innerSize * 0.57);
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.font = `600 19px ${fontSans}`;
    ctx.fillText(player.nickname.slice(0, 1).toUpperCase(), innerX + innerSize / 2, innerY + innerSize * 0.8);
    ctx.textAlign = 'left';
  }
  ctx.restore();

  // Subtle hairline inner rim for extra precision
  ctx.save();
  drawRoundedRect(ctx, innerX, innerY, innerSize, innerSize, innerRadius);
  ctx.strokeStyle = 'rgba(15, 23, 42, 0.08)';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.restore();
}

async function drawCircleCommentAvatar(
  ctx: CanvasRenderingContext2D,
  comment: CommentRecord,
  authorPlayer: PlayerSummary | undefined,
  x: number,
  y: number,
  size: number,
  fontSans: string,
  fontScore: string,
) {
  const authorPreset = authorPlayer?.avatarPreset ?? comment.authorAvatarPreset;
  const authorBg =
    authorPlayer?.avatarBg ??
    comment.authorAvatarBg ??
    getDefaultAvatarBgHex(comment.authorNickname, comment.authorJerseyNumber ?? '00');
  const customSrc = !comment.anonymous ? getCustomAvatarImageSrc(authorPreset) : undefined;

  ctx.save();
  ctx.beginPath();
  ctx.arc(x + size / 2, y + size / 2, size / 2, 0, Math.PI * 2);
  ctx.closePath();
  ctx.clip();

  if (comment.anonymous) {
    ctx.fillStyle = '#332E2B';
    ctx.fillRect(x, y, size, size);
    ctx.fillStyle = '#FFFFFF';
    ctx.textAlign = 'center';
    ctx.font = `700 26px ${fontSans}`;
    ctx.fillText('匿', x + size / 2, y + size * 0.64);
    ctx.textAlign = 'left';
  } else if (customSrc) {
    try {
      const img = await loadImage(customSrc);
      ctx.drawImage(img, x, y, size, size);
    } catch {
      const g = ctx.createLinearGradient(x, y, x + size, y + size);
      g.addColorStop(0, '#C60100');
      g.addColorStop(1, '#1D2432');
      ctx.fillStyle = g;
      ctx.fillRect(x, y, size, size);
    }
  } else {
    ctx.fillStyle = authorBg;
    ctx.fillRect(x, y, size, size);
    const jersey = formatJerseyNumber(
      authorPlayer?.jerseyNumber ?? comment.authorJerseyNumber ?? '00',
    );
    ctx.fillStyle = '#FFFFFF';
    ctx.textAlign = 'center';
    if (jersey === '--') {
      ctx.font = `700 26px ${fontSans}`;
      ctx.fillText(comment.authorNickname.slice(0, 1) || '观', x + size / 2, y + size * 0.64);
    } else {
      ctx.font = `800 26px ${fontScore}`;
      ctx.fillText(jersey, x + size / 2, y + size * 0.61);
    }
    ctx.textAlign = 'left';
  }
  ctx.restore();

  ctx.beginPath();
  ctx.arc(x + size / 2, y + size / 2, size / 2, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(0,0,0,0.06)';
  ctx.lineWidth = 1.5;
  ctx.stroke();
}

export interface RenderHupuPosterOptions {
  player: PlayerSummary;
  comments: CommentRecord[];
  allComments?: CommentRecord[];
  styleTitle?: PlayerStyleTitle | null;
  playersById?: Map<string, PlayerSummary>;
  currentDate: string;
  theme?: PosterBackdropTheme;
}

function drawPosterBackdrop(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  headerTopY: number,
  theme: PosterBackdropTheme,
) {
  // 1. Primary smooth atmospheric gradient
  const bgGrad = ctx.createLinearGradient(0, 0, W * 0.36, H);
  bgGrad.addColorStop(0, theme.gradient[0]);
  bgGrad.addColorStop(0.5, theme.gradient[1]);
  bgGrad.addColorStop(1, theme.gradient[2]);
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, W, H);

  ctx.save();

  // 2. Soft diffused top-right arena spotlight (pure light, zero sharp edges)
  const topGlow = ctx.createRadialGradient(
    W * 0.84,
    headerTopY - 10,
    10,
    W * 0.84,
    headerTopY - 10,
    W * 0.82,
  );
  topGlow.addColorStop(0, theme.spotlightColor);
  topGlow.addColorStop(0.6, 'rgba(0, 0, 0, 0)');
  topGlow.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = topGlow;
  ctx.fillRect(0, 0, W, H);

  // 3. Soft lower-left ambient depth glow
  const bottomGlow = ctx.createRadialGradient(
    W * 0.12,
    H * 0.92,
    10,
    W * 0.12,
    H * 0.92,
    W * 0.72,
  );
  bottomGlow.addColorStop(0, theme.accentGlowColor);
  bottomGlow.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = bottomGlow;
  ctx.fillRect(0, 0, W, H);

  // 4. Restrained editorial & 6 subtle patterned accents — strictly tucked toward edges/corners so text stays effortless to read
  switch (theme.variant) {
    case 'ambient_mesh': {
      const midOrb = ctx.createRadialGradient(
        W * 0.18,
        headerTopY + 40,
        10,
        W * 0.18,
        headerTopY + 40,
        W * 0.56,
      );
      midOrb.addColorStop(0, theme.meshGlowColor);
      midOrb.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = midOrb;
      ctx.fillRect(0, 0, W, H);
      break;
    }
    case 'silk_beam': {
      ctx.save();
      ctx.translate(W * 0.65, 0);
      ctx.rotate(-0.35);
      const beamGrad = ctx.createLinearGradient(0, -140, 0, 260);
      beamGrad.addColorStop(0, 'rgba(255, 255, 255, 0)');
      beamGrad.addColorStop(0.5, theme.meshGlowColor);
      beamGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
      ctx.fillStyle = beamGrad;
      ctx.fillRect(-W, -140, W * 2, 400);
      ctx.restore();
      break;
    }
    case 'hairline_frame': {
      ctx.strokeStyle = theme.subtleLineColor;
      ctx.lineWidth = 1.5;
      drawRoundedRect(ctx, 16, 16, W - 32, H - 32, 14);
      ctx.stroke();
      break;
    }
    case 'horizon_glow': {
      const bandGrad = ctx.createLinearGradient(0, 0, 0, headerTopY + 240);
      bandGrad.addColorStop(0, theme.meshGlowColor);
      bandGrad.addColorStop(0.65, 'rgba(255, 255, 255, 0)');
      bandGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = bandGrad;
      ctx.fillRect(0, 0, W, headerTopY + 240);
      break;
    }
    case 'pattern_basketball_corner': {
      // Subtle oversized basketball seam silhouette tucked in top-right & bottom-right corners
      const bx = W + 34;
      const by = 48;
      const br = 228;
      ctx.save();
      ctx.strokeStyle = theme.subtleLineColor;
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.arc(bx, by, br, 0, Math.PI * 2);
      ctx.stroke();
      // Gently curved seams clipped inside the ball
      ctx.beginPath();
      ctx.arc(bx, by, br, 0, Math.PI * 2);
      ctx.clip();
      ctx.beginPath();
      ctx.moveTo(bx - br, by - 12);
      ctx.quadraticCurveTo(bx - br * 0.25, by + 34, bx + br, by - 12);
      ctx.moveTo(bx - 16, by - br);
      ctx.quadraticCurveTo(bx - 64, by, bx - 16, by + br);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(bx - br * 0.72, by + 18, br * 0.62, -Math.PI * 0.45, Math.PI * 0.45);
      ctx.stroke();
      ctx.restore();

      // Subtle echo arc tucked in lower-right corner (below white card)
      ctx.save();
      ctx.strokeStyle = theme.subtleLineColor;
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.arc(W - 18, H + 46, 138, Math.PI * 1.05, Math.PI * 1.88);
      ctx.stroke();
      ctx.restore();
      break;
    }
    case 'pattern_court_arc': {
      // Clean half-court three-point & center-circle arcs softly arching along top-right perimeter
      ctx.save();
      ctx.strokeStyle = theme.subtleLineColor;
      ctx.lineWidth = 2;
      // Top-right sweeping 3-point arc (curves cleanly above the score zone)
      ctx.beginPath();
      ctx.arc(W * 0.92, -32, 265, Math.PI * 0.56, Math.PI * 1.04);
      ctx.stroke();
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(W * 0.92, -32, 165, Math.PI * 0.54, Math.PI * 1.04);
      ctx.stroke();
      // Tiny restricted-area arc in bottom-right footer corner
      ctx.beginPath();
      ctx.arc(W - 32, H - 14, 96, Math.PI * 1.05, Math.PI * 1.65);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(W - 32, H - 14, 54, Math.PI * 1.05, Math.PI * 1.65);
      ctx.stroke();
      ctx.restore();
      break;
    }
    case 'pattern_crown_rays': {
      // Luxury collector hairline frame + delicate golden radial crown ticks tucked in top-right halo
      ctx.save();
      ctx.strokeStyle = theme.subtleLineColor;
      ctx.lineWidth = 1.4;
      drawRoundedRect(ctx, 16, 16, W - 32, H - 32, 14);
      ctx.stroke();

      const cx = W - 64;
      const cy = 58;
      ctx.beginPath();
      ctx.arc(cx, cy, 128, Math.PI * 0.45, Math.PI * 1.15);
      ctx.stroke();
      ctx.lineWidth = 1.2;
      for (let i = 0; i < 11; i += 1) {
        const angle = Math.PI * 0.48 + (i / 10) * (Math.PI * 0.64);
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(angle) * 136, cy + Math.sin(angle) * 136);
        ctx.lineTo(cx + Math.cos(angle) * 164, cy + Math.sin(angle) * 164);
        ctx.stroke();
      }
      ctx.restore();
      break;
    }
    case 'pattern_parquet_weave': {
      // Classic Boston parquet chevron lines strictly restricted to top strip & bottom corner with soft fade
      ctx.save();
      ctx.strokeStyle = theme.subtleLineColor;
      ctx.lineWidth = 1.3;
      const step = 38;
      // Top-right corner subtle chevron weave
      for (let row = 0; row < 4; row += 1) {
        const y0 = 14 + row * 28;
        ctx.globalAlpha = 1 - row * 0.24;
        for (let x = W * 0.46; x < W - 12; x += step) {
          ctx.beginPath();
          ctx.moveTo(x, y0 + 12);
          ctx.lineTo(x + step * 0.5, y0);
          ctx.lineTo(x + step, y0 + 12);
          ctx.stroke();
        }
      }
      // Subtle bottom-right matching parquet accent
      for (let row = 0; row < 3; row += 1) {
        const y0 = H - 24 - row * 24;
        ctx.globalAlpha = 0.85 - row * 0.28;
        for (let x = W * 0.58; x < W - 14; x += step) {
          ctx.beginPath();
          ctx.moveTo(x, y0);
          ctx.lineTo(x + step * 0.5, y0 - 10);
          ctx.lineTo(x + step, y0);
          ctx.stroke();
        }
      }
      ctx.restore();
      break;
    }
    case 'pattern_net_mesh': {
      // Streetball basketball net diamond lattice softly peeking from top-right corner
      ctx.save();
      ctx.strokeStyle = theme.subtleLineColor;
      ctx.lineWidth = 1.3;
      const cell = 34;
      const originX = W - 260;
      const originY = -8;
      for (let r = 0; r < 5; r += 1) {
        for (let c = 0; c < 8; c += 1) {
          const cx = originX + c * cell + (r % 2 === 1 ? cell / 2 : 0);
          const cy = originY + r * (cell * 0.72);
          const distRatio = Math.hypot((W - cx) / 270, cy / 170);
          const fade = Math.max(0, 1 - distRatio * 0.92);
          if (fade <= 0.05) continue;
          ctx.globalAlpha = fade;
          ctx.beginPath();
          ctx.moveTo(cx, cy - cell * 0.36);
          ctx.lineTo(cx + cell * 0.5, cy);
          ctx.lineTo(cx, cy + cell * 0.36);
          ctx.lineTo(cx - cell * 0.5, cy);
          ctx.closePath();
          ctx.stroke();
        }
      }
      ctx.restore();
      break;
    }
    case 'pattern_dot_halftone': {
      // Modern editorial halftone dot constellation fading smoothly away from corners
      ctx.save();
      ctx.fillStyle = theme.subtleLineColor;
      const spacing = 22;
      // Top-right corner constellation
      for (let y = 18; y < 210; y += spacing) {
        for (let x = W - 270; x < W - 14; x += spacing) {
          const d = Math.hypot((W - x) / 260, y / 200);
          const alpha = Math.max(0, 1 - d);
          if (alpha <= 0.08) continue;
          ctx.globalAlpha = alpha;
          ctx.beginPath();
          ctx.arc(x, y, 1.3 + alpha * 1.4, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      // Bottom-right tiny echo constellation
      for (let y = H - 125; y < H - 14; y += spacing) {
        for (let x = W - 190; x < W - 14; x += spacing) {
          const d = Math.hypot((W - x) / 185, (H - y) / 120);
          const alpha = Math.max(0, 1 - d) * 0.85;
          if (alpha <= 0.08) continue;
          ctx.globalAlpha = alpha;
          ctx.beginPath();
          ctx.arc(x, y, 1.2 + alpha * 1.2, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.restore();
      break;
    }
  }

  // 5. Subtle edge vignette to anchor contrast for white header & footer text
  const vignette = ctx.createLinearGradient(0, 0, 0, H);
  vignette.addColorStop(0, 'rgba(0, 0, 0, 0.08)');
  vignette.addColorStop(0.3, 'rgba(0, 0, 0, 0)');
  vignette.addColorStop(0.75, 'rgba(0, 0, 0, 0)');
  vignette.addColorStop(1, 'rgba(0, 0, 0, 0.16)');
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, W, H);

  ctx.restore();
}

/**
 * 严格对标虎扑评分海报截图样式，支持多套随机赛场氛围背景：
 * - 顶部日期条
 * - 球员头像 + 昵称 + 球号 + 球风称号 + 右侧「园区评分 / 大数字 / X人评分」
 * - 红色斜切「园区亮回复」标签 + 纯白亮回复卡片（头像、昵称、园区红星级、金色点亮数、评论全文）
 * - 底部品牌搜索条
 */
export async function renderHupuPosterDataUrl({
  player,
  comments,
  allComments,
  styleTitle,
  playersById,
  currentDate,
  theme,
}: RenderHupuPosterOptions): Promise<string> {
  const activeTheme = theme ?? pickRandomPosterTheme();
  const fontSans =
    '-apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';
  const fontScore =
    '"DIN Alternate", "Oswald", -apple-system, BlinkMacSystemFont, "Helvetica Neue", sans-serif';

  const W = 750;
  const padX = 32;
  const cardX = padX;
  const cardW = W - padX * 2;
  const commentAvatarSize = 62;
  const commentTextLeftX = cardX + 26 + commentAvatarSize + 18;
  const commentTextMaxW = cardX + cardW - 28 - commentTextLeftX;
  const lineHeight = 42;

  const displayComments = comments.slice(0, 2);

  // Measure each comment block dynamically so poster fits 1 or 2 comments cleanly
  const measureCanvas = document.createElement('canvas');
  const measureCtx = measureCanvas.getContext('2d');
  if (!measureCtx) throw new Error('浏览器不支持画布渲染');
  measureCtx.font = `500 27px ${fontSans}`;

  const measuredBlocks = displayComments.map((c) => {
    const lines = wrapLines(measureCtx, c.content, commentTextMaxW, 6);
    const hasStars = !c.anonymous && c.authorStars !== null;
    const headerH = hasStars ? 74 : 50;
    const bodyH = Math.max(1, lines.length) * lineHeight;
    const totalH = headerH + bodyH + 34;
    return { comment: c, lines, hasStars, headerH, totalH };
  });

  const emptyStateH = 190;
  const whiteCardInnerH =
    measuredBlocks.length > 0
      ? measuredBlocks.reduce((acc, b) => acc + b.totalH, 0) + 36
      : emptyStateH;

  const topPillY = 34;
  const headerTopY = 104;
  const avatarSize = 136;
  const ribbonH = 52;
  const whiteCardTopY = headerTopY + avatarSize + 36 + ribbonH;
  const footerH = 138;
  const H = whiteCardTopY + whiteCardInnerH + footerH;

  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('浏览器不支持画布渲染');

  // Render selected random arena backdrop theme
  drawPosterBackdrop(ctx, W, H, headerTopY, activeTheme);

  // Top translucent date strip (clean, zero fake NBA labels)
  const dateText = `园区虎扑 · ${currentDate}`;
  ctx.font = `500 22px ${fontSans}`;
  const datePillW = Math.max(250, ctx.measureText(dateText).width + 38);
  const pillGrad = ctx.createLinearGradient(padX, topPillY, padX + datePillW + 80, topPillY);
  pillGrad.addColorStop(0, 'rgba(255, 255, 255, 0.16)');
  pillGrad.addColorStop(1, 'rgba(255, 255, 255, 0.02)');
  drawRoundedRect(ctx, padX, topPillY, datePillW + 50, 44, 6);
  ctx.fillStyle = pillGrad;
  ctx.fill();

  ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
  ctx.fillText(dateText, padX + 16, topPillY + 30);

  // Player Portrait (left)
  await drawSquareAvatar(
    ctx,
    player,
    padX,
    headerTopY,
    avatarSize,
    14,
    fontSans,
    fontScore,
  );

  // Player Name + Inline #Jersey + Optional Style Title Badge (middle)
  const resolvedStyleTitle =
    styleTitle !== undefined
      ? styleTitle
      : derivePlayerStyleTitle(player, allComments ?? comments);
  const nameX = padX + avatarSize + 22;
  const maxMiddleWidth = 348;
  const displayJersey = formatJerseyNumber(player.jerseyNumber);
  const jerseyText = `#${displayJersey}`;

  ctx.font = `600 22px ${fontScore}`;
  const jerseyW = ctx.measureText(jerseyText).width;
  const jerseyGap = 10;
  const maxNameWidth = Math.max(120, maxMiddleWidth - jerseyW - jerseyGap);

  ctx.font = `700 40px ${fontSans}`;
  let displayName = player.nickname;
  if (ctx.measureText(displayName).width > maxNameWidth) {
    let trimmed = displayName;
    while (trimmed.length > 1 && ctx.measureText(`${trimmed}…`).width > maxNameWidth) {
      trimmed = trimmed.slice(0, -1);
    }
    displayName = `${trimmed}…`;
  }
  const actualNameW = ctx.measureText(displayName).width;
  const nameBaselineY = resolvedStyleTitle ? headerTopY + 58 : headerTopY + 80;

  ctx.fillStyle = '#FFFFFF';
  ctx.fillText(displayName, nameX, nameBaselineY);

  ctx.fillStyle = 'rgba(255, 255, 255, 0.78)';
  ctx.font = `600 22px ${fontScore}`;
  ctx.fillText(jerseyText, nameX + actualNameW + jerseyGap, nameBaselineY - 2);

  if (resolvedStyleTitle) {
    const badgeLabel = resolvedStyleTitle.label;
    ctx.save();
    ctx.font = `700 21px ${fontSans}`;
    const labelW = ctx.measureText(badgeLabel).width;
    const badgeH = 34;
    const badgeW = Math.min(maxMiddleWidth, labelW + 26);
    const badgeY = headerTopY + 80;

    drawRoundedRect(ctx, nameX, badgeY, badgeW, badgeH, 6);
    if (resolvedStyleTitle.tone === 'elite') {
      const grad = ctx.createLinearGradient(nameX, badgeY, nameX + badgeW, badgeY + badgeH);
      grad.addColorStop(0, 'rgba(227, 28, 35, 0.92)');
      grad.addColorStop(1, 'rgba(180, 18, 22, 0.92)');
      ctx.fillStyle = grad;
      ctx.fill();
      ctx.strokeStyle = 'rgba(254, 215, 170, 0.55)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.fillStyle = '#FFFDF5';
    } else if (resolvedStyleTitle.tone === 'hype') {
      ctx.fillStyle = 'rgba(217, 119, 6, 0.88)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(254, 240, 138, 0.55)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.fillStyle = '#FFFFFF';
    } else {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.36)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.fillStyle = 'rgba(255, 255, 255, 0.95)';
    }

    ctx.fillText(badgeLabel, nameX + 13, badgeY + 24, badgeW - 22);
    ctx.restore();
  }

  // Right Rating Block: 园区评分 + Giant White Score + Rating Count
  const rightEdgeX = W - padX;
  ctx.textAlign = 'right';
  ctx.fillStyle = '#FFFFFF';
  ctx.font = `italic 900 27px ${fontSans}`;
  ctx.fillText('园区评分', rightEdgeX, headerTopY + 26);

  ctx.font = `800 84px ${fontScore}`;
  ctx.fillText(
    player.averageScore !== null ? player.averageScore.toFixed(1) : '--',
    rightEdgeX,
    headerTopY + 106,
  );

  ctx.fillStyle = 'rgba(255, 255, 255, 0.86)';
  ctx.font = `500 22px ${fontSans}`;
  ctx.fillText(`${player.ratingCount}人评分`, rightEdgeX, headerTopY + 136);
  ctx.textAlign = 'left';

  // Slanted Crimson Ribbon Tab (园区亮回复)
  const ribbonW = 186;
  const ribbonY = whiteCardTopY - ribbonH;
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(cardX + 8, ribbonY);
  ctx.lineTo(cardX + ribbonW - 14, ribbonY);
  ctx.quadraticCurveTo(cardX + ribbonW - 5, ribbonY, cardX + ribbonW - 1, ribbonY + 9);
  ctx.lineTo(cardX + ribbonW + 16, whiteCardTopY + 2);
  ctx.lineTo(cardX, whiteCardTopY + 2);
  ctx.lineTo(cardX, ribbonY + 8);
  ctx.quadraticCurveTo(cardX, ribbonY, cardX + 8, ribbonY);
  ctx.closePath();
  const ribbonGrad = ctx.createLinearGradient(cardX, ribbonY, cardX + ribbonW, whiteCardTopY);
  ribbonGrad.addColorStop(0, '#E31C23');
  ribbonGrad.addColorStop(1, '#C60100');
  ctx.fillStyle = ribbonGrad;
  ctx.fill();

  ctx.fillStyle = '#FFFFFF';
  ctx.font = `italic 900 27px ${fontSans}`;
  ctx.fillText('园区亮回复', cardX + 18, ribbonY + 36);
  ctx.restore();

  // Crisp Pure White Bright Replies Card
  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.16)';
  ctx.shadowBlur = 24;
  ctx.shadowOffsetY = 8;
  ctx.beginPath();
  ctx.moveTo(cardX, whiteCardTopY);
  ctx.lineTo(cardX + cardW - 10, whiteCardTopY);
  ctx.arcTo(cardX + cardW, whiteCardTopY, cardX + cardW, whiteCardTopY + 10, 10);
  ctx.lineTo(cardX + cardW, whiteCardTopY + whiteCardInnerH - 10);
  ctx.arcTo(
    cardX + cardW,
    whiteCardTopY + whiteCardInnerH,
    cardX + cardW - 10,
    whiteCardTopY + whiteCardInnerH,
    10,
  );
  ctx.lineTo(cardX + 10, whiteCardTopY + whiteCardInnerH);
  ctx.arcTo(
    cardX,
    whiteCardTopY + whiteCardInnerH,
    cardX,
    whiteCardTopY + whiteCardInnerH - 10,
    10,
  );
  ctx.lineTo(cardX, whiteCardTopY);
  ctx.closePath();
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.restore();

  // Comments inside white card
  if (measuredBlocks.length === 0) {
    ctx.textAlign = 'center';
    ctx.fillStyle = '#8E95A2';
    ctx.font = `500 25px ${fontSans}`;
    ctx.fillText('今日暂无人发布锐评，快来抢占首评！', W / 2, whiteCardTopY + emptyStateH / 2 + 8);
    ctx.textAlign = 'left';
  } else {
    let cursorY = whiteCardTopY + 26;
    for (let idx = 0; idx < measuredBlocks.length; idx += 1) {
      const block = measuredBlocks[idx];
      const c = block.comment;
      const authorPlayer = !c.anonymous ? playersById?.get(c.authorId) : undefined;

      if (idx > 0) {
        ctx.fillStyle = '#EFEFF2';
        ctx.fillRect(commentTextLeftX, cursorY - 12, cardX + cardW - 28 - commentTextLeftX, 1.5);
        cursorY += 12;
      }

      // Circular author avatar
      await drawCircleCommentAvatar(
        ctx,
        c,
        authorPlayer,
        cardX + 26,
        cursorY,
        commentAvatarSize,
        fontSans,
        fontScore,
      );

      // Author nickname
      ctx.fillStyle = '#7A808B';
      ctx.font = `500 24px ${fontSans}`;
      const displayAuthor = c.anonymous ? '匿名球友' : c.authorNickname;
      ctx.fillText(displayAuthor, commentTextLeftX, cursorY + 26);

      // Top-right golden lightbulb count
      const likeCount = c.likedBy.length;
      const bulbX = cardX + cardW - 38;
      const bulbY = cursorY + 18;
      drawLightbulbIcon(ctx, bulbX, bulbY, 28);

      ctx.textAlign = 'right';
      ctx.fillStyle = '#F59E0B';
      ctx.font = `600 28px ${fontScore}`;
      ctx.fillText(String(likeCount), bulbX - 20, cursorY + 28);
      ctx.textAlign = 'left';

      // 园区红 stars under nickname (if non-anonymous & rated)
      if (block.hasStars && c.authorStars !== null) {
        const hupuScore = starsToHupuScore(c.authorStars);
        const halfUnits = Math.max(0, Math.min(10, Math.round(hupuScore)));
        const starY = cursorY + 52;
        const starR = 11.5;
        const starGap = 27;
        for (let s = 1; s <= 5; s += 1) {
          const sx = commentTextLeftX + starR + (s - 1) * starGap;
          const threshold = s * 2;
          if (halfUnits >= threshold) {
            drawPlumpStar(ctx, sx, starY, starR, '#C60100', 1);
          } else if (halfUnits === threshold - 1) {
            drawHalfRedStar(ctx, sx, starY, starR);
          } else {
            drawPlumpStar(ctx, sx, starY, starR, '#F4BFC0', 0.8);
          }
        }
      }

      // Comment content text
      const textStartY = cursorY + block.headerH + 22;
      ctx.fillStyle = '#181A1F';
      ctx.font = `500 27px ${fontSans}`;
      block.lines.forEach((line, lineIdx) => {
        ctx.fillText(line, commentTextLeftX, textStartY + lineIdx * lineHeight);
      });

      cursorY += block.totalH;
    }
  }

  // Bottom Brand Search Footer (exact match to Hupu screenshot bottom)
  const footerTopY = whiteCardTopY + whiteCardInnerH + 34;

  // Red square badge icon (园区评分)
  const badgeSize = 48;
  drawRoundedRect(ctx, padX, footerTopY, badgeSize, badgeSize, 9);
  ctx.fillStyle = '#C60100';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.45)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.fillStyle = '#FFFFFF';
  ctx.textAlign = 'center';
  ctx.font = `800 17px ${fontSans}`;
  ctx.fillText('园区', padX + badgeSize / 2, footerTopY + 21);
  ctx.font = `700 13px ${fontSans}`;
  ctx.fillText('评分', padX + badgeSize / 2, footerTopY + 39);
  ctx.textAlign = 'left';

  // Translucent outlined search pill [ PlayerName  🔍 ]
  const searchX = padX + badgeSize + 12;
  const searchName = player.nickname.slice(0, 10);
  ctx.font = `600 24px ${fontSans}`;
  const searchW = Math.max(196, Math.min(340, ctx.measureText(searchName).width + 82));
  drawRoundedRect(ctx, searchX, footerTopY + 2, searchW, 44, 8);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.12)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.fillStyle = '#FFFFFF';
  ctx.fillText(searchName, searchX + 16, footerTopY + 32);
  drawSearchMagnifier(ctx, searchX + searchW - 28, footerTopY + 22, 9);

  // Bottom spaced slogan
  ctx.fillStyle = 'rgba(255, 255, 255, 0.88)';
  ctx.font = `500 21px ${fontSans}`;
  ctx.fillText('打 完 球   打 开 园 区 虎 扑', padX, footerTopY + 84);

  return canvas.toDataURL('image/png');
}

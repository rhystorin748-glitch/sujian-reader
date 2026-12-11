import type { ReaderTheme } from '../types/index.js';
import type { ReadingCard } from './card-splitter.js';

export const CARD_EXPORT_WIDTH = 1080;
export const CARD_EXPORT_HEIGHT = 1440;

export interface CardExportPalette {
  pageBg: string;
  cardBg: string;
  border: string;
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
}

export interface CardExportPayload {
  card: ReadingCard;
  cardIndex: number;
  totalCards: number;
  bookTitle: string;
  author: string;
  chapterTitle: string;
  theme: ReaderTheme;
}

const PALETTES: Record<ReaderTheme, CardExportPalette> = {
  light: {
    pageBg: '#f7f7f4',
    cardBg: '#ffffff',
    border: '#e4e4de',
    textPrimary: '#161615',
    textSecondary: '#6b6b66',
    textMuted: '#999993',
  },
  sepia: {
    pageBg: '#f1ece1',
    cardBg: '#faf6ee',
    border: '#ddd4c3',
    textPrimary: '#262018',
    textSecondary: '#6b5e4d',
    textMuted: '#968773',
  },
  dark: {
    pageBg: '#111213',
    cardBg: '#181a1c',
    border: '#2a2d30',
    textPrimary: '#e4e4e0',
    textSecondary: '#989993',
    textMuted: '#686a66',
  },
};

const SERIF_FONT =
  '"Songti SC", "Noto Serif SC", "Source Han Serif SC", "STSong", Georgia, serif';
const SANS_FONT =
  '-apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Helvetica Neue", sans-serif';

export function getCardExportPalette(theme: ReaderTheme): CardExportPalette {
  return PALETTES[theme] ?? PALETTES.light;
}

export function formatCardExportFileName(bookTitle: string, cardNumber: number): string {
  const safeTitle = bookTitle
    .trim()
    .replace(/[\\/:*?"<>|\s]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 32);
  const num = String(Math.max(1, Math.floor(cardNumber))).padStart(2, '0');
  return `sujian-${safeTitle || '素笺'}-no${num}.png`;
}

function truncateToWidth(
  text: string,
  maxWidth: number,
  measureText: (s: string) => number,
): string {
  if (measureText(text) <= maxWidth) return text;
  let result = text;
  while (result.length > 1 && measureText(`${result}…`) > maxWidth) {
    result = result.slice(0, -1);
  }
  return `${result}…`;
}

export function wrapCanvasTextLines(
  text: string,
  maxWidth: number,
  measureText: (s: string) => number,
  maxLines?: number,
): string[] {
  const paragraphs = text.replace(/\r\n/g, '\n').split('\n');
  const lines: string[] = [];

  for (const para of paragraphs) {
    const trimmed = para.trim();
    if (!trimmed) continue;

    let current = '';
    const tokens = trimmed.match(/[A-Za-z0-9_'-]+|\s+|./gu) ?? Array.from(trimmed);

    for (const token of tokens) {
      const candidate = current ? `${current}${token}` : token.trimStart();
      if (!candidate) continue;

      if (measureText(candidate) <= maxWidth) {
        current = candidate;
      } else if (current) {
        lines.push(current.trimEnd());
        current = token.trimStart();
        // 单个极长英文串超过 maxWidth 时逐字拆分
        while (current.length > 1 && measureText(current) > maxWidth) {
          let splitAt = current.length - 1;
          while (splitAt > 1 && measureText(current.slice(0, splitAt)) > maxWidth) {
            splitAt--;
          }
          lines.push(current.slice(0, splitAt));
          current = current.slice(splitAt);
        }
      } else {
        // 首 token 就超出宽度
        let rest = token.trim();
        while (rest.length > 1 && measureText(rest) > maxWidth) {
          let splitAt = rest.length - 1;
          while (splitAt > 1 && measureText(rest.slice(0, splitAt)) > maxWidth) {
            splitAt--;
          }
          lines.push(rest.slice(0, splitAt));
          rest = rest.slice(splitAt);
        }
        current = rest;
      }
    }

    if (current.trim()) {
      lines.push(current.trimEnd());
    }
  }

  if (maxLines && lines.length > maxLines) {
    const sliced = lines.slice(0, maxLines);
    const lastIdx = maxLines - 1;
    let lastLine = sliced[lastIdx]!.replace(/…+$/, '');
    while (lastLine.length > 1 && measureText(`${lastLine}…`) > maxWidth) {
      lastLine = lastLine.slice(0, -1);
    }
    sliced[lastIdx] = `${lastLine}…`;
    return sliced;
  }

  return lines;
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('插图加载失败，暂时无法导出该卡片'));
    img.src = src;
  });
}

function formatCardCounter(cardIndex: number, totalCards: number): string {
  const safeTotal = Math.max(1, totalCards);
  const safeCurrent = Math.max(1, Math.min(safeTotal, cardIndex + 1));
  const width = Math.max(2, String(safeTotal).length);
  return `NO. ${String(safeCurrent).padStart(width, '0')} / ${String(safeTotal).padStart(width, '0')}`;
}

export async function renderCardToPngBlob(payload: CardExportPayload): Promise<Blob> {
  const { card } = payload;
  if (card.kind === 'rich') {
    throw new Error('当前卡片包含复杂排版内容，暂不支持导出画册卡片');
  }

  const canvas = document.createElement('canvas');
  canvas.width = CARD_EXPORT_WIDTH;
  canvas.height = CARD_EXPORT_HEIGHT;

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('当前浏览器不支持 Canvas 渲染，无法导出卡片');
  }

  const palette = getCardExportPalette(payload.theme);
  const padOuter = 72;
  const cardX = padOuter;
  const cardY = padOuter;
  const cardW = CARD_EXPORT_WIDTH - padOuter * 2;
  const cardH = CARD_EXPORT_HEIGHT - padOuter * 2;
  const innerX = cardX + 84;
  const innerRight = cardX + cardW - 84;
  const innerW = innerRight - innerX;

  // 1. 画布底色与居中画册卡片
  ctx.fillStyle = palette.pageBg;
  ctx.fillRect(0, 0, CARD_EXPORT_WIDTH, CARD_EXPORT_HEIGHT);

  ctx.fillStyle = palette.cardBg;
  ctx.fillRect(cardX, cardY, cardW, cardH);

  ctx.strokeStyle = palette.border;
  ctx.lineWidth = 2;
  ctx.strokeRect(cardX + 1, cardY + 1, cardW - 2, cardH - 2);

  // 2. 顶部发丝元信息栏
  const headerY = cardY + 88;
  ctx.font = `500 22px ${SANS_FONT}`;
  ctx.fillStyle = palette.textSecondary;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(formatCardCounter(payload.cardIndex, payload.totalCards), innerX, headerY);

  ctx.textAlign = 'right';
  const shortTitle = truncateToWidth(
    payload.bookTitle.trim() || '素笺',
    innerW * 0.56,
    (s) => ctx.measureText(s).width,
  );
  ctx.fillText(shortTitle, innerRight, headerY);

  const topRuleY = cardY + 132;
  ctx.strokeStyle = palette.border;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(innerX, topRuleY);
  ctx.lineTo(innerRight, topRuleY);
  ctx.stroke();

  // 3. 中央核心内容区
  const contentTop = topRuleY + 56;
  const footerRuleY = cardY + cardH - 168;
  const contentHeight = footerRuleY - contentTop - 48;

  if (card.kind === 'image' && card.imageSrc) {
    const img = await loadImageElement(card.imageSrc);
    const captionSpace = card.caption ? 104 : 20;
    const maxImgW = innerW;
    const maxImgH = Math.max(240, contentHeight - captionSpace);
    const natW = img.naturalWidth || img.width || 600;
    const natH = img.naturalHeight || img.height || 600;
    const scale = Math.min(maxImgW / natW, maxImgH / natH, 1.5);
    const drawW = Math.round(natW * scale);
    const drawH = Math.round(natH * scale);
    const drawX = Math.round(innerX + (innerW - drawW) / 2);
    const drawY = Math.round(contentTop + (maxImgH - drawH) / 2);

    ctx.drawImage(img, drawX, drawY, drawW, drawH);

    if (card.caption) {
      ctx.font = `400 26px ${SERIF_FONT}`;
      ctx.fillStyle = palette.textSecondary;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      const capLines = wrapCanvasTextLines(
        card.caption,
        innerW * 0.9,
        (s) => ctx.measureText(s).width,
        2,
      );
      capLines.forEach((line, idx) => {
        ctx.fillText(line, CARD_EXPORT_WIDTH / 2, drawY + drawH + 34 + idx * 40);
      });
    }
  } else {
    const bodyText = card.text.trim() || '素笺轻读';
    const fontSize = bodyText.length <= 48 ? 46 : bodyText.length <= 96 ? 40 : 35;
    const lineHeight = Math.round(fontSize * 1.88);
    ctx.font = `400 ${fontSize}px ${SERIF_FONT}`;
    const bodyLines = wrapCanvasTextLines(
      bodyText,
      innerW,
      (s) => ctx.measureText(s).width,
      11,
    );

    const headingBlockHeight = card.heading ? 64 : 0;
    const totalBlockHeight = headingBlockHeight + bodyLines.length * lineHeight;
    let cursorY = Math.round(contentTop + Math.max(0, (contentHeight - totalBlockHeight) * 0.44));

    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';

    if (card.heading) {
      ctx.font = `500 24px ${SANS_FONT}`;
      ctx.fillStyle = palette.textSecondary;
      const safeHeading = truncateToWidth(card.heading, innerW, (s) => ctx.measureText(s).width);
      ctx.fillText(safeHeading, innerX, cursorY);
      cursorY += headingBlockHeight;
    }

    ctx.font = `400 ${fontSize}px ${SERIF_FONT}`;
    ctx.fillStyle = palette.textPrimary;
    for (const line of bodyLines) {
      ctx.fillText(line, innerX, cursorY);
      cursorY += lineHeight;
    }
  }

  // 4. 底部发丝落款栏
  ctx.strokeStyle = palette.border;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(innerX, footerRuleY);
  ctx.lineTo(innerRight, footerRuleY);
  ctx.stroke();

  const footerPrimaryY = footerRuleY + 56;
  const footerSecondaryY = footerRuleY + 96;

  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.font = `500 22px ${SANS_FONT}`;
  ctx.fillStyle = palette.textPrimary;
  const safeChapter = truncateToWidth(
    payload.chapterTitle.trim() || payload.bookTitle.trim() || '素笺',
    innerW * 0.62,
    (s) => ctx.measureText(s).width,
  );
  ctx.fillText(safeChapter, innerX, footerPrimaryY);

  ctx.font = `400 20px ${SANS_FONT}`;
  ctx.fillStyle = palette.textMuted;
  const safeAuthor = truncateToWidth(
    payload.author.trim() || '素笺阅读器',
    innerW * 0.62,
    (s) => ctx.measureText(s).width,
  );
  ctx.fillText(safeAuthor, innerX, footerSecondaryY);

  ctx.textAlign = 'right';
  ctx.font = `600 20px ${SANS_FONT}`;
  ctx.fillStyle = palette.textSecondary;
  ctx.fillText('SUJIAN · 素笺', innerRight, footerPrimaryY);

  ctx.font = `400 18px ${SANS_FONT}`;
  ctx.fillStyle = palette.textMuted;
  ctx.fillText('一笺一读', innerRight, footerSecondaryY);

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error('导出画册卡片失败，请稍后重试'));
        return;
      }
      resolve(blob);
    }, 'image/png');
  });
}

export async function exportReadingCardPng(payload: CardExportPayload): Promise<string> {
  const blob = await renderCardToPngBlob(payload);
  const fileName = formatCardExportFileName(payload.bookTitle, payload.cardIndex + 1);
  const url = URL.createObjectURL(blob);
  try {
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    link.remove();
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return fileName;
}

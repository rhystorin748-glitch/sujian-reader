import type { BookFormat } from '../types/index.js';

interface CoverPalette {
  page: string;
  card: string;
  border: string;
  accent: string;
  titleColor: string;
  subColor: string;
}

/** 风格 B · 画册杂志低饱和纸感色盘 */
const PALETTES: CoverPalette[] = [
  { page: '#f4f3ef', card: '#ffffff', border: '#deddd7', accent: '#161615', titleColor: '#161615', subColor: '#76766f' },
  { page: '#ece8df', card: '#f8f5ee', border: '#d8d0c0', accent: '#5a432f', titleColor: '#251f18', subColor: '#7a6b58' },
  { page: '#e8eceb', card: '#f6f8f7', border: '#cfd8d5', accent: '#354b47', titleColor: '#1b2624', subColor: '#667673' },
  { page: '#eceef2', card: '#f8f9fb', border: '#d4d8e0', accent: '#2f3d52', titleColor: '#1a202b', subColor: '#68707d' },
  { page: '#1c1d1f', card: '#232528', border: '#36393e', accent: '#dcd9cf', titleColor: '#f1f0eb', subColor: '#9b9b94' },
  { page: '#f1ebe8', card: '#fbf8f6', border: '#dfd3cd', accent: '#75443a', titleColor: '#281d1a', subColor: '#7d6862' },
];

function hashTitle(text: string): number {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return Math.abs(hash);
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function wrapTitleLines(title: string, maxCharsPerLine = 8, maxLines = 3): string[] {
  const clean = title.trim() || '未命名书籍';
  const lines: string[] = [];
  let current = '';
  let weight = 0;

  for (const char of clean) {
    const charWeight = /[\u0000-\u00ff]/.test(char) ? 0.55 : 1;
    if (weight + charWeight > maxCharsPerLine && current.length > 0) {
      lines.push(current);
      if (lines.length === maxLines) {
        const last = lines[maxLines - 1]!;
        lines[maxLines - 1] = last.slice(0, Math.max(1, last.length - 1)) + '…';
        return lines;
      }
      current = char;
      weight = charWeight;
    } else {
      current += char;
      weight += charWeight;
    }
  }

  if (current) {
    lines.push(current);
  }
  return lines;
}

export function generateBookCover(
  title: string,
  author: string,
  format: BookFormat,
): string {
  const palette = PALETTES[hashTitle(title) % PALETTES.length]!;
  const lines = wrapTitleLines(title);
  const safeAuthor = escapeXml((author || '未知作者').slice(0, 18));
  const badge = format.toUpperCase();

  const startY = lines.length === 1 ? 206 : lines.length === 2 ? 190 : 174;
  const lineHeight = 36;
  const titleSvg = lines
    .map(
      (line, idx) =>
        `<text x="150" y="${startY + idx * lineHeight}" text-anchor="middle" fill="${palette.titleColor}" font-size="23" font-weight="600" letter-spacing="2" font-family="'Songti SC','Noto Serif SC','PingFang SC',serif">${escapeXml(line)}</text>`,
    )
    .join('');

  const svg = [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 420" width="300" height="420">',
    `<rect width="300" height="420" fill="${palette.page}"/>`,
    `<rect x="18" y="18" width="264" height="384" fill="${palette.card}" stroke="${palette.border}" stroke-width="1.2"/>`,
    `<text x="36" y="50" fill="${palette.subColor}" font-size="10" font-weight="600" letter-spacing="2.2" font-family="-apple-system,BlinkMacSystemFont,sans-serif">SUJIAN</text>`,
    `<text x="264" y="50" text-anchor="end" fill="${palette.subColor}" font-size="10" font-weight="600" letter-spacing="2" font-family="-apple-system,BlinkMacSystemFont,sans-serif">${badge}</text>`,
    `<line x1="36" y1="64" x2="264" y2="64" stroke="${palette.border}" stroke-width="1"/>`,
    `<rect x="134" y="106" width="32" height="2" fill="${palette.accent}"/>`,
    titleSvg,
    `<line x1="36" y1="342" x2="264" y2="342" stroke="${palette.border}" stroke-width="1"/>`,
    `<text x="150" y="372" text-anchor="middle" fill="${palette.subColor}" font-size="12" letter-spacing="1" font-family="'PingFang SC',sans-serif">${safeAuthor}</text>`,
    '</svg>',
  ].join('');

  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

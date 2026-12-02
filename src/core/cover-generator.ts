import type { BookFormat } from '../types/index.js';

interface CoverPalette {
  bg: string;
  spine: string;
  accent: string;
  titleColor: string;
  subColor: string;
}

const PALETTES: CoverPalette[] = [
  { bg: '#2c4257', spine: '#223547', accent: '#c9a875', titleColor: '#f5f2eb', subColor: '#b7c7d6' },
  { bg: '#3e5446', spine: '#304337', accent: '#d2b48c', titleColor: '#f4f2ec', subColor: '#bfd0c4' },
  { bg: '#5a3d3b', spine: '#472f2d', accent: '#dec29b', titleColor: '#f7f3ed', subColor: '#d7c0bd' },
  { bg: '#45435b', spine: '#353348', accent: '#d0b98e', titleColor: '#f4f3f7', subColor: '#c3c1d4' },
  { bg: '#5c4b36', spine: '#483a28', accent: '#e0c69a', titleColor: '#f8f4ec', subColor: '#d6c6b2' },
  { bg: '#2f4f53', spine: '#243e42', accent: '#d5b98b', titleColor: '#f2f6f6', subColor: '#b4cdd0' },
  { bg: '#4b4e54', spine: '#3b3e43', accent: '#c8b698', titleColor: '#f5f5f4', subColor: '#c4c7cc' },
  { bg: '#4f3b4d', spine: '#3d2c3b', accent: '#dbc09c', titleColor: '#f7f3f6', subColor: '#d2bfd0' },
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

function wrapTitleLines(title: string, maxCharsPerLine = 9, maxLines = 3): string[] {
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

  const startY = lines.length === 1 ? 185 : lines.length === 2 ? 168 : 150;
  const lineHeight = 36;
  const titleSvg = lines
    .map(
      (line, idx) =>
        `<text x="165" y="${startY + idx * lineHeight}" text-anchor="middle" fill="${palette.titleColor}" font-size="24" font-weight="600" font-family="'Songti SC','Noto Serif SC','PingFang SC',serif">${escapeXml(line)}</text>`,
    )
    .join('');

  const svg = [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 420" width="300" height="420">',
    `<rect width="300" height="420" rx="8" fill="${palette.bg}"/>`,
    `<rect x="0" y="0" width="24" height="420" rx="4" fill="${palette.spine}"/>`,
    `<line x1="25" y1="0" x2="25" y2="420" stroke="rgba(255,255,255,0.12)" stroke-width="1"/>`,
    `<rect x="44" y="34" width="230" height="352" rx="4" fill="none" stroke="${palette.accent}" stroke-opacity="0.38" stroke-width="1.2"/>`,
    `<rect x="206" y="48" width="54" height="22" rx="11" fill="rgba(255,255,255,0.12)"/>`,
    `<text x="233" y="63" text-anchor="middle" fill="${palette.accent}" font-size="11" font-weight="600" letter-spacing="1" font-family="-apple-system,BlinkMacSystemFont,sans-serif">${badge}</text>`,
    `<line x1="125" y1="112" x2="205" y2="112" stroke="${palette.accent}" stroke-opacity="0.65" stroke-width="1.5"/>`,
    titleSvg,
    `<line x1="138" y1="286" x2="192" y2="286" stroke="${palette.accent}" stroke-opacity="0.5" stroke-width="1"/>`,
    `<text x="165" y="334" text-anchor="middle" fill="${palette.subColor}" font-size="14" font-family="'PingFang SC',sans-serif">${safeAuthor}</text>`,
    '</svg>',
  ].join('');

  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

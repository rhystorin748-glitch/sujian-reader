import type { Chapter, ParsedBook, TocItem } from '../types/index.js';

export type TxtEncoding = 'utf-8' | 'utf-16le' | 'utf-16be' | 'gb18030';

export interface TxtParseOptions {
  /** 单章最大字数阈值，超过将按段落自动拆分 */
  maxChapterChars?: number;
  /** 自动分段的目标字数 */
  targetChunkChars?: number;
}

const DEFAULT_MAX_CHAPTER_CHARS = 30_000;
const DEFAULT_TARGET_CHUNK_CHARS = 15_000;
const MAX_HEADING_LENGTH = 40;

const CHAPTER_HEADING_PATTERNS: RegExp[] = [
  /^第\s*[零〇一二三四五六七八九十百千万两0-9]+\s*[章节回卷部篇集幕折](?:[\s:：、.\-—·].*)?$/,
  /^(?:楔子|序章|序言|序|前言|引子|引言|导言|尾声|后记|跋|番外|外传|终章|大结局)(?:[\s:：、.\-—·].*)?$/,
  /^(?:Chapter|CHAPTER|Part|PART|Book|BOOK)\s*(?:[0-9]+|[IVXLCDM]+)(?:[\s:：.\-—].*)?$/,
  /^(?:Prologue|PROLOGUE|Epilogue|EPILOGUE)(?:[\s:：.\-—].*)?$/,
  /^卷\s*[零〇一二三四五六七八九十百千万0-9]+(?:[\s:：、.\-—·].*)?$/,
];

export function detectTxtEncoding(bytes: Uint8Array): TxtEncoding {
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return 'utf-8';
  }
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return 'utf-16le';
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return 'utf-16be';
  }

  // 截取前 64KB 样本进行严格 UTF-8 校验，避免恰好截断在多字节字符中间
  let sampleEnd = Math.min(bytes.length, 65536);
  if (sampleEnd < bytes.length) {
    // 若末尾处于 UTF-8 续字节或起始字节位置，最多回退 3 字节到完整字符边界
    let back = 0;
    while (back < 3 && sampleEnd > 0 && (bytes[sampleEnd - 1]! & 0xc0) === 0x80) {
      sampleEnd--;
      back++;
    }
    if (sampleEnd > 0 && (bytes[sampleEnd - 1]! & 0x80) !== 0) {
      sampleEnd--;
    }
  }

  const sample = bytes.subarray(0, sampleEnd);
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(sample);
    return 'utf-8';
  } catch {
    return 'gb18030';
  }
}

export function decodeTxtBuffer(buffer: ArrayBuffer): { text: string; encoding: TxtEncoding } {
  const bytes = new Uint8Array(buffer);
  const encoding = detectTxtEncoding(bytes);
  const decoder = new TextDecoder(encoding);
  const text = decoder.decode(bytes).replace(/^\uFEFF/, '');
  return { text, encoding };
}

export function isChapterHeadingLine(rawLine: string): boolean {
  const line = rawLine.trim();
  if (!line || line.length > MAX_HEADING_LENGTH) return false;
  // 排除以常见句末标点结尾的普通正文长句
  if (/[。！？；，,]$/.test(line) && line.length > 16) return false;
  return CHAPTER_HEADING_PATTERNS.some((pattern) => pattern.test(line));
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderChapterHtml(title: string, paragraphs: string[]): string {
  const parts: string[] = [`<h2 class="chapter-heading">${escapeHtml(title)}</h2>`];
  for (const para of paragraphs) {
    parts.push(`<p>${escapeHtml(para)}</p>`);
  }
  return parts.join('\n');
}

interface RawSection {
  title: string;
  paragraphs: string[];
  charCount: number;
}

function splitLargeSection(
  section: RawSection,
  maxChapterChars: number,
  targetChunkChars: number,
  isFallbackParts: boolean,
): RawSection[] {
  if (section.charCount <= maxChapterChars) {
    return [section];
  }

  const result: RawSection[] = [];
  let currentParas: string[] = [];
  let currentChars = 0;
  let partNo = 1;

  const flush = () => {
    if (currentParas.length === 0) return;
    const title = isFallbackParts
      ? `第 ${partNo} 部分`
      : `${section.title}（${partNo}）`;
    result.push({
      title,
      paragraphs: currentParas,
      charCount: Math.max(1, currentChars),
    });
    currentParas = [];
    currentChars = 0;
    partNo++;
  };

  for (const para of section.paragraphs) {
    const paraLen = para.length;
    if (currentChars > 0 && currentChars + paraLen > targetChunkChars) {
      flush();
    }

    // 极端情况：单段无换行文本本身超过 maxChapterChars，按字符边界兜底切分
    if (paraLen > maxChapterChars) {
      let offset = 0;
      while (offset < paraLen) {
        const slice = para.slice(offset, offset + targetChunkChars);
        currentParas.push(slice);
        currentChars += slice.length;
        offset += targetChunkChars;
        if (currentChars >= targetChunkChars) {
          flush();
        }
      }
      continue;
    }

    currentParas.push(para);
    currentChars += paraLen;
  }

  flush();
  return result;
}

function stripTxtExtension(fileName: string): string {
  return fileName.replace(/\.txt$/i, '').trim() || '未命名文档';
}

export function parseTxt(
  buffer: ArrayBuffer,
  fileName = 'book.txt',
  options: TxtParseOptions = {},
): ParsedBook {
  const maxChapterChars = options.maxChapterChars ?? DEFAULT_MAX_CHAPTER_CHARS;
  const targetChunkChars = options.targetChunkChars ?? DEFAULT_TARGET_CHUNK_CHARS;
  const bookTitle = stripTxtExtension(fileName);

  const { text } = decodeTxtBuffer(buffer);
  const normalized = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = normalized.split('\n');

  const rawSections: RawSection[] = [];
  let currentTitle: string | null = null;
  let currentParas: string[] = [];
  let currentChars = 0;
  let detectedHeadingCount = 0;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    if (isChapterHeadingLine(trimmed)) {
      if (currentTitle !== null) {
        rawSections.push({
          title: currentTitle,
          paragraphs: currentParas,
          charCount: Math.max(1, currentChars),
        });
      } else if (currentParas.length > 0) {
        rawSections.push({
          title: '序章 / 前言',
          paragraphs: currentParas,
          charCount: Math.max(1, currentChars),
        });
      }
      currentTitle = trimmed;
      currentParas = [];
      currentChars = 0;
      detectedHeadingCount++;
    } else {
      currentParas.push(trimmed);
      currentChars += trimmed.length;
    }
  }

  if (currentTitle !== null) {
    rawSections.push({
      title: currentTitle,
      paragraphs: currentParas,
      charCount: Math.max(1, currentChars),
    });
  } else if (currentParas.length > 0) {
    rawSections.push({
      title: bookTitle,
      paragraphs: currentParas,
      charCount: Math.max(1, currentChars),
    });
  }

  if (rawSections.length === 0) {
    rawSections.push({
      title: bookTitle,
      paragraphs: ['（该文本文件内容为空）'],
      charCount: 1,
    });
  }

  const finalSections: RawSection[] = [];
  const noHeadings = detectedHeadingCount === 0;

  for (const section of rawSections) {
    const chunks = splitLargeSection(section, maxChapterChars, targetChunkChars, noHeadings);
    finalSections.push(...chunks);
  }

  const chapters: Chapter[] = finalSections.map((section, index) => ({
    index,
    id: `txt-chapter-${index}`,
    title: section.title,
    charCount: section.charCount,
    getHtml: async () => renderChapterHtml(section.title, section.paragraphs),
  }));

  const toc: TocItem[] = chapters.map((ch) => ({
    title: ch.title,
    chapterIndex: ch.index,
    level: 0,
  }));

  return {
    title: bookTitle,
    author: '未知作者',
    chapters,
    toc,
    cleanup: () => {
      // TXT 不产生 Blob URL，无需释放
    },
  };
}

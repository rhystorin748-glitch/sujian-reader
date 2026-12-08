import type { ComicChapter, ComicPage, ParsedComic, TocItem } from '../types/index.js';
import { ZipArchive, ZipError } from './zip.js';

export class ComicParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ComicParseError';
  }
}

export interface ParseComicOptions {
  extractCover?: boolean;
}

const IMAGE_MIME_MAP: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
};

const NATURAL_COLLATOR = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: 'base',
});

function getFileExtension(path: string): string {
  const clean = path.split('/').pop() ?? '';
  const dotIdx = clean.lastIndexOf('.');
  if (dotIdx <= 0) return '';
  return clean.slice(dotIdx).toLowerCase();
}

function getImageMimeType(path: string): string | null {
  const ext = getFileExtension(path);
  return IMAGE_MIME_MAP[ext] ?? null;
}

function isIgnoredEntry(path: string): boolean {
  if (!path || path.endsWith('/')) return true;
  const parts = path.split('/');
  for (const part of parts) {
    if (!part) continue;
    if (part === '__MACOSX') return true;
    if (part.startsWith('.')) return true;
  }
  return false;
}

export function compareNaturalPath(a: string, b: string): number {
  const partsA = a.split('/');
  const partsB = b.split('/');
  const len = Math.min(partsA.length, partsB.length);
  for (let i = 0; i < len; i++) {
    const cmp = NATURAL_COLLATOR.compare(partsA[i]!, partsB[i]!);
    if (cmp !== 0) return cmp;
  }
  return partsA.length - partsB.length;
}

function stripExtension(fileName: string): string {
  const base = fileName.replace(/^.*[\\/]/, '');
  return base.replace(/\.(cbz|zip)$/i, '').trim() || '未命名漫画';
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function extractXmlTagText(xml: string, tagName: string): string {
  const match = xml.match(new RegExp(`<${tagName}\\b[^>]*>([\\s\\S]*?)</${tagName}>`, 'i'));
  if (!match?.[1]) return '';
  return match[1]
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim();
}

async function parseComicInfoMetadata(
  zip: ZipArchive,
): Promise<{ title?: string; author?: string }> {
  const entryName = zip
    .listEntries()
    .find((name) => !isIgnoredEntry(name) && /(^|\/)comicinfo\.xml$/i.test(name));
  if (!entryName) return {};

  try {
    const xml = await zip.readText(entryName);
    const series = extractXmlTagText(xml, 'Series');
    const title = extractXmlTagText(xml, 'Title');
    const number = extractXmlTagText(xml, 'Number');
    const writer = extractXmlTagText(xml, 'Writer');
    const penciller = extractXmlTagText(xml, 'Penciller');
    const author = writer || penciller || undefined;

    let resolvedTitle: string | undefined;
    if (series && title && series !== title) {
      resolvedTitle = number ? `${series} #${number} ${title}` : `${series} · ${title}`;
    } else if (title) {
      resolvedTitle = title;
    } else if (series) {
      resolvedTitle = number ? `${series} #${number}` : series;
    }

    return {
      ...(resolvedTitle ? { title: resolvedTitle } : {}),
      ...(author ? { author } : {}),
    };
  } catch {
    return {};
  }
}

async function createCoverDataUrl(bytes: Uint8Array, mimeType: string): Promise<string | undefined> {
  if (bytes.byteLength === 0) return undefined;

  // 浏览器环境下尽量压缩为轻量缩略图，避免将几 MB 原图直接存入书架元数据
  if (
    typeof document !== 'undefined' &&
    typeof Image !== 'undefined' &&
    typeof URL !== 'undefined' &&
    typeof URL.createObjectURL === 'function'
  ) {
    const resized = await tryResizeCoverWithCanvas(bytes, mimeType);
    if (resized) return resized;
  }

  // 非浏览器环境（如 jsdom 单测）或 canvas 不可用时，小图直接编码为 DataURL
  if (bytes.byteLength <= 512 * 1024) {
    return `data:${mimeType};base64,${bytesToBase64(bytes)}`;
  }

  return undefined;
}

async function tryResizeCoverWithCanvas(
  bytes: Uint8Array,
  mimeType: string,
): Promise<string | undefined> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blobUrl = URL.createObjectURL(new Blob([copy], { type: mimeType }));

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('load cover failed'));
      el.src = blobUrl;
    });

    const naturalWidth = img.naturalWidth || img.width;
    const naturalHeight = img.naturalHeight || img.height;
    if (naturalWidth <= 0 || naturalHeight <= 0) return undefined;

    const maxWidth = 360;
    const maxHeight = 540;
    const scale = Math.min(1, maxWidth / naturalWidth, maxHeight / naturalHeight);
    const targetWidth = Math.max(1, Math.round(naturalWidth * scale));
    const targetHeight = Math.max(1, Math.round(naturalHeight * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return undefined;

    ctx.drawImage(img, 0, 0, targetWidth, targetHeight);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
    return dataUrl.startsWith('data:image/') ? dataUrl : undefined;
  } catch {
    return undefined;
  } finally {
    URL.revokeObjectURL(blobUrl);
  }
}

interface ImageEntry {
  zipPath: string;
  relativePath: string;
  mimeType: string;
}

function stripCommonRootFolders(entries: ImageEntry[]): ImageEntry[] {
  let current = entries;
  while (current.length > 0) {
    const firstParts = current[0]!.relativePath.split('/');
    if (firstParts.length < 2) break;
    const candidateRoot = firstParts[0]!;
    const allShareRoot = current.every((item) => {
      const parts = item.relativePath.split('/');
      return parts.length >= 2 && parts[0] === candidateRoot;
    });
    if (!allShareRoot) break;
    current = current.map((item) => ({
      ...item,
      relativePath: item.relativePath.slice(candidateRoot.length + 1),
    }));
  }
  return current;
}

export async function parseComic(
  buffer: ArrayBuffer,
  fileName: string,
  options: ParseComicOptions = {},
): Promise<ParsedComic> {
  let zip: ZipArchive;
  try {
    zip = ZipArchive.parse(buffer);
  } catch (err) {
    if (err instanceof ZipError) {
      throw new ComicParseError(
        err.code === 'ENCRYPTED'
          ? '暂不支持受密码保护的加密漫画压缩包'
          : `漫画压缩包损坏或格式无效：${err.message}`,
      );
    }
    throw new ComicParseError('无法解析漫画压缩包文件');
  }

  const rawImages: ImageEntry[] = [];
  for (const entryName of zip.listEntries()) {
    if (isIgnoredEntry(entryName)) continue;
    const mimeType = getImageMimeType(entryName);
    if (!mimeType) continue;
    rawImages.push({
      zipPath: entryName,
      relativePath: entryName,
      mimeType,
    });
  }

  if (rawImages.length === 0) {
    throw new ComicParseError('压缩包内未找到可阅读的图片文件（支持 JPG/PNG/WebP/GIF/AVIF）');
  }

  const normalizedImages = stripCommonRootFolders(rawImages);
  normalizedImages.sort((a, b) => compareNaturalPath(a.relativePath, b.relativePath));

  const comicInfo = await parseComicInfoMetadata(zip);
  const title = comicInfo.title || stripExtension(fileName);
  const author = comicInfo.author || '漫画';

  // 按所在目录分组为章节/分话
  const groupOrder: string[] = [];
  const groups = new Map<string, ImageEntry[]>();

  for (const item of normalizedImages) {
    const slashIdx = item.relativePath.lastIndexOf('/');
    const dirKey = slashIdx > 0 ? item.relativePath.slice(0, slashIdx) : '';
    const existing = groups.get(dirKey);
    if (existing) {
      existing.push(item);
    } else {
      groupOrder.push(dirKey);
      groups.set(dirKey, [item]);
    }
  }

  // 根目录散图排在最前，其余子目录按自然顺序排列
  groupOrder.sort((a, b) => {
    if (a === '' && b === '') return 0;
    if (a === '') return -1;
    if (b === '') return 1;
    return compareNaturalPath(a, b);
  });

  const activeBlobUrls = new Set<string>();
  const canCreateObjectUrl =
    typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function';

  const createPage = (entry: ImageEntry, pageIndex: number): ComicPage => {
    let cachedUrl: string | null = null;
    let pending: Promise<string> | null = null;
    const baseName = entry.relativePath.split('/').pop() ?? entry.relativePath;

    const releaseUrl = () => {
      if (cachedUrl && cachedUrl.startsWith('blob:')) {
        URL.revokeObjectURL(cachedUrl);
        activeBlobUrls.delete(cachedUrl);
      }
      cachedUrl = null;
    };

    const loadUrl = (): Promise<string> => {
      if (cachedUrl) return Promise.resolve(cachedUrl);
      if (pending) return pending;

      pending = (async () => {
        const bytes = await zip.readBytes(entry.zipPath);
        if (canCreateObjectUrl) {
          const copy = new Uint8Array(bytes.byteLength);
          copy.set(bytes);
          const blobUrl = URL.createObjectURL(new Blob([copy], { type: entry.mimeType }));
          activeBlobUrls.add(blobUrl);
          cachedUrl = blobUrl;
        } else {
          cachedUrl = `data:${entry.mimeType};base64,${bytesToBase64(bytes)}`;
        }
        return cachedUrl;
      })().finally(() => {
        pending = null;
      });

      return pending;
    };

    return {
      index: pageIndex,
      name: baseName,
      mimeType: entry.mimeType,
      loadUrl,
      releaseUrl,
    };
  };

  const hasSubfolders = groupOrder.some((key) => key !== '');
  const chapters: ComicChapter[] = [];
  const toc: TocItem[] = [];

  for (let chIdx = 0; chIdx < groupOrder.length; chIdx++) {
    const dirKey = groupOrder[chIdx]!;
    const entries = groups.get(dirKey)!;
    entries.sort((a, b) => compareNaturalPath(a.relativePath, b.relativePath));

    const chapterTitle =
      dirKey === ''
        ? hasSubfolders
          ? '封面 / 序'
          : title
        : dirKey.replace(/\//g, ' / ');

    const pages = entries.map((entry, pIdx) => createPage(entry, pIdx));
    chapters.push({
      index: chIdx,
      id: `comic-ch-${chIdx}`,
      title: chapterTitle,
      pages,
    });
    toc.push({
      title: chapterTitle,
      chapterIndex: chIdx,
      level: 0,
    });
  }

  let coverDataUrl: string | undefined;
  if (options.extractCover) {
    const firstEntry = groups.get(groupOrder[0]!)?.[0];
    if (firstEntry) {
      try {
        const firstBytes = await zip.readBytes(firstEntry.zipPath);
        coverDataUrl = await createCoverDataUrl(firstBytes, firstEntry.mimeType);
      } catch {
        coverDataUrl = undefined;
      }
    }
  }

  return {
    title,
    author,
    ...(coverDataUrl ? { coverDataUrl } : {}),
    chapters,
    toc,
    totalPages: normalizedImages.length,
    cleanup: () => {
      for (const chapter of chapters) {
        for (const page of chapter.pages) {
          page.releaseUrl();
        }
      }
      for (const url of activeBlobUrls) {
        URL.revokeObjectURL(url);
      }
      activeBlobUrls.clear();
    },
  };
}

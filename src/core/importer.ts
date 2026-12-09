import type { BookFormat, BookMeta } from '../types/index.js';
import { addBook, listBooks, replaceBookContent } from '../storage/book-store.js';
import { parseComic } from './comic-parser.js';
import { generateBookCover } from './cover-generator.js';
import { parseEpub } from './epub-parser.js';
import { parseTxt } from './txt-parser.js';

export type DuplicateStrategy = 'skip' | 'replace' | 'keep';

export interface DuplicateBookNotice {
  fileName: string;
  title: string;
  existingBook: BookMeta;
  /** 同一批次中当前文件之后尚未处理的文件数 */
  remainingFiles: number;
}

export interface ImportFailure {
  fileName: string;
  reason: string;
}

export interface BatchImportResult {
  imported: BookMeta[];
  replaced: BookMeta[];
  skipped: DuplicateBookNotice[];
  failed: ImportFailure[];
}

export interface ImportBookOptions {
  /** 检测到重复书籍时的决策回调；未提供时默认按 defaultDuplicateStrategy 处理 */
  onDuplicate?: (
    notice: DuplicateBookNotice,
  ) => Promise<DuplicateStrategy> | DuplicateStrategy;
  /** 未提供 onDuplicate 时的默认去重策略，默认为 'skip' */
  defaultDuplicateStrategy?: DuplicateStrategy;
}

interface ParsedBookCandidate {
  meta: BookMeta;
  fileName: string;
  buffer: ArrayBuffer;
}

const FINGERPRINT_SAMPLE_CHUNK = 65536; // 64 KiB
const GENERIC_AUTHORS = new Set(['未知作者', '未知画师', 'unknown', '']);

function generateId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `book-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function normalizeMatchText(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ');
}

/** 零依赖极速内容指纹：结合格式、字节长度与头/中/尾采样双 32-bit FNV-1a 哈希 */
export function computeFileFingerprint(format: BookFormat, buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const len = bytes.length;

  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;

  const feedRange = (start: number, end: number) => {
    for (let i = start; i < end; i++) {
      const b = bytes[i]!;
      h1 ^= b;
      h1 = Math.imul(h1, 0x01000193);
      h2 ^= b ^ (i & 0xff);
      h2 = Math.imul(h2, 0x85ebca6b);
    }
  };

  if (len <= FINGERPRINT_SAMPLE_CHUNK * 3) {
    feedRange(0, len);
  } else {
    const midStart = Math.floor((len - FINGERPRINT_SAMPLE_CHUNK) / 2);
    feedRange(0, FINGERPRINT_SAMPLE_CHUNK);
    feedRange(midStart, midStart + FINGERPRINT_SAMPLE_CHUNK);
    feedRange(len - FINGERPRINT_SAMPLE_CHUNK, len);
  }

  return `${format}:${len}:${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

/** 根据内容指纹或元数据特征在已有书架中识别重复书籍 */
export function findDuplicateBook(
  existingBooks: BookMeta[],
  candidate: Pick<
    BookMeta,
    'format' | 'title' | 'author' | 'fileSize' | 'chapterCount' | 'totalChars' | 'fileFingerprint'
  >,
): BookMeta | undefined {
  const candidateTitle = normalizeMatchText(candidate.title);
  const candidateAuthor = normalizeMatchText(candidate.author);

  // 1. 优先通过二进制内容指纹精确匹配（即便重命名文件也能准确识别）
  if (candidate.fileFingerprint) {
    const byFingerprint = existingBooks.find(
      (book) => book.fileFingerprint && book.fileFingerprint === candidate.fileFingerprint,
    );
    if (byFingerprint) return byFingerprint;
  }

  // 2. 兼容历史无指纹数据：格式 + 文件大小 + 归一化书名一致
  const byExactMeta = existingBooks.find(
    (book) =>
      book.format === candidate.format &&
      book.fileSize === candidate.fileSize &&
      normalizeMatchText(book.title) === candidateTitle,
  );
  if (byExactMeta) return byExactMeta;

  // 3. 同一书籍轻微重打包场景：格式 + 书名 + 明确作者 + 章节数相同且字数/页数接近
  if (!GENERIC_AUTHORS.has(candidateAuthor)) {
    const byContentSignature = existingBooks.find((book) => {
      if (book.format !== candidate.format) return false;
      if (book.chapterCount !== candidate.chapterCount) return false;
      if (normalizeMatchText(book.title) !== candidateTitle) return false;
      if (normalizeMatchText(book.author) !== candidateAuthor) return false;
      const tolerance = Math.max(50, Math.round(Math.max(book.totalChars, candidate.totalChars) * 0.01));
      return Math.abs(book.totalChars - candidate.totalChars) <= tolerance;
    });
    if (byContentSignature) return byContentSignature;
  }

  return undefined;
}

export function detectBookFormat(fileName: string): BookFormat | null {
  const lower = fileName.trim().toLowerCase();
  if (lower.endsWith('.epub')) return 'epub';
  if (lower.endsWith('.txt')) return 'txt';
  if (lower.endsWith('.cbz') || lower.endsWith('.zip')) return 'cbz';
  return null;
}

async function readFileAsArrayBuffer(file: File): Promise<ArrayBuffer> {
  if (typeof file.arrayBuffer === 'function') {
    return file.arrayBuffer();
  }
  return new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error ?? new Error('读取本地文件失败'));
    reader.readAsArrayBuffer(file);
  });
}

async function parseBookCandidate(file: File, timestamp: number): Promise<ParsedBookCandidate> {
  const format = detectBookFormat(file.name);
  if (!format) {
    throw new Error('仅支持导入 .epub、.txt、.cbz 或 .zip 格式的文件');
  }

  const buffer = await readFileAsArrayBuffer(file);
  if (buffer.byteLength === 0) {
    throw new Error('文件内容为空，无法导入');
  }

  const fileFingerprint = computeFileFingerprint(format, buffer);

  if (format === 'cbz') {
    const parsedComic = await parseComic(buffer, file.name, { extractCover: true });
    try {
      const coverDataUrl =
        parsedComic.coverDataUrl || generateBookCover(parsedComic.title, parsedComic.author, format);

      const meta: BookMeta = {
        id: generateId(),
        title: parsedComic.title,
        author: parsedComic.author,
        format,
        fileSize: buffer.byteLength,
        coverDataUrl,
        chapterCount: parsedComic.chapters.length,
        totalChars: Math.max(1, parsedComic.totalPages),
        addedAt: timestamp,
        lastReadAt: timestamp,
        progressPercent: 0,
        fileFingerprint,
      };

      return { meta, fileName: file.name, buffer };
    } finally {
      parsedComic.cleanup();
    }
  }

  const parsed =
    format === 'epub'
      ? await parseEpub(buffer, file.name)
      : parseTxt(buffer, file.name);

  try {
    const coverDataUrl =
      parsed.coverDataUrl || generateBookCover(parsed.title, parsed.author, format);
    const totalChars = parsed.chapters.reduce((sum, ch) => sum + Math.max(1, ch.charCount), 0);

    const meta: BookMeta = {
      id: generateId(),
      title: parsed.title,
      author: parsed.author,
      format,
      fileSize: buffer.byteLength,
      coverDataUrl,
      chapterCount: parsed.chapters.length,
      totalChars,
      addedAt: timestamp,
      lastReadAt: timestamp,
      progressPercent: 0,
      fileFingerprint,
    };

    return { meta, fileName: file.name, buffer };
  } finally {
    parsed.cleanup();
  }
}

export async function importSingleFile(file: File, timestamp = Date.now()): Promise<BookMeta> {
  const candidate = await parseBookCandidate(file, timestamp);
  await addBook(candidate.meta, {
    bookId: candidate.meta.id,
    fileName: candidate.fileName,
    data: candidate.buffer,
  });
  return candidate.meta;
}

export async function importBookFiles(
  files: FileList | File[],
  options: ImportBookOptions = {},
): Promise<BatchImportResult> {
  const list = Array.from(files);
  const imported: BookMeta[] = [];
  const replaced: BookMeta[] = [];
  const skipped: DuplicateBookNotice[] = [];
  const failed: ImportFailure[] = [];
  const baseTime = Date.now();
  const defaultStrategy = options.defaultDuplicateStrategy ?? 'skip';

  const knownBooks = await listBooks();

  for (let i = 0; i < list.length; i++) {
    const file = list[i]!;
    try {
      // 递增 1ms 保持批量导入时的顺序稳定
      const candidate = await parseBookCandidate(file, baseTime + i);
      const duplicate = findDuplicateBook(knownBooks, candidate.meta);

      if (duplicate) {
        const notice: DuplicateBookNotice = {
          fileName: candidate.fileName,
          title: candidate.meta.title,
          existingBook: duplicate,
          remainingFiles: list.length - 1 - i,
        };

        const strategy = options.onDuplicate
          ? await options.onDuplicate(notice)
          : defaultStrategy;

        if (strategy === 'skip') {
          skipped.push(notice);
          continue;
        }

        if (strategy === 'replace') {
          const updatedMeta: BookMeta = {
            ...candidate.meta,
            id: duplicate.id,
            addedAt: duplicate.addedAt,
            lastReadAt: duplicate.lastReadAt,
            progressPercent: duplicate.progressPercent,
          };
          await replaceBookContent(updatedMeta, {
            bookId: duplicate.id,
            fileName: candidate.fileName,
            data: candidate.buffer,
          });
          const idx = knownBooks.findIndex((b) => b.id === duplicate.id);
          if (idx >= 0) {
            knownBooks[idx] = updatedMeta;
          }
          replaced.push(updatedMeta);
          continue;
        }
      }

      await addBook(candidate.meta, {
        bookId: candidate.meta.id,
        fileName: candidate.fileName,
        data: candidate.buffer,
      });
      knownBooks.push(candidate.meta);
      imported.push(candidate.meta);
    } catch (err) {
      failed.push({
        fileName: file.name,
        reason: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return { imported, replaced, skipped, failed };
}

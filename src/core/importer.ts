import type { BookFormat, BookMeta } from '../types/index.js';
import { addBook } from '../storage/book-store.js';
import { parseComic } from './comic-parser.js';
import { generateBookCover } from './cover-generator.js';
import { parseEpub } from './epub-parser.js';
import { parseTxt } from './txt-parser.js';

export interface ImportFailure {
  fileName: string;
  reason: string;
}

export interface BatchImportResult {
  imported: BookMeta[];
  failed: ImportFailure[];
}

function generateId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `book-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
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

export async function importSingleFile(file: File, timestamp = Date.now()): Promise<BookMeta> {
  const format = detectBookFormat(file.name);
  if (!format) {
    throw new Error('仅支持导入 .epub、.txt、.cbz 或 .zip 格式的文件');
  }

  const buffer = await readFileAsArrayBuffer(file);
  if (buffer.byteLength === 0) {
    throw new Error('文件内容为空，无法导入');
  }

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
      };

      await addBook(meta, {
        bookId: meta.id,
        fileName: file.name,
        data: buffer,
      });

      return meta;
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
    };

    await addBook(meta, {
      bookId: meta.id,
      fileName: file.name,
      data: buffer,
    });

    return meta;
  } finally {
    parsed.cleanup();
  }
}

export async function importBookFiles(
  files: FileList | File[],
): Promise<BatchImportResult> {
  const list = Array.from(files);
  const imported: BookMeta[] = [];
  const failed: ImportFailure[] = [];
  const baseTime = Date.now();

  for (let i = 0; i < list.length; i++) {
    const file = list[i]!;
    try {
      // 递增 1ms 保持批量导入时的顺序稳定
      const meta = await importSingleFile(file, baseTime + i);
      imported.push(meta);
    } catch (err) {
      failed.push({
        fileName: file.name,
        reason: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return { imported, failed };
}

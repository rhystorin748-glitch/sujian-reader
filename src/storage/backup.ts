import type {
  BackupBookEntry,
  BackupBookmarkRecord,
  BackupProgressRecord,
  BackupRestoreResult,
  BackupSummary,
  BookFormat,
  BookMeta,
  Bookmark,
  ReaderBackupV1,
} from '../types/index.js';
import { clampRatio, isNearBookmarkPosition } from '../core/progress.js';
import {
  addBookmark,
  listAllBookmarks,
  listAllProgress,
  listBooks,
  listBookmarks,
  saveProgress,
} from './book-store.js';
import { loadSettings, sanitizeSettings, saveSettings } from './settings-store.js';

export const BACKUP_SCHEMA_VERSION = 1 as const;
export const BACKUP_APP_ID = 'local-ebook-reader' as const;

export class BackupError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BackupError';
  }
}

function normalizeMatchText(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ');
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isValidFormat(value: unknown): value is BookFormat {
  return value === 'epub' || value === 'txt' || value === 'cbz';
}

function safeNonNegativeInt(value: unknown, fallback = 0): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(0, Math.floor(value));
}

function safeTimestamp(value: unknown, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return fallback;
  return Math.floor(value);
}

function createRestoredBookmarkId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `bm-r-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
}

export async function getBackupSummary(): Promise<BackupSummary> {
  const [books, progressList, bookmarks] = await Promise.all([
    listBooks(),
    listAllProgress(),
    listAllBookmarks(),
  ]);
  const bookIds = new Set(books.map((b) => b.id));
  const booksWithProgressCount = progressList.filter((p) => bookIds.has(p.bookId)).length;
  const bookmarkCount = bookmarks.filter((bm) => bookIds.has(bm.bookId)).length;

  return {
    bookCount: books.length,
    booksWithProgressCount,
    bookmarkCount,
  };
}

export async function exportBackupData(exportedAt = Date.now()): Promise<ReaderBackupV1> {
  const [books, progressList, bookmarks] = await Promise.all([
    listBooks(),
    listAllProgress(),
    listAllBookmarks(),
  ]);

  const progressByBookId = new Map(progressList.map((p) => [p.bookId, p]));
  const bookmarksByBookId = new Map<string, Bookmark[]>();
  for (const bm of bookmarks) {
    const arr = bookmarksByBookId.get(bm.bookId);
    if (arr) {
      arr.push(bm);
    } else {
      bookmarksByBookId.set(bm.bookId, [bm]);
    }
  }

  const bookEntries: BackupBookEntry[] = books.map((book) => {
    const progress = progressByBookId.get(book.id);
    const bookBookmarks = (bookmarksByBookId.get(book.id) ?? [])
      .slice()
      .sort((a, b) => b.createdAt - a.createdAt)
      .map<BackupBookmarkRecord>((bm) => ({
        id: bm.id,
        chapterIndex: bm.chapterIndex,
        chapterTitle: bm.chapterTitle,
        chapterRatio: clampRatio(bm.chapterRatio),
        excerpt: bm.excerpt,
        createdAt: bm.createdAt,
      }));

    const entry: BackupBookEntry = {
      bookId: book.id,
      title: book.title,
      author: book.author,
      format: book.format,
      fileSize: book.fileSize,
      chapterCount: book.chapterCount,
      bookmarks: bookBookmarks,
    };

    if (progress) {
      entry.progress = {
        chapterIndex: progress.chapterIndex,
        chapterRatio: clampRatio(progress.chapterRatio),
        percent: Math.max(0, Math.min(100, progress.percent)),
        updatedAt: progress.updatedAt,
      };
    }

    return entry;
  });

  return {
    schemaVersion: BACKUP_SCHEMA_VERSION,
    app: BACKUP_APP_ID,
    exportedAt,
    settings: loadSettings(),
    books: bookEntries,
  };
}

export function serializeBackup(backup: ReaderBackupV1): string {
  return `${JSON.stringify(backup, null, 2)}\n`;
}

export function formatBackupFileName(timestamp = Date.now()): string {
  const date = new Date(timestamp);
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  return `sujian-backup-${yyyy}-${mm}-${dd}.json`;
}

export function parseBackupJson(rawText: string): ReaderBackupV1 {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new BackupError('备份文件不是有效的 JSON 格式，请检查文件内容');
  }

  if (!isRecord(parsed)) {
    throw new BackupError('备份文件结构不正确');
  }

  if (parsed.app !== BACKUP_APP_ID) {
    throw new BackupError('这不是素笺阅读器生成的备份文件');
  }

  if (parsed.schemaVersion !== BACKUP_SCHEMA_VERSION) {
    throw new BackupError(`不支持的备份格式版本（v${String(parsed.schemaVersion)}）`);
  }

  if (!Array.isArray(parsed.books)) {
    throw new BackupError('备份文件缺少有效的书籍记录列表');
  }

  const now = Date.now();
  const exportedAt = safeTimestamp(parsed.exportedAt, now);
  const settings = sanitizeSettings(parsed.settings);

  const books: BackupBookEntry[] = [];
  for (const rawItem of parsed.books) {
    if (!isRecord(rawItem)) {
      throw new BackupError('备份文件中包含损坏的书籍条目');
    }
    const bookId = typeof rawItem.bookId === 'string' ? rawItem.bookId.trim() : '';
    const title = typeof rawItem.title === 'string' ? rawItem.title.trim() : '';
    const author = typeof rawItem.author === 'string' ? rawItem.author.trim() : '未知作者';
    const format = rawItem.format;

    if (!bookId || !title || !isValidFormat(format)) {
      throw new BackupError('备份文件中的书籍元信息不完整');
    }

    let progress: BackupProgressRecord | undefined;
    if (rawItem.progress !== undefined && rawItem.progress !== null) {
      if (!isRecord(rawItem.progress)) {
        throw new BackupError(`《${title}》的阅读进度字段格式无效`);
      }
      const rawPercent =
        typeof rawItem.progress.percent === 'number' && Number.isFinite(rawItem.progress.percent)
          ? rawItem.progress.percent
          : 0;
      progress = {
        chapterIndex: safeNonNegativeInt(rawItem.progress.chapterIndex, 0),
        chapterRatio: clampRatio(
          typeof rawItem.progress.chapterRatio === 'number' ? rawItem.progress.chapterRatio : 0,
        ),
        percent: Math.max(0, Math.min(100, rawPercent)),
        updatedAt: safeTimestamp(rawItem.progress.updatedAt, exportedAt),
      };
    }

    const rawBookmarks = Array.isArray(rawItem.bookmarks) ? rawItem.bookmarks : [];
    const bookmarks: BackupBookmarkRecord[] = [];
    for (const rawBm of rawBookmarks) {
      if (!isRecord(rawBm)) continue;
      const chapterIndex = safeNonNegativeInt(rawBm.chapterIndex, 0);
      const chapterTitle =
        typeof rawBm.chapterTitle === 'string' && rawBm.chapterTitle.trim()
          ? rawBm.chapterTitle.trim()
          : `第 ${chapterIndex + 1} 章`;
      const excerpt =
        typeof rawBm.excerpt === 'string' && rawBm.excerpt.trim()
          ? rawBm.excerpt.trim()
          : chapterTitle;
      const id =
        typeof rawBm.id === 'string' && rawBm.id.trim()
          ? rawBm.id.trim()
          : createRestoredBookmarkId();
      bookmarks.push({
        id,
        chapterIndex,
        chapterTitle,
        chapterRatio: clampRatio(
          typeof rawBm.chapterRatio === 'number' ? rawBm.chapterRatio : 0,
        ),
        excerpt,
        createdAt: safeTimestamp(rawBm.createdAt, exportedAt),
      });
    }

    books.push({
      bookId,
      title,
      author: author || '未知作者',
      format,
      fileSize: safeNonNegativeInt(rawItem.fileSize, 0),
      chapterCount: Math.max(1, safeNonNegativeInt(rawItem.chapterCount, 1)),
      ...(progress ? { progress } : {}),
      bookmarks,
    });
  }

  return {
    schemaVersion: BACKUP_SCHEMA_VERSION,
    app: BACKUP_APP_ID,
    exportedAt,
    settings,
    books,
  };
}

function matchBookOnShelf(entry: BackupBookEntry, shelfBooks: BookMeta[]): BookMeta | undefined {
  // 1. 精确匹配 bookId
  const byId = shelfBooks.find((b) => b.id === entry.bookId);
  if (byId) return byId;

  const targetTitle = normalizeMatchText(entry.title);
  const targetAuthor = normalizeMatchText(entry.author);

  // 2. 跨浏览器重新导入后，按 书名 + 作者 + 格式 + 文件大小 匹配
  const byFingerprint = shelfBooks.find(
    (b) =>
      b.format === entry.format &&
      b.fileSize === entry.fileSize &&
      normalizeMatchText(b.title) === targetTitle &&
      normalizeMatchText(b.author) === targetAuthor,
  );
  if (byFingerprint) return byFingerprint;

  // 3. 当书架上仅有唯一一本同书名+同格式的书时兜底匹配
  const byTitleAndFormat = shelfBooks.filter(
    (b) => b.format === entry.format && normalizeMatchText(b.title) === targetTitle,
  );
  if (byTitleAndFormat.length === 1) {
    return byTitleAndFormat[0];
  }

  return undefined;
}

export async function restoreBackupData(backup: ReaderBackupV1): Promise<BackupRestoreResult> {
  const settings = saveSettings(backup.settings);
  const shelfBooks = await listBooks();
  const allExistingBookmarks = await listAllBookmarks();
  const occupiedBookmarkIds = new Set(allExistingBookmarks.map((b) => b.id));

  let matchedBooks = 0;
  let restoredProgressCount = 0;
  let restoredBookmarksCount = 0;
  let skippedDuplicateBookmarksCount = 0;
  const unmatchedBooks: string[] = [];

  for (const entry of backup.books) {
    const target = matchBookOnShelf(entry, shelfBooks);
    if (!target) {
      if (entry.progress || entry.bookmarks.length > 0) {
        unmatchedBooks.push(entry.title);
      }
      continue;
    }

    matchedBooks++;
    const maxChapterIdx = Math.max(0, target.chapterCount - 1);

    if (entry.progress) {
      const clampedChapter = Math.max(0, Math.min(maxChapterIdx, entry.progress.chapterIndex));
      await saveProgress({
        bookId: target.id,
        chapterIndex: clampedChapter,
        chapterRatio: clampRatio(entry.progress.chapterRatio),
        percent: Math.max(0, Math.min(100, entry.progress.percent)),
        updatedAt: entry.progress.updatedAt,
      });
      restoredProgressCount++;
    }

    if (entry.bookmarks.length > 0) {
      const existingForBook = await listBookmarks(target.id);
      for (const bm of entry.bookmarks) {
        const clampedChapter = Math.max(0, Math.min(maxChapterIdx, bm.chapterIndex));
        const clampedRatio = clampRatio(bm.chapterRatio);

        const isDuplicate = existingForBook.some(
          (ex) =>
            isNearBookmarkPosition(ex.chapterIndex, ex.chapterRatio, clampedChapter, clampedRatio, 0.01) &&
            normalizeMatchText(ex.excerpt) === normalizeMatchText(bm.excerpt),
        );
        if (isDuplicate) {
          skippedDuplicateBookmarksCount++;
          continue;
        }

        let bookmarkId = bm.id;
        if (occupiedBookmarkIds.has(bookmarkId)) {
          bookmarkId = createRestoredBookmarkId();
        }
        occupiedBookmarkIds.add(bookmarkId);

        const newBookmark: Bookmark = {
          id: bookmarkId,
          bookId: target.id,
          chapterIndex: clampedChapter,
          chapterTitle: bm.chapterTitle,
          chapterRatio: clampedRatio,
          excerpt: bm.excerpt,
          createdAt: bm.createdAt,
        };
        await addBookmark(newBookmark);
        existingForBook.push(newBookmark);
        restoredBookmarksCount++;
      }
    }
  }

  return {
    settings,
    matchedBooks,
    restoredProgressCount,
    restoredBookmarksCount,
    skippedDuplicateBookmarksCount,
    unmatchedBooks,
  };
}

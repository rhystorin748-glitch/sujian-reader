import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach } from 'vitest';
import type { BookMeta } from '../../src/types/index.js';
import {
  BACKUP_APP_ID,
  BACKUP_SCHEMA_VERSION,
  BackupError,
  exportBackupData,
  formatBackupFileName,
  getBackupSummary,
  parseBackupJson,
  restoreBackupData,
  serializeBackup,
} from '../../src/storage/backup.js';
import {
  addBook,
  addBookmark,
  deleteBook,
  getBookMeta,
  getProgress,
  listBookmarks,
  saveProgress,
} from '../../src/storage/book-store.js';
import { closeReaderDb, DB_NAME } from '../../src/storage/db.js';
import { loadSettings, saveSettings } from '../../src/storage/settings-store.js';

async function resetIndexedDb(): Promise<void> {
  await closeReaderDb();
  await new Promise<void>((resolve, reject) => {
    const req = indexedDB.deleteDatabase(DB_NAME);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
    req.onblocked = () => resolve();
  });
}

function makeBookMeta(overrides: Partial<BookMeta> = {}): BookMeta {
  return {
    id: overrides.id ?? 'book-a',
    title: overrides.title ?? '山林旧事',
    author: overrides.author ?? '林深',
    format: overrides.format ?? 'epub',
    fileSize: overrides.fileSize ?? 4096,
    coverDataUrl: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
    chapterCount: overrides.chapterCount ?? 5,
    totalChars: overrides.totalChars ?? 25000,
    addedAt: overrides.addedAt ?? 1000,
    lastReadAt: overrides.lastReadAt ?? 2000,
    progressPercent: overrides.progressPercent ?? 0,
  };
}

describe('Backup export and restore', () => {
  beforeEach(async () => {
    localStorage.clear();
    await resetIndexedDb();
  });

  it('exports summary, settings, progress, and bookmarks to valid JSON', async () => {
    const meta = makeBookMeta({ id: 'b-1', title: '江南手记', format: 'txt', fileSize: 8192 });
    await addBook(meta, { bookId: 'b-1', fileName: '江南手记.txt', data: new ArrayBuffer(16) });
    await saveProgress({
      bookId: 'b-1',
      chapterIndex: 2,
      chapterRatio: 0.45,
      percent: 52.4,
      updatedAt: 5000,
    });
    await addBookmark({
      id: 'bm-1',
      bookId: 'b-1',
      chapterIndex: 2,
      chapterTitle: '第三章 午后书店',
      chapterRatio: 0.45,
      excerpt: '午后的阳光斜照在木质书架上。',
      createdAt: 5100,
    });
    saveSettings({ theme: 'sepia', mode: 'paginated', fontSize: 22, fontFamily: 'serif' });

    const summary = await getBackupSummary();
    expect(summary).toEqual({
      bookCount: 1,
      booksWithProgressCount: 1,
      bookmarkCount: 1,
    });

    const exportedAt = new Date(2026, 11, 3).getTime();
    const backup = await exportBackupData(exportedAt);
    expect(backup.app).toBe(BACKUP_APP_ID);
    expect(backup.schemaVersion).toBe(BACKUP_SCHEMA_VERSION);
    expect(backup.settings.theme).toBe('sepia');
    expect(backup.settings.fontSize).toBe(22);
    expect(backup.books).toHaveLength(1);
    expect(backup.books[0]!.progress?.chapterIndex).toBe(2);
    expect(backup.books[0]!.bookmarks).toHaveLength(1);
    expect(formatBackupFileName(exportedAt)).toBe('sujian-backup-2026-12-03.json');

    const roundTripped = parseBackupJson(serializeBackup(backup));
    expect(roundTripped).toEqual(backup);
  });

  it('restores progress, bookmarks, and settings after re-importing a book with a new bookId', async () => {
    const originalBook = makeBookMeta({
      id: 'old-uuid-1',
      title: '山林旧事',
      author: '林深',
      format: 'epub',
      fileSize: 12345,
      chapterCount: 4,
    });
    const missingBook = makeBookMeta({
      id: 'old-uuid-2',
      title: '尚未重导的书',
      author: '某作者',
      format: 'txt',
      fileSize: 6789,
      chapterCount: 3,
    });
    await addBook(originalBook, { bookId: originalBook.id, fileName: 'a.epub', data: new ArrayBuffer(8) });
    await addBook(missingBook, { bookId: missingBook.id, fileName: 'b.txt', data: new ArrayBuffer(8) });
    await saveProgress({
      bookId: originalBook.id,
      chapterIndex: 3,
      chapterRatio: 0.6,
      percent: 78.5,
      updatedAt: 9000,
    });
    await saveProgress({
      bookId: missingBook.id,
      chapterIndex: 1,
      chapterRatio: 0.2,
      percent: 33.0,
      updatedAt: 9100,
    });
    await addBookmark({
      id: 'bm-orig',
      bookId: originalBook.id,
      chapterIndex: 3,
      chapterTitle: '第四章',
      chapterRatio: 0.6,
      excerpt: '远山钟声回荡在松林间。',
      createdAt: 9200,
    });
    saveSettings({ theme: 'dark', fontSize: 20, lineHeight: 2.0 });

    const serialized = serializeBackup(await exportBackupData(9500));

    // 模拟换浏览器/清缓存后重新导入同一本书（生成全新的 bookId）
    await deleteBook(originalBook.id);
    await deleteBook(missingBook.id);
    localStorage.clear();

    const reimported = makeBookMeta({
      id: 'new-uuid-999',
      title: '山林旧事',
      author: '林深',
      format: 'epub',
      fileSize: 12345,
      chapterCount: 4,
    });
    await addBook(reimported, { bookId: reimported.id, fileName: 'a.epub', data: new ArrayBuffer(8) });

    const parsed = parseBackupJson(serialized);
    const result = await restoreBackupData(parsed);

    expect(result.matchedBooks).toBe(1);
    expect(result.restoredProgressCount).toBe(1);
    expect(result.restoredBookmarksCount).toBe(1);
    expect(result.skippedDuplicateBookmarksCount).toBe(0);
    expect(result.unmatchedBooks).toEqual(['尚未重导的书']);

    expect(loadSettings().theme).toBe('dark');
    expect(loadSettings().fontSize).toBe(20);

    const restoredProgress = await getProgress('new-uuid-999');
    expect(restoredProgress?.chapterIndex).toBe(3);
    expect(restoredProgress?.chapterRatio).toBeCloseTo(0.6, 5);
    expect((await getBookMeta('new-uuid-999'))?.progressPercent).toBeCloseTo(78.5, 1);

    const restoredBookmarks = await listBookmarks('new-uuid-999');
    expect(restoredBookmarks).toHaveLength(1);
    expect(restoredBookmarks[0]!.excerpt).toBe('远山钟声回荡在松林间。');

    // 再次重复恢复同一份备份时自动跳过重复书签，不产生冗余条目
    const secondRun = await restoreBackupData(parsed);
    expect(secondRun.restoredBookmarksCount).toBe(0);
    expect(secondRun.skippedDuplicateBookmarksCount).toBe(1);
    expect(await listBookmarks('new-uuid-999')).toHaveLength(1);
  });

  it('rejects malformed or incompatible backup files with clear errors', () => {
    expect(() => parseBackupJson('not json')).toThrow(BackupError);
    expect(() => parseBackupJson(JSON.stringify({ app: 'other-app', schemaVersion: 1, books: [] }))).toThrow(
      '这不是素笺阅读器生成的备份文件',
    );
    expect(() =>
      parseBackupJson(JSON.stringify({ app: BACKUP_APP_ID, schemaVersion: 99, books: [] })),
    ).toThrow('不支持的备份格式版本');
    expect(() =>
      parseBackupJson(JSON.stringify({ app: BACKUP_APP_ID, schemaVersion: 1, books: 'bad' })),
    ).toThrow('备份文件缺少有效的书籍记录列表');
  });
});

import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  addBook,
  addBookmark,
  deleteBook,
  deleteBookmark,
  getBookFile,
  getBookMeta,
  getProgress,
  listBookmarks,
  listBooks,
  saveProgress,
} from '../../src/storage/book-store.js';
import { closeReaderDb, DB_NAME, normalizeStorageError, StorageQuotaError } from '../../src/storage/db.js';
import {
  applySettingsToDocument,
  DEFAULT_READER_SETTINGS,
  loadSettings,
  saveSettings,
  SETTINGS_STORAGE_KEY,
} from '../../src/storage/settings-store.js';
import type { BookMeta } from '../../src/types/index.js';

function makeMeta(id: string, lastReadAt: number, addedAt = lastReadAt): BookMeta {
  return {
    id,
    title: `测试书籍 ${id}`,
    author: '测试作者',
    format: 'txt',
    fileSize: 128,
    coverDataUrl: 'data:image/svg+xml;charset=utf-8,mock',
    chapterCount: 3,
    totalChars: 3000,
    addedAt,
    lastReadAt,
    progressPercent: 0,
  };
}

describe('IndexedDB book-store', () => {
  beforeEach(async () => {
    await closeReaderDb();
    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.deleteDatabase(DB_NAME);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  });

  afterEach(async () => {
    await closeReaderDb();
  });

  it('stores books, sorts by lastReadAt, syncs progress, and cascades deletion cleanly', async () => {
    const rawA = new TextEncoder().encode('book A content').buffer;
    const rawB = new TextEncoder().encode('book B content').buffer;

    await addBook(makeMeta('book-a', 1000), { bookId: 'book-a', fileName: 'a.txt', data: rawA });
    await addBook(makeMeta('book-b', 2000), { bookId: 'book-b', fileName: 'b.txt', data: rawB });

    const initialList = await listBooks();
    expect(initialList.map((b) => b.id)).toEqual(['book-b', 'book-a']);

    // 更新 book-a 进度后，应自动同步进度与最近阅读时间并排到第一位
    await saveProgress({
      bookId: 'book-a',
      chapterIndex: 1,
      chapterRatio: 0.4,
      percent: 45.2,
      updatedAt: 5000,
    });

    const updatedList = await listBooks();
    expect(updatedList.map((b) => b.id)).toEqual(['book-a', 'book-b']);
    expect(updatedList[0]!.progressPercent).toBe(45.2);
    expect((await getProgress('book-a'))?.chapterRatio).toBe(0.4);

    // 书签增查删
    await addBookmark({
      id: 'bm-1',
      bookId: 'book-a',
      chapterIndex: 1,
      chapterTitle: '第一章',
      chapterRatio: 0.4,
      excerpt: '清晨的薄雾尚未散去。',
      createdAt: 5010,
    });
    await addBookmark({
      id: 'bm-2',
      bookId: 'book-a',
      chapterIndex: 2,
      chapterTitle: '第二章',
      chapterRatio: 0.1,
      excerpt: '风声穿过松林。',
      createdAt: 5020,
    });

    const bookmarks = await listBookmarks('book-a');
    expect(bookmarks.map((b) => b.id)).toEqual(['bm-2', 'bm-1']);

    await deleteBookmark('bm-2');
    expect((await listBookmarks('book-a')).map((b) => b.id)).toEqual(['bm-1']);

    // 级联删除 book-a，不应残留原文件、进度、书签，也不影响 book-b
    await deleteBook('book-a');
    expect(await getBookMeta('book-a')).toBeUndefined();
    expect(await getBookFile('book-a')).toBeUndefined();
    expect(await getProgress('book-a')).toBeUndefined();
    expect(await listBookmarks('book-a')).toEqual([]);
    expect((await listBooks()).map((b) => b.id)).toEqual(['book-b']);
  });

  it('normalizes QuotaExceededError into user-friendly StorageQuotaError', () => {
    const err = normalizeStorageError({ name: 'QuotaExceededError' });
    expect(err).toBeInstanceOf(StorageQuotaError);
    expect(err.message).toContain('存储空间不足');
  });
});

describe('localStorage settings-store', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('returns defaults on empty or corrupted storage and clamps out-of-range values', () => {
    expect(DEFAULT_READER_SETTINGS.mode).toBe('cards');
    expect(DEFAULT_READER_SETTINGS.fontFamily).toBe('serif');
    expect(loadSettings()).toEqual(DEFAULT_READER_SETTINGS);

    window.localStorage.setItem(SETTINGS_STORAGE_KEY, '{not-valid-json');
    expect(loadSettings()).toEqual(DEFAULT_READER_SETTINGS);

    // 老用户已保存的 scroll 模式应被保留而不被新默认 cards 覆盖
    window.localStorage.setItem(
      SETTINGS_STORAGE_KEY,
      JSON.stringify({ mode: 'scroll', fontFamily: 'system' }),
    );
    expect(loadSettings().mode).toBe('scroll');
    expect(loadSettings().fontFamily).toBe('system');

    // 非法 mode 应安全回落到 cards
    window.localStorage.setItem(
      SETTINGS_STORAGE_KEY,
      JSON.stringify({ mode: 'invalid-mode' }),
    );
    expect(loadSettings().mode).toBe('cards');

    window.localStorage.setItem(
      SETTINGS_STORAGE_KEY,
      JSON.stringify({
        theme: 'invalid-theme',
        mode: 'paginated',
        fontSize: 99,
        lineHeight: 0.5,
        contentWidth: 200,
        fontFamily: 'serif',
        comicMode: 'invalid-comic-mode',
        comicDirection: 'rtl',
        comicFit: 'contain',
      }),
    );

    const loaded = loadSettings();
    expect(loaded).toEqual({
      theme: 'light',
      mode: 'paginated',
      fontSize: 28,
      lineHeight: 1.4,
      contentWidth: 560,
      fontFamily: 'serif',
      comicMode: 'strip',
      comicDirection: 'rtl',
      comicFit: 'contain',
    });
  });

  it('persists partial updates and applies CSS variables and data-theme to document', () => {
    const saved = saveSettings({ theme: 'sepia', fontSize: 20, fontFamily: 'serif' });
    expect(saved.theme).toBe('sepia');
    expect(loadSettings().fontSize).toBe(20);

    applySettingsToDocument(saved);
    expect(document.documentElement.dataset.theme).toBe('sepia');
    expect(document.documentElement.style.getPropertyValue('--reader-font-size')).toBe('20px');
    expect(document.documentElement.style.getPropertyValue('--reader-font-family')).toBe(
      'var(--font-serif)',
    );
  });
});

import { beforeEach, describe, expect, it } from 'vitest';
import type { BookMeta } from '../../src/types/index.js';
import {
  BOOKSHELF_SORT_STORAGE_KEY,
  filterAndSortBooks,
  loadBookshelfSort,
  matchesBookshelfFilter,
  matchesBookshelfSearch,
  saveBookshelfSort,
  sortBooks,
} from '../../src/core/bookshelf.js';

function makeBook(overrides: Partial<BookMeta>): BookMeta {
  return {
    id: overrides.id ?? 'book-1',
    title: overrides.title ?? '默认书名',
    author: overrides.author ?? '未知作者',
    format: overrides.format ?? 'epub',
    fileSize: overrides.fileSize ?? 1024,
    coverDataUrl: 'data:image/svg+xml;charset=utf-8,mock',
    chapterCount: overrides.chapterCount ?? 3,
    totalChars: overrides.totalChars ?? 3000,
    addedAt: overrides.addedAt ?? 1000,
    lastReadAt: overrides.lastReadAt ?? 1000,
    progressPercent: overrides.progressPercent ?? 0,
  };
}

describe('bookshelf filtering, searching, and sorting', () => {
  const sampleBooks: BookMeta[] = [
    makeBook({
      id: 'b-txt',
      title: '江南手记',
      author: '沈从文',
      format: 'txt',
      addedAt: 1000,
      lastReadAt: 5000,
      progressPercent: 42.5,
    }),
    makeBook({
      id: 'b-epub',
      title: '山林旧事 第10卷',
      author: '林深',
      format: 'epub',
      addedAt: 3000,
      lastReadAt: 3000,
      progressPercent: 85.0,
    }),
    makeBook({
      id: 'b-epub-2',
      title: '山林旧事 第2卷',
      author: '林深',
      format: 'epub',
      addedAt: 2000,
      lastReadAt: 4000,
      progressPercent: 12.0,
    }),
    makeBook({
      id: 'b-comic',
      title: '风之旅人',
      author: 'Arisu',
      format: 'cbz',
      addedAt: 4000,
      lastReadAt: 2000,
      progressPercent: 100,
    }),
  ];

  beforeEach(() => {
    window.localStorage.clear();
  });

  it('filters by book type accurately', () => {
    expect(sampleBooks.filter((b) => matchesBookshelfFilter(b, 'all'))).toHaveLength(4);
    expect(sampleBooks.filter((b) => matchesBookshelfFilter(b, 'ebook')).map((b) => b.id)).toEqual([
      'b-txt',
      'b-epub',
      'b-epub-2',
    ]);
    expect(sampleBooks.filter((b) => matchesBookshelfFilter(b, 'comic')).map((b) => b.id)).toEqual([
      'b-comic',
    ]);
  });

  it('searches across title, author, and format with case-insensitive multi-token matching', () => {
    expect(sampleBooks.filter((b) => matchesBookshelfSearch(b, ''))).toHaveLength(4);
    expect(sampleBooks.filter((b) => matchesBookshelfSearch(b, '   '))).toHaveLength(4);
    expect(sampleBooks.filter((b) => matchesBookshelfSearch(b, '林深')).map((b) => b.id)).toEqual([
      'b-epub',
      'b-epub-2',
    ]);
    expect(sampleBooks.filter((b) => matchesBookshelfSearch(b, 'arisu')).map((b) => b.id)).toEqual([
      'b-comic',
    ]);
    expect(
      sampleBooks.filter((b) => matchesBookshelfSearch(b, '山林 2卷')).map((b) => b.id),
    ).toEqual(['b-epub-2']);
    expect(sampleBooks.filter((b) => matchesBookshelfSearch(b, 'cbz')).map((b) => b.id)).toEqual([
      'b-comic',
    ]);
    expect(sampleBooks.filter((b) => matchesBookshelfSearch(b, '不存在的关键词'))).toEqual([]);
  });

  it('sorts by lastRead, addedAt, title (natural numeric), and progress without mutating source', () => {
    const originalOrder = sampleBooks.map((b) => b.id);

    expect(sortBooks(sampleBooks, 'lastRead').map((b) => b.id)).toEqual([
      'b-txt',
      'b-epub-2',
      'b-epub',
      'b-comic',
    ]);
    expect(sortBooks(sampleBooks, 'addedAt').map((b) => b.id)).toEqual([
      'b-comic',
      'b-epub',
      'b-epub-2',
      'b-txt',
    ]);
    expect(sortBooks(sampleBooks, 'progress').map((b) => b.id)).toEqual([
      'b-comic',
      'b-epub',
      'b-txt',
      'b-epub-2',
    ]);

    const byTitle = sortBooks(sampleBooks, 'title').map((b) => b.id);
    // 第2卷 应排在 第10卷 之前（自然数字排序）
    expect(byTitle.indexOf('b-epub-2')).toBeLessThan(byTitle.indexOf('b-epub'));
    // 原数组不被修改
    expect(sampleBooks.map((b) => b.id)).toEqual(originalOrder);
  });

  it('combines filter, search, and sort cleanly', () => {
    const result = filterAndSortBooks(sampleBooks, {
      filter: 'ebook',
      query: '林深',
      sortBy: 'progress',
    });
    expect(result.map((b) => b.id)).toEqual(['b-epub', 'b-epub-2']);
  });

  it('persists and sanitizes bookshelf sort preference in localStorage', () => {
    expect(loadBookshelfSort()).toBe('lastRead');

    saveBookshelfSort('title');
    expect(loadBookshelfSort()).toBe('title');

    window.localStorage.setItem(BOOKSHELF_SORT_STORAGE_KEY, 'invalid-sort');
    expect(loadBookshelfSort()).toBe('lastRead');
  });
});

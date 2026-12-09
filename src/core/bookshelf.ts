import type { BookMeta, BookshelfFilter, BookshelfSortBy } from '../types/index.js';

export const BOOKSHELF_SORT_STORAGE_KEY = 'local-ebook-reader:bookshelf-sort:v1';

const VALID_SORT_VALUES = new Set<BookshelfSortBy>(['lastRead', 'addedAt', 'title', 'progress']);

export interface BookshelfQueryOptions {
  filter: BookshelfFilter;
  sortBy: BookshelfSortBy;
  query: string;
}

export function matchesBookshelfFilter(book: BookMeta, filter: BookshelfFilter): boolean {
  if (filter === 'comic') return book.format === 'cbz';
  if (filter === 'ebook') return book.format !== 'cbz';
  return true;
}

export function matchesBookshelfSearch(book: BookMeta, rawQuery: string): boolean {
  const normalized = rawQuery.trim().toLowerCase();
  if (!normalized) return true;

  const tokens = normalized.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return true;

  const haystack = `${book.title} ${book.author} ${book.format}`.toLowerCase();
  return tokens.every((token) => haystack.includes(token));
}

export function sortBooks(books: BookMeta[], sortBy: BookshelfSortBy): BookMeta[] {
  const copy = books.slice();

  copy.sort((a, b) => {
    switch (sortBy) {
      case 'addedAt': {
        if (b.addedAt !== a.addedAt) return b.addedAt - a.addedAt;
        return b.lastReadAt - a.lastReadAt;
      }
      case 'title': {
        const cmp = a.title.localeCompare(b.title, 'zh-Hans-CN', {
          numeric: true,
          sensitivity: 'base',
        });
        if (cmp !== 0) return cmp;
        return b.lastReadAt - a.lastReadAt;
      }
      case 'progress': {
        if (b.progressPercent !== a.progressPercent) return b.progressPercent - a.progressPercent;
        if (b.lastReadAt !== a.lastReadAt) return b.lastReadAt - a.lastReadAt;
        return b.addedAt - a.addedAt;
      }
      case 'lastRead':
      default: {
        if (b.lastReadAt !== a.lastReadAt) return b.lastReadAt - a.lastReadAt;
        return b.addedAt - a.addedAt;
      }
    }
  });

  return copy;
}

export function filterAndSortBooks(
  books: BookMeta[],
  options: BookshelfQueryOptions,
): BookMeta[] {
  const filtered = books.filter(
    (book) =>
      matchesBookshelfFilter(book, options.filter) &&
      matchesBookshelfSearch(book, options.query),
  );
  return sortBooks(filtered, options.sortBy);
}

function getStorage(): Storage | null {
  if (
    typeof window !== 'undefined' &&
    window.localStorage &&
    typeof window.localStorage.getItem === 'function'
  ) {
    return window.localStorage;
  }
  if (typeof localStorage !== 'undefined' && typeof localStorage.getItem === 'function') {
    return localStorage;
  }
  return null;
}

export function loadBookshelfSort(): BookshelfSortBy {
  try {
    const raw = getStorage()?.getItem(BOOKSHELF_SORT_STORAGE_KEY);
    if (raw && VALID_SORT_VALUES.has(raw as BookshelfSortBy)) {
      return raw as BookshelfSortBy;
    }
  } catch {
    // 忽略受限存储异常
  }
  return 'lastRead';
}

export function saveBookshelfSort(sortBy: BookshelfSortBy): BookshelfSortBy {
  const safeSort: BookshelfSortBy = VALID_SORT_VALUES.has(sortBy) ? sortBy : 'lastRead';
  try {
    getStorage()?.setItem(BOOKSHELF_SORT_STORAGE_KEY, safeSort);
  } catch {
    // 忽略受限存储异常
  }
  return safeSort;
}

import type { BookFileRecord, BookMeta, Bookmark, ReadingProgress } from '../types/index.js';
import {
  openReaderDb,
  requestToPromise,
  STORE_BOOK_FILES,
  STORE_BOOKMARKS,
  STORE_BOOKS,
  STORE_PROGRESS,
  transactionComplete,
} from './db.js';

export async function addBook(meta: BookMeta, fileRecord: BookFileRecord): Promise<void> {
  const db = await openReaderDb();
  const tx = db.transaction([STORE_BOOKS, STORE_BOOK_FILES], 'readwrite');
  tx.objectStore(STORE_BOOKS).put(meta);
  tx.objectStore(STORE_BOOK_FILES).put(fileRecord);
  await transactionComplete(tx);
}

/** 替换书籍文件与元数据，同时保留原有的阅读进度与全部书签 */
export async function replaceBookContent(
  meta: BookMeta,
  fileRecord: BookFileRecord,
): Promise<void> {
  const db = await openReaderDb();
  const tx = db.transaction([STORE_BOOKS, STORE_BOOK_FILES], 'readwrite');
  tx.objectStore(STORE_BOOKS).put(meta);
  tx.objectStore(STORE_BOOK_FILES).put(fileRecord);
  await transactionComplete(tx);
}

export async function listBooks(): Promise<BookMeta[]> {
  const db = await openReaderDb();
  const tx = db.transaction(STORE_BOOKS, 'readonly');
  const books = await requestToPromise(tx.objectStore(STORE_BOOKS).getAll() as IDBRequest<BookMeta[]>);
  return books.sort((a, b) => {
    if (b.lastReadAt !== a.lastReadAt) return b.lastReadAt - a.lastReadAt;
    return b.addedAt - a.addedAt;
  });
}

export async function getBookMeta(bookId: string): Promise<BookMeta | undefined> {
  const db = await openReaderDb();
  const tx = db.transaction(STORE_BOOKS, 'readonly');
  return requestToPromise(
    tx.objectStore(STORE_BOOKS).get(bookId) as IDBRequest<BookMeta | undefined>,
  );
}

export async function getBookFile(bookId: string): Promise<BookFileRecord | undefined> {
  const db = await openReaderDb();
  const tx = db.transaction(STORE_BOOK_FILES, 'readonly');
  return requestToPromise(
    tx.objectStore(STORE_BOOK_FILES).get(bookId) as IDBRequest<BookFileRecord | undefined>,
  );
}

export async function touchBookLastRead(bookId: string, timestamp = Date.now()): Promise<void> {
  const db = await openReaderDb();
  const tx = db.transaction(STORE_BOOKS, 'readwrite');
  const store = tx.objectStore(STORE_BOOKS);
  const existing = await requestToPromise(store.get(bookId) as IDBRequest<BookMeta | undefined>);
  if (existing) {
    store.put({ ...existing, lastReadAt: timestamp });
  }
  await transactionComplete(tx);
}

export async function getProgress(bookId: string): Promise<ReadingProgress | undefined> {
  const db = await openReaderDb();
  const tx = db.transaction(STORE_PROGRESS, 'readonly');
  return requestToPromise(
    tx.objectStore(STORE_PROGRESS).get(bookId) as IDBRequest<ReadingProgress | undefined>,
  );
}

export async function saveProgress(progress: ReadingProgress): Promise<void> {
  const db = await openReaderDb();
  const tx = db.transaction([STORE_PROGRESS, STORE_BOOKS], 'readwrite');
  tx.objectStore(STORE_PROGRESS).put(progress);

  const booksStore = tx.objectStore(STORE_BOOKS);
  const meta = await requestToPromise(
    booksStore.get(progress.bookId) as IDBRequest<BookMeta | undefined>,
  );
  if (meta) {
    booksStore.put({
      ...meta,
      progressPercent: progress.percent,
      lastReadAt: progress.updatedAt,
    });
  }
  await transactionComplete(tx);
}

export async function listBookmarks(bookId: string): Promise<Bookmark[]> {
  const db = await openReaderDb();
  const tx = db.transaction(STORE_BOOKMARKS, 'readonly');
  const index = tx.objectStore(STORE_BOOKMARKS).index('by_bookId');
  const items = await requestToPromise(index.getAll(bookId) as IDBRequest<Bookmark[]>);
  return items.sort((a, b) => b.createdAt - a.createdAt);
}

export async function addBookmark(bookmark: Bookmark): Promise<void> {
  const db = await openReaderDb();
  const tx = db.transaction(STORE_BOOKMARKS, 'readwrite');
  tx.objectStore(STORE_BOOKMARKS).put(bookmark);
  await transactionComplete(tx);
}

export async function deleteBookmark(bookmarkId: string): Promise<void> {
  const db = await openReaderDb();
  const tx = db.transaction(STORE_BOOKMARKS, 'readwrite');
  tx.objectStore(STORE_BOOKMARKS).delete(bookmarkId);
  await transactionComplete(tx);
}

export async function listAllProgress(): Promise<ReadingProgress[]> {
  const db = await openReaderDb();
  const tx = db.transaction(STORE_PROGRESS, 'readonly');
  return requestToPromise(
    tx.objectStore(STORE_PROGRESS).getAll() as IDBRequest<ReadingProgress[]>,
  );
}

export async function listAllBookmarks(): Promise<Bookmark[]> {
  const db = await openReaderDb();
  const tx = db.transaction(STORE_BOOKMARKS, 'readonly');
  return requestToPromise(
    tx.objectStore(STORE_BOOKMARKS).getAll() as IDBRequest<Bookmark[]>,
  );
}

/** 级联删除：在单个事务内清理书籍元数据、原文件、进度与全部书签 */
export async function deleteBook(bookId: string): Promise<void> {
  const db = await openReaderDb();
  const tx = db.transaction(
    [STORE_BOOKS, STORE_BOOK_FILES, STORE_PROGRESS, STORE_BOOKMARKS],
    'readwrite',
  );
  tx.objectStore(STORE_BOOKS).delete(bookId);
  tx.objectStore(STORE_BOOK_FILES).delete(bookId);
  tx.objectStore(STORE_PROGRESS).delete(bookId);

  const bookmarkStore = tx.objectStore(STORE_BOOKMARKS);
  const bookmarkKeys = await requestToPromise(
    bookmarkStore.index('by_bookId').getAllKeys(bookId),
  );
  for (const key of bookmarkKeys) {
    bookmarkStore.delete(key);
  }

  await transactionComplete(tx);
}

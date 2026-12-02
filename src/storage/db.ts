export const DB_NAME = 'local-ebook-reader-db';
export const DB_VERSION = 1;

export const STORE_BOOKS = 'books';
export const STORE_BOOK_FILES = 'bookFiles';
export const STORE_PROGRESS = 'progress';
export const STORE_BOOKMARKS = 'bookmarks';

export class StorageQuotaError extends Error {
  constructor(message = '浏览器本地存储空间不足，请移除部分旧书籍或清理浏览器缓存后重试') {
    super(message);
    this.name = 'StorageQuotaError';
  }
}

let dbPromise: Promise<IDBDatabase> | null = null;

export function normalizeStorageError(err: unknown): Error {
  if (err instanceof StorageQuotaError) return err;
  const domErr = err as { name?: string; message?: string } | null;
  if (
    domErr?.name === 'QuotaExceededError' ||
    domErr?.name === 'NS_ERROR_DOM_QUOTA_REACHED'
  ) {
    return new StorageQuotaError();
  }
  return err instanceof Error ? err : new Error(String(err));
}

export function openReaderDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('当前浏览器环境不支持 IndexedDB 本地存储'));
      return;
    }

    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;

      if (!db.objectStoreNames.contains(STORE_BOOKS)) {
        const bookStore = db.createObjectStore(STORE_BOOKS, { keyPath: 'id' });
        bookStore.createIndex('by_lastReadAt', 'lastReadAt', { unique: false });
      }

      if (!db.objectStoreNames.contains(STORE_BOOK_FILES)) {
        db.createObjectStore(STORE_BOOK_FILES, { keyPath: 'bookId' });
      }

      if (!db.objectStoreNames.contains(STORE_PROGRESS)) {
        db.createObjectStore(STORE_PROGRESS, { keyPath: 'bookId' });
      }

      if (!db.objectStoreNames.contains(STORE_BOOKMARKS)) {
        const bookmarkStore = db.createObjectStore(STORE_BOOKMARKS, { keyPath: 'id' });
        bookmarkStore.createIndex('by_bookId', 'bookId', { unique: false });
      }
    };

    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };

    request.onerror = () => {
      dbPromise = null;
      reject(normalizeStorageError(request.error));
    };
  });

  return dbPromise;
}

export async function closeReaderDb(): Promise<void> {
  if (!dbPromise) return;
  try {
    const db = await dbPromise;
    db.close();
  } finally {
    dbPromise = null;
  }
}

export function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(normalizeStorageError(request.error));
  });
}

export function transactionComplete(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(normalizeStorageError(tx.error ?? new Error('事务已中止')));
    tx.onerror = () => reject(normalizeStorageError(tx.error));
  });
}

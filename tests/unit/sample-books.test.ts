import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { splitChapterHtmlToCards } from '../../src/core/card-splitter.js';
import { parseComic } from '../../src/core/comic-parser.js';
import { parseEpub } from '../../src/core/epub-parser.js';
import {
  buildSampleBooksFiles,
  ensureInitialSampleBooksSeeded,
  loadSampleBooksNow,
  SAMPLES_SEEDED_STORAGE_KEY,
} from '../../src/core/sample-books.js';
import { deleteBook, listBooks } from '../../src/storage/book-store.js';
import { closeReaderDb, DB_NAME } from '../../src/storage/db.js';

async function resetIndexedDb(): Promise<void> {
  await closeReaderDb();
  await new Promise<void>((resolve, reject) => {
    const req = indexedDB.deleteDatabase(DB_NAME);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
    req.onblocked = () => resolve();
  });
}

async function readFileBuffer(file: File): Promise<ArrayBuffer> {
  if (typeof file.arrayBuffer === 'function') {
    return file.arrayBuffer();
  }
  return new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error ?? new Error('read failed'));
    reader.readAsArrayBuffer(file);
  });
}

describe('built-in original sample books', () => {
  beforeEach(async () => {
    window.localStorage.clear();
    await resetIndexedDb();
  });

  afterEach(async () => {
    await closeReaderDb();
  });

  it('builds valid original EPUB and CBZ sample files parseable by real parsers', async () => {
    const files = await buildSampleBooksFiles();
    expect(files).toHaveLength(2);

    const epubFile = files.find((f) => f.name.endsWith('.epub'))!;
    const cbzFile = files.find((f) => f.name.endsWith('.cbz'))!;
    expect(epubFile).toBeTruthy();
    expect(cbzFile).toBeTruthy();

    // 在 jsdom 下仅对 EPUB 解析段提供 URL.createObjectURL stub，避免触发 comic-parser 的 Image 异步加载
    const originalCreate = URL.createObjectURL;
    const originalRevoke = URL.revokeObjectURL;
    let urlSeq = 0;
    URL.createObjectURL = vi.fn(() => `blob:sample-test-${++urlSeq}`);
    URL.revokeObjectURL = vi.fn();
    try {
      const parsedEpub = await parseEpub(await readFileBuffer(epubFile), epubFile.name);
      try {
        expect(parsedEpub.title).toBe('窗边三刻');
        expect(parsedEpub.chapters.length).toBeGreaterThanOrEqual(3);
        expect(parsedEpub.coverDataUrl).toBeTruthy();

        let totalCards = 0;
        let imageCards = 0;
        for (const ch of parsedEpub.chapters) {
          const html = await ch.getHtml();
          const cards = splitChapterHtmlToCards(html);
          totalCards += cards.length;
          imageCards += cards.filter((c) => c.kind === 'image').length;
        }
        expect(totalCards).toBeGreaterThanOrEqual(10);
        expect(imageCards).toBeGreaterThanOrEqual(2);
      } finally {
        parsedEpub.cleanup();
      }
    } finally {
      URL.createObjectURL = originalCreate;
      URL.revokeObjectURL = originalRevoke;
    }

    const parsedComic = await parseComic(await readFileBuffer(cbzFile), cbzFile.name, {
      extractCover: true,
    });
    try {
      expect(parsedComic.title).toBe('山风散步');
      expect(parsedComic.chapters).toHaveLength(2);
      expect(parsedComic.totalPages).toBe(6);
      expect(parsedComic.coverDataUrl).toBeTruthy();
      const firstPageUrl = await parsedComic.chapters[0]!.pages[0]!.loadUrl();
      expect(firstPageUrl).toMatch(/^(?:blob:|data:image\/)/);
    } finally {
      parsedComic.cleanup();
    }
  });

  it('seeds sample books only once on first empty visit and does not re-seed after user deletes all books', async () => {
    const firstRun = await ensureInitialSampleBooksSeeded();
    expect(firstRun).toBe(true);
    expect(window.localStorage.getItem(SAMPLES_SEEDED_STORAGE_KEY)).toBe('1');

    const seeded = await listBooks();
    expect(seeded).toHaveLength(2);

    // 用户手动删光全部书籍后，再次进入不应强制回塞样本
    for (const book of seeded) {
      await deleteBook(book.id);
    }
    expect(await listBooks()).toHaveLength(0);

    const secondRun = await ensureInitialSampleBooksSeeded();
    expect(secondRun).toBe(false);
    expect(await listBooks()).toHaveLength(0);
  });

  it('supports manual reload of sample books and deduplicates repeated clicks', async () => {
    const addedFirst = await loadSampleBooksNow();
    expect(addedFirst).toBe(2);
    expect(await listBooks()).toHaveLength(2);

    const addedSecond = await loadSampleBooksNow();
    expect(addedSecond).toBe(0);
    expect(await listBooks()).toHaveLength(2);
  });
});

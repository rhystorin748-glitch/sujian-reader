import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { importBookFiles } from '../../src/core/importer.js';
import { listBooks } from '../../src/storage/book-store.js';
import { closeReaderDb, DB_NAME } from '../../src/storage/db.js';
import { parseHashRoute } from '../../src/ui/router.js';
import { buildEpub2Sample } from '../fixtures/book-builders.js';

describe('importBookFiles', () => {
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

  it('imports valid EPUB & TXT files while isolating failed files in the same batch', async () => {
    const epubBuffer = await buildEpub2Sample();
    const epubFile = new File([epubBuffer], 'mountain.epub', { type: 'application/epub+zip' });
    const badFile = new File(['hello'], 'notes.pdf', { type: 'application/pdf' });
    const txtFile = new File(['第一章 序幕\n夜色温柔。'], '夜话.txt', { type: 'text/plain' });

    const result = await importBookFiles([epubFile, badFile, txtFile]);
    expect(result.imported).toHaveLength(2);
    expect(result.failed).toHaveLength(1);
    expect(result.failed[0]!.fileName).toBe('notes.pdf');
    expect(result.failed[0]!.reason).toContain('.epub 或 .txt');

    const stored = await listBooks();
    expect(stored).toHaveLength(2);
    expect(stored.map((b) => b.title).sort()).toEqual(['夜话', '山林旧事']);
  });
});

describe('parseHashRoute', () => {
  it('parses bookshelf and reader routes cleanly', () => {
    expect(parseHashRoute('')).toEqual({ view: 'bookshelf' });
    expect(parseHashRoute('#/')).toEqual({ view: 'bookshelf' });
    expect(parseHashRoute('#/unknown')).toEqual({ view: 'bookshelf' });
    expect(parseHashRoute('#/read/book-123')).toEqual({ view: 'reader', bookId: 'book-123' });
  });
});

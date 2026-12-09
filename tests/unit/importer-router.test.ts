import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  computeFileFingerprint,
  findDuplicateBook,
  importBookFiles,
} from '../../src/core/importer.js';
import {
  addBookmark,
  getBookFile,
  getProgress,
  listBookmarks,
  listBooks,
  saveProgress,
} from '../../src/storage/book-store.js';
import { closeReaderDb, DB_NAME } from '../../src/storage/db.js';
import { parseHashRoute } from '../../src/ui/router.js';
import {
  buildEpub2Sample,
  buildFlatComicSample,
  buildMultiChapterComicSample,
} from '../fixtures/book-builders.js';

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

  it('imports valid EPUB, TXT, CBZ & ZIP files while isolating failed files in the same batch', async () => {
    const epubBuffer = await buildEpub2Sample();
    const cbzBuffer = await buildMultiChapterComicSample();
    const zipComicBuffer = await buildFlatComicSample();
    const epubFile = new File([epubBuffer], 'mountain.epub', { type: 'application/epub+zip' });
    const badFile = new File(['hello'], 'notes.pdf', { type: 'application/pdf' });
    const txtFile = new File(['第一章 序幕\n夜色温柔。'], '夜话.txt', { type: 'text/plain' });
    const cbzFile = new File([cbzBuffer], 'wind.cbz', { type: 'application/vnd.comicbook+zip' });
    const zipFile = new File([zipComicBuffer], '短篇漫画.zip', { type: 'application/zip' });

    const result = await importBookFiles([epubFile, badFile, txtFile, cbzFile, zipFile]);
    expect(result.imported).toHaveLength(4);
    expect(result.failed).toHaveLength(1);
    expect(result.failed[0]!.fileName).toBe('notes.pdf');
    expect(result.failed[0]!.reason).toContain('.cbz 或 .zip');

    const stored = await listBooks();
    expect(stored).toHaveLength(4);
    expect(stored.map((b) => b.title).sort()).toEqual([
      '夜话',
      '山林旧事',
      '短篇漫画',
      '风之旅人 · 初遇荒漠',
    ]);
    const comics = stored.filter((b) => b.format === 'cbz');
    expect(comics).toHaveLength(2);
    expect(result.skipped).toHaveLength(0);
    expect(result.replaced).toHaveLength(0);
  });

  it('detects duplicate imports by content fingerprint even when renamed, and supports skip/replace/keep', async () => {
    const epubBuffer = await buildEpub2Sample();
    const firstFile = new File([epubBuffer], 'mountain.epub', { type: 'application/epub+zip' });
    const firstResult = await importBookFiles([firstFile]);
    expect(firstResult.imported).toHaveLength(1);
    const originalBook = firstResult.imported[0]!;
    expect(originalBook.fileFingerprint).toBeTruthy();

    // 写入阅读进度和书签，验证后续跳过和替换都会保留它们
    await saveProgress({
      bookId: originalBook.id,
      chapterIndex: 1,
      chapterRatio: 0.6,
      percent: 65.5,
      updatedAt: 9999,
    });
    await addBookmark({
      id: 'bm-keep-1',
      bookId: originalBook.id,
      chapterIndex: 1,
      chapterTitle: '第二章 远山钟声',
      chapterRatio: 0.6,
      excerpt: '古寺传来沉静的钟声。',
      createdAt: 10000,
    });

    // 1. 重命名后的相同文件，默认策略为 skip
    const renamedSameFile = new File([epubBuffer], '山林旧事-副本.epub', {
      type: 'application/epub+zip',
    });
    const skippedResult = await importBookFiles([renamedSameFile]);
    expect(skippedResult.imported).toHaveLength(0);
    expect(skippedResult.skipped).toHaveLength(1);
    expect(skippedResult.skipped[0]!.existingBook.id).toBe(originalBook.id);
    expect(await listBooks()).toHaveLength(1);

    // 2. 选择 replace：替换文件但保留原 bookId、进度与书签
    const replacedResult = await importBookFiles([renamedSameFile], {
      onDuplicate: () => 'replace',
    });
    expect(replacedResult.imported).toHaveLength(0);
    expect(replacedResult.replaced).toHaveLength(1);
    expect(replacedResult.replaced[0]!.id).toBe(originalBook.id);
    expect(replacedResult.replaced[0]!.progressPercent).toBe(65.5);
    expect(await listBooks()).toHaveLength(1);
    expect((await getBookFile(originalBook.id))?.fileName).toBe('山林旧事-副本.epub');
    expect((await getProgress(originalBook.id))?.percent).toBe(65.5);
    expect(await listBookmarks(originalBook.id)).toHaveLength(1);

    // 3. 选择 keep：作为新书保留两份
    const keptResult = await importBookFiles([renamedSameFile], {
      onDuplicate: () => 'keep',
    });
    expect(keptResult.imported).toHaveLength(1);
    expect(keptResult.imported[0]!.id).not.toBe(originalBook.id);
    expect(await listBooks()).toHaveLength(2);
  });

  it('deduplicates identical files submitted within the same batch', async () => {
    const txtA = new File(['第一章 序幕\n同一份正文内容。'], '故事A.txt', { type: 'text/plain' });
    const txtB = new File(['第一章 序幕\n同一份正文内容。'], '故事B.txt', { type: 'text/plain' });

    const seenRemaining: number[] = [];
    const result = await importBookFiles([txtA, txtB], {
      onDuplicate: (notice) => {
        seenRemaining.push(notice.remainingFiles);
        return 'skip';
      },
    });

    expect(result.imported).toHaveLength(1);
    expect(result.skipped).toHaveLength(1);
    expect(seenRemaining).toEqual([0]);
    expect(await listBooks()).toHaveLength(1);
  });

  it('computes sensitive file fingerprints and avoids false positives on generic TXT books', () => {
    const buf1 = new Uint8Array(260_000).fill(1);
    const buf2 = new Uint8Array(260_000).fill(1);
    buf2[130_000] = 2; // 中部变化应改变指纹

    const fp1 = computeFileFingerprint('txt', buf1.buffer);
    const fp2 = computeFileFingerprint('txt', buf2.buffer);
    expect(fp1).not.toBe(fp2);
    expect(computeFileFingerprint('txt', buf1.buffer)).toBe(fp1);
    expect(computeFileFingerprint('epub', buf1.buffer)).not.toBe(fp1);

    // 两本不同大小、未知作者、碰巧同名的单章 TXT 不应被误判重复
    const existing = [
      {
        id: 'old-1',
        title: '新建文本文档',
        author: '未知作者',
        format: 'txt' as const,
        fileSize: 500,
        coverDataUrl: '',
        chapterCount: 1,
        totalChars: 200,
        addedAt: 1000,
        lastReadAt: 1000,
        progressPercent: 0,
        fileFingerprint: 'txt:500:aaaa',
      },
    ];
    expect(
      findDuplicateBook(existing, {
        title: '新建文本文档',
        author: '未知作者',
        format: 'txt',
        fileSize: 800,
        chapterCount: 1,
        totalChars: 205,
        fileFingerprint: 'txt:800:bbbb',
      }),
    ).toBeUndefined();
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

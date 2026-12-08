import { describe, it, expect } from 'vitest';
import { ComicParseError, compareNaturalPath, parseComic } from '../../src/core/comic-parser.js';
import {
  buildFlatComicSample,
  buildMultiChapterComicSample,
  buildZip,
} from '../fixtures/book-builders.js';

describe('comic-parser', () => {
  it('sorts flat comic images naturally and filters __MACOSX / hidden / non-image files', async () => {
    const buffer = await buildFlatComicSample();
    const comic = await parseComic(buffer, '单卷测试.zip', { extractCover: true });

    try {
      expect(comic.title).toBe('单卷测试');
      expect(comic.author).toBe('漫画');
      expect(comic.chapters).toHaveLength(1);
      expect(comic.totalPages).toBe(3);
      expect(comic.chapters[0]!.pages.map((p) => p.name)).toEqual([
        'page1.png',
        'page2.png',
        'page10.png',
      ]);
      expect(comic.coverDataUrl).toMatch(/^data:image\/png;base64,/);

      const firstUrl = await comic.chapters[0]!.pages[0]!.loadUrl();
      expect(firstUrl).toBeTruthy();
      // 同一页再次加载命中缓存
      const secondCall = await comic.chapters[0]!.pages[0]!.loadUrl();
      expect(secondCall).toBe(firstUrl);
      comic.chapters[0]!.pages[0]!.releaseUrl();
    } finally {
      comic.cleanup();
    }
  });

  it('strips common root folder, groups subfolders as chapters naturally, and reads ComicInfo.xml', async () => {
    const buffer = await buildMultiChapterComicSample();
    const comic = await parseComic(buffer, 'wind-journey.cbz');

    try {
      expect(comic.title).toBe('风之旅人 · 初遇荒漠');
      expect(comic.author).toBe('星海画室');
      expect(comic.totalPages).toBe(7);
      expect(comic.chapters.map((c) => c.title)).toEqual(['第1话', '第2话', '第10话']);
      expect(comic.toc.map((t) => t.title)).toEqual(['第1话', '第2话', '第10话']);
      expect(comic.chapters[1]!.pages.map((p) => p.name)).toEqual(['01.png', '02.png', '03.png']);
      expect(comic.coverDataUrl).toBeUndefined();
    } finally {
      comic.cleanup();
    }
  });

  it('rejects zip archives without readable image files or corrupted buffers', async () => {
    const textOnlyZip = await buildZip([{ name: 'note.txt', content: 'hello', compress: true }]);
    await expect(parseComic(textOnlyZip, 'empty.cbz')).rejects.toThrow(ComicParseError);
    await expect(parseComic(textOnlyZip, 'empty.cbz')).rejects.toThrow('未找到可阅读的图片文件');

    const badBuf = new TextEncoder().encode('not-a-zip').buffer;
    await expect(parseComic(badBuf, 'broken.cbz')).rejects.toThrow(ComicParseError);
  });

  it('compares natural paths segment by segment', () => {
    const items = ['ch10/1.jpg', 'ch2/10.jpg', 'ch2/2.jpg', 'ch1/1.jpg'];
    items.sort(compareNaturalPath);
    expect(items).toEqual(['ch1/1.jpg', 'ch2/2.jpg', 'ch2/10.jpg', 'ch10/1.jpg']);
  });
});

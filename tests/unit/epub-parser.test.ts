import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { EpubParseError, normalizePath, parseEpub, resolveRelativePath } from '../../src/core/epub-parser.js';
import {
  buildComplexRealWorldEpubSample,
  buildDrmEpubSample,
  buildEpub2Sample,
  buildEpub3Sample,
} from '../fixtures/book-builders.js';

describe('EPUB path utilities', () => {
  it('normalizes relative and URL-encoded paths accurately', () => {
    expect(resolveRelativePath('OEBPS/text/ch1.xhtml', '../images/scene.png')).toBe(
      'OEBPS/images/scene.png',
    );
    expect(normalizePath('EPUB/%E7%AC%AC%E4%B8%80%E7%AB%A0.xhtml')).toBe('EPUB/第一章.xhtml');
  });
});

describe('parseEpub', () => {
  const revoked: string[] = [];
  let urlSeq = 0;
  let originalCreate: typeof URL.createObjectURL;
  let originalRevoke: typeof URL.revokeObjectURL;

  beforeEach(() => {
    revoked.length = 0;
    urlSeq = 0;
    originalCreate = URL.createObjectURL;
    originalRevoke = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn(() => `blob:test-${++urlSeq}`);
    URL.revokeObjectURL = vi.fn((url: string) => {
      revoked.push(url);
    });
  });

  afterEach(() => {
    URL.createObjectURL = originalCreate;
    URL.revokeObjectURL = originalRevoke;
  });

  it('parses EPUB 2 metadata, cover, NCX TOC, relative images, and sanitizes XSS', async () => {
    const buffer = await buildEpub2Sample();
    const book = await parseEpub(buffer, 'mountain.epub');

    expect(book.title).toBe('山林旧事');
    expect(book.author).toBe('林深');
    expect(book.coverDataUrl).toMatch(/^data:image\/png;base64,/);
    expect(book.chapters).toHaveLength(2);
    expect(book.toc).toEqual([
      { title: '第一章 清晨雾起', chapterIndex: 0, level: 0 },
      { title: '第二章 远山钟声', chapterIndex: 1, level: 0 },
    ]);

    const ch1Html = await book.chapters[0]!.getHtml();
    expect(ch1Html).not.toContain('<script');
    expect(ch1Html).not.toContain('<iframe');
    expect(ch1Html).not.toContain('onclick');
    expect(ch1Html).not.toContain('onerror');
    expect(ch1Html).not.toContain('javascript:');
    // 主题干扰内联色值被剔除，但合法居中样式保留
    expect(ch1Html).not.toContain('color: red');
    expect(ch1Html).toContain('text-align: center');
    // 相对插图转换为 Blob URL
    expect(ch1Html).toContain('src="blob:test-1"');
    // 内部章节链接保留为 data-epub-href
    expect(ch1Html).toContain('data-epub-href="1#bell"');

    book.cleanup();
    expect(revoked).toEqual(['blob:test-1']);
  });

  it('parses EPUB 3 nav.xhtml nested TOC, multi-author metadata, and Chinese file paths', async () => {
    const buffer = await buildEpub3Sample();
    const book = await parseEpub(buffer, 'star.epub');

    expect(book.title).toBe('星河手记');
    expect(book.author).toBe('周远、陈明');
    expect(book.coverDataUrl).toMatch(/^data:image\/png;base64,/);
    expect(book.chapters).toHaveLength(2);
    expect(book.toc).toEqual([
      { title: '第一卷 启程', chapterIndex: 0, level: 0 },
      { title: '第一节 星图', chapterIndex: 0, anchor: 'sec-1', level: 1 },
      { title: '第二卷 归途', chapterIndex: 1, level: 0 },
    ]);

    const ch1Html = await book.chapters[0]!.getHtml();
    expect(ch1Html).toContain('古老的航线');
    book.cleanup();
  });

  it('rejects DRM protected EPUB files with clear Chinese message', async () => {
    const buffer = await buildDrmEpubSample();
    await expect(parseEpub(buffer, 'locked.epub')).rejects.toThrow(EpubParseError);
    await expect(parseEpub(buffer, 'locked.epub')).rejects.toMatchObject({
      code: 'DRM_PROTECTED',
      message: '暂不支持受 DRM 加密保护的电子书',
    });
  });

  it('handles real-world EPUB quirks: ./ zip paths, trailing bytes, guide SVG cover, nested nav, and self-closing XHTML tags', async () => {
    const buffer = await buildComplexRealWorldEpubSample();
    const book = await parseEpub(buffer, 'complex.epub');

    expect(book.title).toBe('复杂排版实测卷');
    expect(book.coverDataUrl).toMatch(/^data:image\/png;base64,/);
    expect(book.toc).toEqual([
      { title: '第一章 自闭合与插图', chapterIndex: 1, level: 0 },
      { title: '自闭合锚点之后', chapterIndex: 1, anchor: 'after-self-close', level: 1 },
      { title: '注释附录', chapterIndex: 2, level: 0 },
    ]);

    // SVG 封面页保留 width / height，且 xlink:href 转为 Blob URL
    const coverHtml = await book.chapters[0]!.getHtml();
    expect(coverHtml).toContain('width="600"');
    expect(coverHtml).toContain('height="800"');
    expect(coverHtml).toContain('href="blob:test-1"');

    // 自闭合 <a id="after-self-close" /> 不会吞噬后续段落成为链接子节点
    const ch1Html = await book.chapters[1]!.getHtml();
    const dom = new DOMParser().parseFromString(`<div>${ch1Html}</div>`, 'text/html');
    const normalPara = dom.querySelector('p.normal-para');
    expect(normalPara).not.toBeNull();
    expect(normalPara?.closest('a')).toBeNull();
    expect(dom.querySelector('a[data-epub-href="2#fn1"]')).not.toBeNull();
    // img 上硬编码的超大像素 width/height 被移除以免破坏响应式版心
    const imgEl = dom.querySelector('img');
    expect(imgEl?.getAttribute('width')).toBeNull();
    expect(imgEl?.getAttribute('height')).toBeNull();

    book.cleanup();
  });
});

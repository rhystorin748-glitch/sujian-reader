import { describe, it, expect } from 'vitest';
import { decodeTxtBuffer, parseTxt } from '../../src/core/txt-parser.js';
import { encodeUtf16BeWithBom, encodeUtf16LeWithBom } from '../fixtures/book-builders.js';

describe('TXT encoding detection and parsing', () => {
  it('decodes UTF-8, UTF-16LE, UTF-16BE, and GB18030 without mojibake', () => {
    const utf8 = new TextEncoder().encode('第一章 初见\n微风拂过青草地。').buffer;
    expect(decodeTxtBuffer(utf8)).toEqual({
      text: '第一章 初见\n微风拂过青草地。',
      encoding: 'utf-8',
    });

    const utf16le = encodeUtf16LeWithBom('第一章 秋夜\n月光洒在屋檐上。');
    expect(decodeTxtBuffer(utf16le)).toEqual({
      text: '第一章 秋夜\n月光洒在屋檐上。',
      encoding: 'utf-16le',
    });

    const utf16be = encodeUtf16BeWithBom('Chapter 1 Dawn\nMorning light.');
    expect(decodeTxtBuffer(utf16be)).toEqual({
      text: 'Chapter 1 Dawn\nMorning light.',
      encoding: 'utf-16be',
    });

    // GBK/GB18030 字节："第一章 测试\n你好世界"
    // 第(B5DA) 一(D2BB) 章(D5C2) ' '(20) 测(B2E2) 试(CAD4) \n(0A) 你(C4E3) 好(BAC3) 世(CAC0) 界(BDE7)
    const gbkBytes = new Uint8Array([
      0xb5, 0xda, 0xd2, 0xbb, 0xd5, 0xc2, 0x20, 0xb2, 0xe2, 0xca, 0xd4, 0x0a,
      0xc4, 0xe3, 0xba, 0xc3, 0xca, 0xc0, 0xbd, 0xe7,
    ]);
    expect(decodeTxtBuffer(gbkBytes.buffer)).toEqual({
      text: '第一章 测试\n你好世界',
      encoding: 'gb18030',
    });
  });

  it('recognizes Chinese and English chapter headings and preserves preface', async () => {
    const content = [
      '这是一段位于正文之前的引文介绍。',
      '',
      '第一章 启程',
      '清晨五点，列车驶离站台。',
      '包含特殊字符 <script>alert(1)</script> 应当被转义。',
      '',
      'Chapter 2 Arrival',
      'They reached the valley before sunset.',
    ].join('\n');

    const book = parseTxt(new TextEncoder().encode(content).buffer, '旅途笔记.txt');
    expect(book.title).toBe('旅途笔记');
    expect(book.chapters.map((c) => c.title)).toEqual([
      '序章 / 前言',
      '第一章 启程',
      'Chapter 2 Arrival',
    ]);
    expect(book.toc).toHaveLength(3);

    const ch1Html = await book.chapters[1]!.getHtml();
    expect(ch1Html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(ch1Html).not.toContain('<script>');
  });

  it('splits large chapter-less TXT files into sections along paragraph boundaries', async () => {
    const para = '这是一段用于测试长篇无章节文本自动分段功能的自然段落。';
    const content = Array.from({ length: 120 }, (_, i) => `段落${i + 1}：${para}`).join('\n');
    const book = parseTxt(new TextEncoder().encode(content).buffer, '长篇随笔.txt', {
      maxChapterChars: 800,
      targetChunkChars: 500,
    });

    expect(book.chapters.length).toBeGreaterThanOrEqual(4);
    expect(book.chapters[0]!.title).toBe('第 1 部分');
    expect(book.chapters[1]!.title).toBe('第 2 部分');

    const firstHtml = await book.chapters[0]!.getHtml();
    expect(firstHtml).toContain('段落1：');
  });

  it('detects GB18030 accurately even when the first 64KB are pure ASCII', () => {
    const asciiPrefix = new TextEncoder().encode(`${'A'.repeat(70_000)}\n`);
    // GBK: "你好世界"
    const gbkTail = new Uint8Array([0xc4, 0xe3, 0xba, 0xc3, 0xca, 0xc0, 0xbd, 0xe7]);
    const combined = new Uint8Array(asciiPrefix.length + gbkTail.length);
    combined.set(asciiPrefix, 0);
    combined.set(gbkTail, asciiPrefix.length);

    const decoded = decodeTxtBuffer(combined.buffer);
    expect(decoded.encoding).toBe('gb18030');
    expect(decoded.text.endsWith('你好世界')).toBe(true);
  });

  it('recognizes decorated/numbered TXT headings and collapses leading TOC-only lists', () => {
    const content = [
      '第一章 缘起',
      '第二章 远行',
      '第三章 归途',
      '第四章 尾声',
      '',
      '=== 第一章 缘起 ===',
      '山谷清晨雾气未散，小路蜿蜒向前。',
      '',
      '002 远行',
      '背上行囊离开旧城，2024 年春天来得很早。',
      '',
      '（三）归途',
      '夜色渐浓，远处亮起了熟悉的灯火。',
    ].join('\n');

    const book = parseTxt(new TextEncoder().encode(content).buffer, '江湖行.txt');
    expect(book.chapters.map((c) => c.title)).toEqual([
      '目录 / 卷目',
      '=== 第一章 缘起 ===',
      '002 远行',
      '（三）归途',
    ]);
  });

  it('parses a 5MB+ Chinese TXT smoothly and splits into readable chapters', async () => {
    const unitPara = '清晨的阳光洒在江南水乡的青石板路上，河风轻拂垂柳，远处传来悠扬的笛声。'.repeat(36);
    const chaptersText: string[] = [];
    for (let ch = 1; ch <= 80; ch++) {
      chaptersText.push(`第${ch}章 岁月如歌${ch}`);
      for (let p = 0; p < 18; p++) {
        chaptersText.push(`第${ch}章第${p + 1}段：${unitPara}`);
      }
    }
    const rawBytes = new TextEncoder().encode(chaptersText.join('\n'));
    expect(rawBytes.byteLength).toBeGreaterThan(5 * 1024 * 1024);

    const book = parseTxt(rawBytes.buffer, '长篇巨著.txt');
    expect(book.chapters).toHaveLength(80);
    expect(book.chapters[79]!.title).toBe('第80章 岁月如歌80');
    const lastHtml = await book.chapters[79]!.getHtml();
    expect(lastHtml).toContain('第80章第18段');
  });
});

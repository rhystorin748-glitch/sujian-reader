import { describe, expect, it } from 'vitest';
import { splitChapterHtmlToCards } from '../../src/core/card-splitter.js';

describe('splitChapterHtmlToCards', () => {
  it('returns at least one fallback card for empty or whitespace-only HTML', () => {
    const emptyCards = splitChapterHtmlToCards('');
    expect(emptyCards).toHaveLength(1);
    expect(emptyCards[0]!.index).toBe(0);
    expect(emptyCards[0]!.kind).toBe('text');

    const blankCards = splitChapterHtmlToCards('<p>   </p><div>\n\t</div>');
    expect(blankCards).toHaveLength(1);
    expect(blankCards[0]!.kind).toBe('text');
  });

  it('attaches short opening headings onto the first content card and preserves heading-only chapters', () => {
    const html = `
      <h1 id="ch-start">第一章 江南晨雾</h1>
      <p>清晨的微风穿过巷口，卖花的老阿婆把沾着露水的栀子摆在竹篮里，整条街便慢慢醒了过来。</p>
    `;
    const cards = splitChapterHtmlToCards(html);
    expect(cards).toHaveLength(1);
    expect(cards[0]!.heading).toBe('第一章 江南晨雾');
    expect(cards[0]!.text).toContain('卖花的老阿婆');
    expect(cards[0]!.anchorIds).toContain('ch-start');

    const headingOnly = splitChapterHtmlToCards('<h2>尾声</h2>');
    expect(headingOnly).toHaveLength(1);
    expect(headingOnly[0]!.text).toBe('尾声');
  });

  it('merges up to two short paragraphs and splits long paragraphs along sentence boundaries without losing text', () => {
    const html = `
      <p>天刚蒙蒙亮。</p>
      <p>茶壶里开始冒出细白的蒸汽，屋檐下有麻雀落脚。</p>
      <p>第一句描述清晨的薄雾笼罩在青石板路上，行人的脚步声在安静的巷子里显得格外清晰而悠远。“你看那片云，”老人笑着指向远山，“每次起风之前，山腰都会浮出一圈银白色的亮边。”第三句写早市渐渐热闹起来，豆浆与油条的香气沿着河岸散开，木船在微波中轻轻摇晃。第四句记录阳光越过粉墙黛瓦，把茶馆的木窗格映在青砖地上，细小的灰尘在光柱里慢慢打转。第五句写午后一切重新归于沉静，翻开手边的书，时间便像溪水一样缓慢流淌。</p>
    `;

    const cards = splitChapterHtmlToCards(html);
    // 前两个短段合并为第 1 张，长段被拆为多张
    expect(cards.length).toBeGreaterThanOrEqual(3);
    expect(cards[0]!.text).toContain('天刚蒙蒙亮。');
    expect(cards[0]!.text).toContain('茶壶里开始冒出细白的蒸汽');

    // 验证长段拆分后所有句子完整保留、无丢字
    const combinedLong = cards
      .slice(1)
      .map((c) => c.text)
      .join('');
    expect(combinedLong).toContain('第一句描述清晨的薄雾');
    expect(combinedLong).toContain('“你看那片云，”老人笑着指向远山，“每次起风之前，山腰都会浮出一圈银白色的亮边。”');
    expect(combinedLong).toContain('第五句写午后一切重新归于沉静');

    // 每张文本卡长度控制在舒适阅读范围（硬上限 150 字附近）
    for (const card of cards) {
      expect(card.text.length).toBeLessThanOrEqual(155);
    }
  });

  it('safely splits very long unpunctuated paragraphs without losing characters', () => {
    const raw = '风穿过松林与山谷带来了远处海面的湿润气息'.repeat(16); // 320 chars without punctuation
    const cards = splitChapterHtmlToCards(`<p>${raw}</p>`);

    expect(cards.length).toBeGreaterThanOrEqual(3);
    for (const card of cards) {
      expect(card.text.length).toBeLessThanOrEqual(150);
    }
    const rejoined = cards.map((c) => c.text.replace(/\s+/g, '')).join('');
    expect(rejoined).toBe(raw);
  });

  it('creates dedicated image cards for standalone img, figure, and svg illustrations', () => {
    const html = `
      <p>文字前奏，一段简短的开场白，用来引出接下来的画作。</p>
      <figure id="fig-1">
        <img src="blob:sample-1" alt="山雾插画" />
        <figcaption>清晨远山与薄雾</figcaption>
      </figure>
      <p><img src="blob:sample-2" alt="茶杯素描" /></p>
      <svg viewBox="0 0 100 100"><image href="blob:sample-3" width="100" height="100" /></svg>
    `;

    const cards = splitChapterHtmlToCards(html);
    const imageCards = cards.filter((c) => c.kind === 'image');
    expect(imageCards).toHaveLength(3);
    expect(imageCards[0]!.imageSrc).toBe('blob:sample-1');
    expect(imageCards[0]!.caption).toBe('清晨远山与薄雾');
    expect(imageCards[0]!.anchorIds).toContain('fig-1');
    expect(imageCards[1]!.imageSrc).toBe('blob:sample-2');
    expect(imageCards[1]!.imageAlt).toBe('茶杯素描');
    expect(imageCards[2]!.imageSrc).toBe('blob:sample-3');
  });

  it('preserves tables and code blocks as rich cards and collects inline anchors and epub links', () => {
    const html = `
      <p><a name="sec-note"></a>这一段包含一个跨章脚注<a href="#fn1" data-epub-href="2#fn1">[1]</a>，点击应该可以正常跳转。</p>
      <pre id="code-block"><code>const greet = "hello";\nconsole.log(greet);</code></pre>
      <table id="data-table">
        <tr><th>项目</th><th>数值</th></tr>
        <tr><td>留白</td><td>充足</td></tr>
      </table>
    `;

    const cards = splitChapterHtmlToCards(html);
    expect(cards).toHaveLength(3);

    expect(cards[0]!.kind).toBe('text');
    expect(cards[0]!.anchorIds).toContain('sec-note');
    expect(cards[0]!.html).toContain('data-epub-href="2#fn1"');

    expect(cards[1]!.kind).toBe('rich');
    expect(cards[1]!.anchorIds).toContain('code-block');
    expect(cards[1]!.html).toContain('<pre');

    expect(cards[2]!.kind).toBe('rich');
    expect(cards[2]!.anchorIds).toContain('data-table');
    expect(cards[2]!.html).toContain('<table');
  });
});

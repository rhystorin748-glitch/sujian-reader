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

  it('preserves English spaces, Chinese ellipses, repeated punctuation, non-image figures, multi-image paragraphs, and verse br lines', () => {
    // 1. 英文句子合并应保留空格，不粘连
    const enPara =
      'The morning sun rose quietly over the quiet valley. A gentle breeze moved across the narrow stone street. Every single window began to glow with warm golden light while the small harbor woke up slowly.';
    const enCards = splitChapterHtmlToCards(`<p>${enPara}</p>`);
    expect(enCards.length).toBeGreaterThanOrEqual(2);
    expect(enCards[0]!.text).toContain('valley. A gentle');
    expect(enCards.map((c) => c.text).join(' ')).toContain('harbor woke up slowly.');

    // 2. 中文省略号 …… 可正常断句且不丢连续标点（段落超 150 字触发拆卡）
    const ellipsisPara =
      '他停下了脚步，抬头望向灰蒙蒙的天空，远处的云层压得很低，仿佛随时都会落下一场绵长而安静的春雨……窗外的细雨不知何时又落了下来，顺着青瓦屋檐滴落到石阶上，敲打着檐下微微摇晃的旧铜铃……“你听见了吗？”！”远处终于传来熟悉而温柔的钟声，穿过潮湿的空气回荡在安静的巷口，路灯一盏接一盏亮起，整个院子在深沉的暮色中慢慢安静了下来。';
    const ellipsisCards = splitChapterHtmlToCards(`<p>${ellipsisPara}</p>`);
    expect(ellipsisCards.length).toBeGreaterThanOrEqual(2);
    const joinedEllipsis = ellipsisCards.map((c) => c.text).join('');
    expect(joinedEllipsis).toContain('……');
    expect(joinedEllipsis).toContain('“你听见了吗？”！”');

    // 3. 非图片 <figure><table> 应识别为 rich 卡片
    const figTableCards = splitChapterHtmlToCards(
      '<figure id="fig-tbl"><table><tr><td>数据</td></tr></table><figcaption>表1</figcaption></figure>',
    );
    expect(figTableCards.some((c) => c.kind === 'rich')).toBe(true);

    // 4. 单段落多图不应丢弃后续图片
    const multiImgCards = splitChapterHtmlToCards(
      '<p><img src="blob:a" alt="图一" /><img src="blob:b" alt="图二" /></p>',
    );
    expect(multiImgCards).toHaveLength(2);
    expect(multiImgCards[0]!.imageSrc).toBe('blob:a');
    expect(multiImgCards[1]!.imageSrc).toBe('blob:b');

    // 5. 诗词 <br> 保留换行符
    const verseCards = splitChapterHtmlToCards('<p>床前明月光<br/>疑是地上霜</p>');
    expect(verseCards).toHaveLength(1);
    expect(verseCards[0]!.text).toBe('床前明月光\n疑是地上霜');
  });
});

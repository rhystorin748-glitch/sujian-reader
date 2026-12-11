import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ReadingCard } from '../../src/core/card-splitter.js';
import {
  CARD_EXPORT_HEIGHT,
  CARD_EXPORT_WIDTH,
  formatCardExportFileName,
  getCardExportPalette,
  renderCardToPngBlob,
  wrapCanvasTextLines,
} from '../../src/core/card-exporter.js';

describe('editorial card PNG exporter', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('formats clean download filenames and returns distinct editorial theme palettes', () => {
    expect(formatCardExportFileName('窗边三刻 / 选集', 3)).toBe('sujian-窗边三刻-选集-no03.png');
    expect(formatCardExportFileName('   ', 12)).toBe('sujian-素笺-no12.png');

    const light = getCardExportPalette('light');
    const sepia = getCardExportPalette('sepia');
    const dark = getCardExportPalette('dark');

    expect(light.pageBg).not.toBe(dark.pageBg);
    expect(sepia.cardBg).not.toBe(light.cardBg);
    expect(dark.textPrimary).not.toBe(dark.cardBg);
  });

  it('wraps CJK and English text cleanly with explicit newlines and maxLines ellipsis', () => {
    const measure = (text: string) => text.length * 10;

    const cjk = wrapCanvasTextLines('清晨的微风穿过巷口，卖花的老阿婆把栀子摆在竹篮里。', 100, measure);
    expect(cjk.length).toBeGreaterThanOrEqual(3);
    for (const line of cjk) {
      expect(measure(line)).toBeLessThanOrEqual(100);
    }

    const withBreaks = wrapCanvasTextLines('第一行\n第二行', 200, measure);
    expect(withBreaks).toEqual(['第一行', '第二行']);

    const capped = wrapCanvasTextLines('一二三四五六七八九十甲乙丙丁戊己庚辛', 50, measure, 2);
    expect(capped).toHaveLength(2);
    expect(capped[1]!.endsWith('…')).toBe(true);
  });

  it('rejects exporting rich cards (tables/code blocks) with a user-friendly error', async () => {
    const richCard: ReadingCard = {
      index: 0,
      kind: 'rich',
      text: '表格内容',
      html: '<table><tr><td>A</td></tr></table>',
      anchorIds: [],
    };

    await expect(
      renderCardToPngBlob({
        card: richCard,
        cardIndex: 0,
        totalCards: 3,
        bookTitle: '技术样本',
        author: '作者',
        chapterTitle: '第一章',
        theme: 'light',
      }),
    ).rejects.toThrow(/复杂排版/);
  });

  it('renders a 1080x1440 editorial text card onto Canvas 2D and resolves a PNG blob', async () => {
    const drawnTexts: string[] = [];
    const mockCtx = {
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      font: '',
      textAlign: 'left' as CanvasTextAlign,
      textBaseline: 'alphabetic' as CanvasTextBaseline,
      fillRect: vi.fn(),
      strokeRect: vi.fn(),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      stroke: vi.fn(),
      fillText: vi.fn((text: string) => {
        drawnTexts.push(text);
      }),
      measureText: vi.fn((text: string) => ({ width: text.length * 24 }) as TextMetrics),
      drawImage: vi.fn(),
      save: vi.fn(),
      restore: vi.fn(),
    } as unknown as CanvasRenderingContext2D;

    const fakeCanvas = {
      width: 0,
      height: 0,
      getContext: vi.fn(() => mockCtx),
      toBlob: vi.fn((cb: BlobCallback) => cb(new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' }))),
    } as unknown as HTMLCanvasElement;

    const origCreateElement = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => {
      if (tag === 'canvas') return fakeCanvas;
      return origCreateElement(tag);
    }) as typeof document.createElement);

    const blob = await renderCardToPngBlob({
      card: {
        index: 2,
        kind: 'text',
        heading: '窗边微风',
        text: '清晨的微风穿过巷口，整条街便慢慢醒了过来。',
        html: '<p>清晨的微风穿过巷口，整条街便慢慢醒了过来。</p>',
        anchorIds: [],
      },
      cardIndex: 2,
      totalCards: 18,
      bookTitle: '窗边三刻',
      author: '素笺编辑部',
      chapterTitle: '第一刻 · 晨光',
      theme: 'light',
    });

    expect(fakeCanvas.width).toBe(CARD_EXPORT_WIDTH);
    expect(fakeCanvas.height).toBe(CARD_EXPORT_HEIGHT);
    expect(blob.type).toBe('image/png');
    expect(drawnTexts.some((t) => t.includes('NO. 03 / 18'))).toBe(true);
    expect(drawnTexts.some((t) => t.includes('窗边三刻'))).toBe(true);
    expect(drawnTexts.some((t) => t.includes('SUJIAN'))).toBe(true);
    expect(drawnTexts.some((t) => t.includes('清晨的微风'))).toBe(true);
  });
});

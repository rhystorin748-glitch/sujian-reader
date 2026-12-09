import { describe, it, expect } from 'vitest';
import {
  calculateBookPercent,
  isNearBookmarkPosition,
  pageIndexToRatio,
  ratioToPageIndex,
  ratioToScrollTop,
  resolveBookPositionFromPercent,
  scrollPositionToRatio,
} from '../../src/core/progress.js';

describe('progress calculations', () => {
  it('computes weighted book percentage across chapters', () => {
    const weights = [1000, 3000, 1000]; // total 5000
    expect(calculateBookPercent(weights, 0, 0)).toBe(0);
    expect(calculateBookPercent(weights, 0, 1)).toBe(20);
    expect(calculateBookPercent(weights, 1, 0.5)).toBe(50);
    expect(calculateBookPercent(weights, 2, 1)).toBe(100);
    // 非法输入自动钳制
    expect(calculateBookPercent(weights, -5, -1)).toBe(0);
    expect(calculateBookPercent(weights, 99, 2)).toBe(100);
  });

  it('converts scroll and pagination ratios symmetrically', () => {
    expect(scrollPositionToRatio(500, 2000, 1000)).toBe(0.5);
    expect(ratioToScrollTop(0.5, 2000, 1000)).toBe(500);
    expect(scrollPositionToRatio(0, 800, 1000)).toBe(0);

    expect(pageIndexToRatio(0, 5)).toBe(0);
    expect(pageIndexToRatio(2, 5)).toBe(0.5);
    expect(pageIndexToRatio(4, 5)).toBe(1);
    expect(ratioToPageIndex(0.5, 5)).toBe(2);
    expect(ratioToPageIndex(0.5, 1)).toBe(0);
  });

  it('detects nearby bookmark positions in the same chapter', () => {
    expect(isNearBookmarkPosition(1, 0.42, 1, 0.44)).toBe(true);
    expect(isNearBookmarkPosition(1, 0.42, 1, 0.5)).toBe(false);
    expect(isNearBookmarkPosition(1, 0.42, 2, 0.42)).toBe(false);
  });

  it('resolves chapter index and ratio from overall book percentage accurately', () => {
    const weights = [1000, 3000, 1000]; // total 5000

    expect(resolveBookPositionFromPercent([], 50)).toEqual({ chapterIndex: 0, chapterRatio: 0 });
    expect(resolveBookPositionFromPercent(weights, -10)).toEqual({ chapterIndex: 0, chapterRatio: 0 });
    expect(resolveBookPositionFromPercent(weights, Number.NaN)).toEqual({
      chapterIndex: 0,
      chapterRatio: 0,
    });
    expect(resolveBookPositionFromPercent(weights, 0)).toEqual({ chapterIndex: 0, chapterRatio: 0 });
    expect(resolveBookPositionFromPercent(weights, 10)).toEqual({
      chapterIndex: 0,
      chapterRatio: 0.5,
    });
    expect(resolveBookPositionFromPercent(weights, 20)).toEqual({
      chapterIndex: 1,
      chapterRatio: 0,
    });
    expect(resolveBookPositionFromPercent(weights, 50)).toEqual({
      chapterIndex: 1,
      chapterRatio: 0.5,
    });
    expect(resolveBookPositionFromPercent(weights, 90)).toEqual({
      chapterIndex: 2,
      chapterRatio: 0.5,
    });
    expect(resolveBookPositionFromPercent(weights, 100)).toEqual({
      chapterIndex: 2,
      chapterRatio: 1,
    });
    expect(resolveBookPositionFromPercent(weights, 120)).toEqual({
      chapterIndex: 2,
      chapterRatio: 1,
    });

    // 与 calculateBookPercent 保持往返一致
    for (const targetPercent of [0, 12.5, 35, 68.4, 100]) {
      const pos = resolveBookPositionFromPercent(weights, targetPercent);
      const recomputed = calculateBookPercent(weights, pos.chapterIndex, pos.chapterRatio);
      expect(recomputed).toBeCloseTo(targetPercent, 1);
    }
  });
});

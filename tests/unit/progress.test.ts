import { describe, it, expect } from 'vitest';
import {
  calculateBookPercent,
  isNearBookmarkPosition,
  pageIndexToRatio,
  ratioToPageIndex,
  ratioToScrollTop,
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
});

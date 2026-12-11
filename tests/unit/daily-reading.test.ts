import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DAILY_READING_STORAGE_KEY,
  DEFAULT_DAILY_CARD_TARGET,
  getLocalDateKey,
  loadDailyReadingState,
  recordDailyCardView,
} from '../../src/storage/daily-reading-store.js';

describe('daily light-reading store', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('starts at zero for a new day and deduplicates repeated views of the same card', () => {
    const day1 = new Date(2026, 11, 11, 9, 30);
    expect(getLocalDateKey(day1)).toBe('2026-12-11');

    expect(loadDailyReadingState(day1)).toEqual({
      date: '2026-12-11',
      count: 0,
      target: DEFAULT_DAILY_CARD_TARGET,
      reachedNow: false,
    });

    const first = recordDailyCardView('book-1:0:0', day1);
    expect(first).toEqual({
      date: '2026-12-11',
      count: 1,
      target: 10,
      reachedNow: false,
    });

    // 同一张卡片反复翻阅不应重复累加
    const repeated = recordDailyCardView('book-1:0:0', day1);
    expect(repeated.count).toBe(1);
    expect(repeated.reachedNow).toBe(false);
  });

  it('triggers reachedNow exactly once upon hitting target and resets on next calendar day', () => {
    const day1 = new Date(2026, 11, 11, 20, 0);
    for (let i = 0; i < 9; i++) {
      const state = recordDailyCardView(`book-1:0:${i}`, day1);
      expect(state.count).toBe(i + 1);
      expect(state.reachedNow).toBe(false);
    }

    const tenth = recordDailyCardView('book-1:0:9', day1);
    expect(tenth.count).toBe(10);
    expect(tenth.reachedNow).toBe(true);

    const eleventh = recordDailyCardView('book-1:0:10', day1);
    expect(eleventh.count).toBe(11);
    expect(eleventh.reachedNow).toBe(false);

    // 跨自然日自动清零
    const day2 = new Date(2026, 11, 12, 8, 0);
    expect(loadDailyReadingState(day2)).toEqual({
      date: '2026-12-12',
      count: 0,
      target: 10,
      reachedNow: false,
    });
    const day2First = recordDailyCardView('book-1:0:0', day2);
    expect(day2First.count).toBe(1);
    expect(day2First.reachedNow).toBe(false);
  });

  it('gracefully recovers from corrupted or restricted localStorage', () => {
    const day = new Date(2026, 11, 11, 12, 0);
    window.localStorage.setItem(DAILY_READING_STORAGE_KEY, '{broken-json');
    expect(loadDailyReadingState(day).count).toBe(0);

    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });
    try {
      const state = recordDailyCardView('book-1:0:1', day);
      expect(state.count).toBe(1);
    } finally {
      setItemSpy.mockRestore();
    }
  });
});

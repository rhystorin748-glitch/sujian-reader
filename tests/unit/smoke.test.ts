import { describe, it, expect } from 'vitest';
import type { ReaderSettings } from '../../src/types/index.js';

describe('project scaffold', () => {
  it('supports strict typed models and browser Web APIs', () => {
    const sample: ReaderSettings = {
      theme: 'light',
      mode: 'scroll',
      fontSize: 18,
      lineHeight: 1.8,
      contentWidth: 760,
      fontFamily: 'system',
      comicMode: 'strip',
      comicDirection: 'ltr',
      comicFit: 'width',
    };
    expect(sample.theme).toBe('light');
    expect(typeof DecompressionStream).toBe('function');
    expect(typeof TextDecoder).toBe('function');
  });
});

import { describe, it, expect } from 'vitest';
import { generateBookCover } from '../../src/core/cover-generator.js';

describe('generateBookCover', () => {
  it('generates deterministic SVG Data URL with escaped metadata and format badge', () => {
    const cover1 = generateBookCover('三体 <测试>', '刘慈欣', 'txt');
    const cover2 = generateBookCover('三体 <测试>', '刘慈欣', 'txt');

    expect(cover1).toBe(cover2);
    expect(cover1.startsWith('data:image/svg+xml;charset=utf-8,')).toBe(true);
    const decoded = decodeURIComponent(cover1.replace('data:image/svg+xml;charset=utf-8,', ''));
    expect(decoded).toContain('TXT');
    expect(decoded).toContain('刘慈欣');
    expect(decoded).toContain('&lt;测试&gt;');
  });
});

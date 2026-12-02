import { describe, it, expect } from 'vitest';
import { ZipArchive, ZipError } from '../../src/core/zip.js';
import { buildZip } from '../fixtures/book-builders.js';

describe('ZipArchive', () => {
  it('reads stored and deflated entries including UTF-8 Chinese paths', async () => {
    const buffer = await buildZip([
      { name: 'mimetype', content: 'application/epub+zip', compress: false },
      { name: '文本/第一章.txt', content: '春风吹过山野，万物复苏。', compress: true },
    ]);

    const zip = ZipArchive.parse(buffer);
    expect(zip.listEntries()).toEqual(['mimetype', '文本/第一章.txt']);
    expect(zip.hasEntry('文本/第一章.txt')).toBe(true);
    expect(await zip.readText('mimetype')).toBe('application/epub+zip');
    expect(await zip.readText('文本/第一章.txt')).toBe('春风吹过山野，万物复苏。');
  });

  it('rejects invalid or truncated archives with clear error codes', () => {
    const invalid = new TextEncoder().encode('not a zip file at all').buffer;
    expect(() => ZipArchive.parse(invalid)).toThrow(ZipError);
    try {
      ZipArchive.parse(invalid);
    } catch (err) {
      expect((err as ZipError).code).toBe('INVALID_ZIP');
    }
  });

  it('rejects encrypted ZIP entries', async () => {
    const buffer = await buildZip([
      { name: 'secret.txt', content: 'hidden', compress: false, encryptedFlag: true },
    ]);
    const zip = ZipArchive.parse(buffer);
    await expect(zip.readBytes('secret.txt')).rejects.toMatchObject({
      name: 'ZipError',
      code: 'ENCRYPTED',
    });
  });
});

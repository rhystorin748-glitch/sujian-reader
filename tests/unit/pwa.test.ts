import { describe, it, expect } from 'vitest';
import {
  buildServiceWorkerSource,
  computeContentVersion,
  STATIC_PWA_ASSETS,
} from '../../src/pwa/sw-source.js';

describe('PWA service worker generator', () => {
  it('computes deterministic content versions and changes on asset updates', () => {
    const v1 = computeContentVersion(['index.html', 'console.log(1)']);
    const v2 = computeContentVersion(['index.html', 'console.log(1)']);
    const v3 = computeContentVersion(['index.html', 'console.log(2)']);

    expect(v1).toBe(v2);
    expect(v1).toHaveLength(10);
    expect(v1).not.toBe(v3);
  });

  it('generates valid service worker source containing static and bundled precache assets', () => {
    const sw = buildServiceWorkerSource('abc1234567', [
      ...STATIC_PWA_ASSETS,
      './assets/index-hash.js',
      './assets/index-hash.css',
      './index.html',
    ]);

    expect(sw).toContain('const CACHE_VERSION = "abc1234567";');
    expect(sw).toContain('./index.html');
    expect(sw).toContain('./manifest.webmanifest');
    expect(sw).toContain('./icons/icon-192.png');
    expect(sw).toContain('./icons/icon-512.png');
    expect(sw).toContain('./assets/index-hash.js');
    expect(sw).toContain('./assets/index-hash.css');
    // 必须忽略 Vary: Origin 并清除缓存响应中的 Vary 头，避免 module/crossorigin 请求离线漏命中
    expect(sw).toContain('ignoreVary: true');
    expect(sw).toContain("headers.delete('vary')");

    // 验证生成的 SW 为合法 JavaScript 语法
    expect(() => new Function(sw)).not.toThrow();
  });
});

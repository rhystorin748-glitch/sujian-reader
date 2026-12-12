import { describe, it, expect, vi } from 'vitest';
import { attachServiceWorkerUpdateMonitor } from '../../src/pwa/pwa-manager.js';
import {
  buildServiceWorkerSource,
  computeContentVersion,
  STATIC_PWA_ASSETS,
} from '../../src/pwa/sw-source.js';
import { showPwaUpdateBanner } from '../../src/ui/components/toast.js';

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

  it('notifies PWA update banner only on real SW upgrades and not on first-time install', () => {
    // 1. 首次安装（无旧 controller）：触发 controllerchange 不应误报更新
    const firstListeners: Array<() => void> = [];
    const onFirstUpdate = vi.fn();
    attachServiceWorkerUpdateMonitor(
      {
        controller: null,
        addEventListener: (_type, cb) => {
          firstListeners.push(cb);
        },
      },
      onFirstUpdate,
    );
    for (const cb of firstListeners) cb();
    expect(onFirstUpdate).not.toHaveBeenCalled();

    // 2. 已有旧 controller 升级：controllerchange 应只通知一次
    const upgradeListeners: Array<() => void> = [];
    const onUpgrade = vi.fn();
    const monitor = attachServiceWorkerUpdateMonitor(
      {
        controller: { state: 'activated' },
        addEventListener: (_type, cb) => {
          upgradeListeners.push(cb);
        },
      },
      onUpgrade,
    );
    monitor.markUpdatePending();
    for (const cb of upgradeListeners) {
      cb();
      cb();
    }
    expect(onUpgrade).toHaveBeenCalledTimes(1);
  });

  it('renders a single dismissible PWA update banner and invokes reload callback', () => {
    document.body.innerHTML = '';
    const onReload = vi.fn();
    const dismiss = showPwaUpdateBanner(onReload);
    showPwaUpdateBanner(onReload); // 重复调用不叠加多条

    const banners = document.querySelectorAll('[data-testid="pwa-update-banner"]');
    expect(banners).toHaveLength(1);

    const reloadBtn = document.querySelector(
      '[data-testid="pwa-update-reload-btn"]',
    ) as HTMLButtonElement;
    reloadBtn.click();
    expect(onReload).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[data-testid="pwa-update-banner"]')).toBeNull();
    dismiss();
  });
});

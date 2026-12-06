export const SW_TEMPLATE_VERSION = 'sw-v2-ignore-vary';

export const STATIC_PWA_ASSETS: readonly string[] = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png',
];

/** 纯 JS FNV-1a 64-bit 风格双路哈希，用于零依赖生成稳定的构建缓存版本号 */
export function computeContentVersion(parts: string[]): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (const part of parts) {
    for (let i = 0; i < part.length; i++) {
      const ch = part.charCodeAt(i);
      h1 ^= ch;
      h1 = Math.imul(h1, 0x01000193);
      h2 ^= ch + ((i & 0xff) << 1);
      h2 = Math.imul(h2, 0x85ebca6b);
    }
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`.slice(
    0,
    10,
  );
}

export function buildServiceWorkerSource(cacheVersion: string, precacheUrls: string[]): string {
  const uniqueUrls = Array.from(new Set(precacheUrls)).sort();
  return `/* 素笺阅读器 Service Worker（构建时自动生成） */
const CACHE_PREFIX = 'sujian-reader-';
const CACHE_VERSION = ${JSON.stringify(cacheVersion)};
const CACHE_NAME = CACHE_PREFIX + CACHE_VERSION;
const PRECACHE_URLS = ${JSON.stringify(uniqueUrls, null, 2)};
const CACHE_MATCH_OPTS = { ignoreVary: true };

async function stripVaryHeader(response) {
  const headers = new Headers(response.headers);
  headers.delete('vary');
  const body = await response.arrayBuffer();
  return new Response(body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

async function putCleanResponse(cache, key, response) {
  if (!response || !response.ok) return;
  const clean = await stripVaryHeader(response.clone());
  await cache.put(key, clean);
}

async function matchFromCache(cache, request, url) {
  return (
    (await cache.match(request, CACHE_MATCH_OPTS)) ||
    (await cache.match(url.href, CACHE_MATCH_OPTS)) ||
    (await cache.match(url.pathname, CACHE_MATCH_OPTS))
  );
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) =>
        Promise.all(
          PRECACHE_URLS.map(async (relUrl) => {
            try {
              const absUrl = new URL(relUrl, self.registration.scope).href;
              const resp = await fetch(new Request(absUrl, { cache: 'reload' }));
              await putCleanResponse(cache, absUrl, resp);
            } catch {
              // 忽略单个可选资源失败，确保核心资源正常缓存
            }
          }),
        ),
      )
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // 页面导航：网络优先（仅 2xx 才采用），离线或本地服务关闭时立即回退缓存
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then(async (response) => {
          if (response && response.ok) {
            const cache = await caches.open(CACHE_NAME);
            const indexUrl = new URL('./index.html', self.registration.scope).href;
            await putCleanResponse(cache, indexUrl, response);
            return response;
          }
          throw new Error('non-ok navigate response');
        })
        .catch(async () => {
          const cache = await caches.open(CACHE_NAME);
          const indexUrl = new URL('./index.html', self.registration.scope).href;
          const rootUrl = new URL('./', self.registration.scope).href;
          return (
            (await cache.match(indexUrl, CACHE_MATCH_OPTS)) ||
            (await cache.match(rootUrl, CACHE_MATCH_OPTS)) ||
            new Response('离线缓存尚未就绪，请启动本地服务后刷新一次即可离线使用。', {
              status: 503,
              headers: { 'Content-Type': 'text/plain; charset=utf-8' },
            })
          );
        }),
    );
    return;
  }

  // 带哈希构建产物与图标：缓存优先（忽略 Vary: Origin 避免 module/crossorigin 漏命中）
  const isImmutableAsset =
    url.pathname.includes('/assets/') ||
    url.pathname.includes('/icons/') ||
    url.pathname.endsWith('/manifest.webmanifest');

  if (isImmutableAsset) {
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        const cached = await matchFromCache(cache, request, url);
        if (cached) return cached;
        const response = await fetch(request);
        if (response && response.ok) {
          await putCleanResponse(cache, url.href, response);
        }
        return response;
      }),
    );
    return;
  }

  // 其余同源静态请求：Stale-While-Revalidate
  event.respondWith(
    caches.open(CACHE_NAME).then(async (cache) => {
      const cached = await matchFromCache(cache, request, url);
      const networkPromise = fetch(request)
        .then(async (response) => {
          if (response && response.ok) {
            await putCleanResponse(cache, url.href, response);
            return response;
          }
          return cached || response;
        })
        .catch(() => cached);
      return cached || networkPromise;
    }),
  );
});
`;
}

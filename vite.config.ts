import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';
import {
  buildServiceWorkerSource,
  computeContentVersion,
  STATIC_PWA_ASSETS,
  SW_TEMPLATE_VERSION,
} from './src/pwa/sw-source.js';

function pwaPrecachePlugin(): Plugin {
  return {
    name: 'sujian-pwa-precache',
    apply: 'build',
    generateBundle(_options, bundle) {
      const bundleFiles: string[] = [];
      const hashInputs: string[] = [];

      for (const [fileName, item] of Object.entries(bundle)) {
        if (fileName === 'sw.js') continue;
        bundleFiles.push(`./${fileName}`);
        hashInputs.push(fileName);
        if (item.type === 'chunk') {
          hashInputs.push(item.code);
        } else if (typeof item.source === 'string') {
          hashInputs.push(item.source);
        } else {
          hashInputs.push(String(item.source.byteLength));
        }
      }

      const precacheUrls = [...STATIC_PWA_ASSETS, ...bundleFiles];
      const version = computeContentVersion([SW_TEMPLATE_VERSION, ...hashInputs]);
      const source = buildServiceWorkerSource(version, precacheUrls);

      this.emitFile({
        type: 'asset',
        fileName: 'sw.js',
        source,
      });
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [pwaPrecachePlugin()],
  build: {
    target: 'es2022',
    outDir: 'dist',
    sourcemap: false,
  },
  test: {
    environment: 'jsdom',
    globals: true,
    include: ['tests/unit/**/*.test.ts'],
    setupFiles: ['tests/unit/setup.ts'],
  },
});

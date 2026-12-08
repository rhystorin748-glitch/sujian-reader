/// <reference types="vite/client" />
import { describe, expect, it } from 'vitest';
import workflowYaml from '../../.github/workflows/deploy-pages.yml?raw';
import manifestRaw from '../../public/manifest.webmanifest?raw';
import readmeMd from '../../README.md?raw';

describe('static hosting & GitHub Pages deployment configuration', () => {
  it('defines a GitHub Pages workflow that validates, builds, and deploys dist', () => {
    expect(workflowYaml).toContain('branches:\n      - main');
    expect(workflowYaml).toContain('pages: write');
    expect(workflowYaml).toContain('id-token: write');
    expect(workflowYaml).toContain('npm run typecheck');
    expect(workflowYaml).toContain('npm test');
    expect(workflowYaml).toContain('npm run build');
    expect(workflowYaml).toContain('actions/upload-pages-artifact@v3');
    expect(workflowYaml).toContain('path: dist');
    expect(workflowYaml).toContain('actions/deploy-pages@v4');
  });

  it('uses subpath-safe relative URLs in web manifest for GitHub Pages hosting', () => {
    const manifest = JSON.parse(manifestRaw) as {
      id: string;
      start_url: string;
      scope: string;
      icons: Array<{ src: string }>;
    };

    expect(manifest.id).toBe('./');
    expect(manifest.start_url).toBe('./');
    expect(manifest.scope).toBe('./');
    expect(manifest.icons.length).toBeGreaterThan(0);
    for (const icon of manifest.icons) {
      expect(icon.src.startsWith('./')).toBe(true);
    }
  });

  it('includes project README with user guide, comic support, setup, testing, and deployment guidance', () => {
    expect(readmeMd).toContain('素笺');
    expect(readmeMd).toContain('快速开始');
    expect(readmeMd).toContain('使用教程');
    expect(readmeMd).toContain('.cbz');
    expect(readmeMd).toContain('条漫滚动');
    expect(readmeMd).toContain('单页翻页');
    expect(readmeMd).toContain('npm run serve');
    expect(readmeMd).toContain('npm run dev');
    expect(readmeMd).toContain('npm run test:all');
    expect(readmeMd).toContain('deploy-pages.yml');
    expect(readmeMd).toContain('GitHub Pages');
  });
});

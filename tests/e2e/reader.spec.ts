import { test, expect } from '@playwright/test';
import {
  buildComplexRealWorldEpubSample,
  buildDrmEpubSample,
  buildEpub2Sample,
  buildEpub3Sample,
  buildFlatComicSample,
  buildMultiChapterComicSample,
  buildRichTableEpubSample,
} from '../fixtures/book-builders.js';

type FilePayload = Parameters<ReturnType<typeof test.info>['attach']>[1];
type UploadBuffer = NonNullable<FilePayload extends { body?: infer B } ? B : Uint8Array>;

function toUploadBuffer(data: ArrayBuffer | Uint8Array): UploadBuffer {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  const nodeBuffer = (globalThis as { Buffer?: { from: (b: Uint8Array) => UploadBuffer } }).Buffer;
  return nodeBuffer ? nodeBuffer.from(bytes) : (bytes as unknown as UploadBuffer);
}

function makeLongTxtBuffer(): UploadBuffer {
  const ch1Paras = Array.from(
    { length: 28 },
    (_, i) =>
      `第一章第${i + 1}段：清晨的微风拂过江南水乡的青石板路，河面上泛起细碎的金色波纹，远处传来悠扬的船歌与早市的喧闹声。`,
  ).join('\n');

  const ch2Paras = Array.from(
    { length: 24 },
    (_, i) =>
      `第二章第${i + 1}段：午后的阳光斜照在老书店的木质书架上，空气中弥漫着淡淡的纸张与墨香，翻书的声音清脆而宁静。`,
  ).join('\n');

  const ch3Paras = Array.from(
    { length: 18 },
    (_, i) =>
      `第三章第${i + 1}段：夜幕降临时，灯火次第亮起，远山如黛，晚风带来了淡淡的桂花香气，一天的旅程圆满落幕。`,
  ).join('\n');

  const fullText = [
    '这是一本用于端到端测试的中文长篇样本。',
    '',
    '第一章 江南晨雾',
    ch1Paras,
    '',
    '第二章 午后书店',
    ch2Paras,
    '',
    '第三章 暮色归途',
    ch3Paras,
  ].join('\n');

  return toUploadBuffer(new TextEncoder().encode(fullText));
}

async function disableAutoSampleSeeding(page: import('@playwright/test').Page): Promise<void> {
  await page.addInitScript(() => {
    window.localStorage.setItem('local-ebook-reader:samples-seeded:v1', '1');
  });
}

test.describe('本地 Web 电子书阅读器端到端验收', () => {
  test('完整闭环：导入 EPUB/TXT、滚动与分页阅读、目录/书签、主题与排版持久化、自动续读、排序与级联删除', async ({
    page,
  }) => {
    await disableAutoSampleSeeding(page);
    const epub2Buf = toUploadBuffer(await buildEpub2Sample());
    const epub3Buf = toUploadBuffer(await buildEpub3Sample());
    const txtBuf = makeLongTxtBuffer();

    await page.goto('/');

    // 1. 空书架展示
    await expect(page.getByTestId('empty-bookshelf')).toBeVisible();
    await expect(page.getByText('书架还是空的')).toBeVisible();

    // 书架页主题快捷切换
    await page.getByTestId('bookshelf-theme-toggle').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'sepia');
    await page.getByTestId('bookshelf-theme-toggle').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await page.getByTestId('bookshelf-theme-toggle').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');

    // 2. 批量导入 EPUB 2 + TXT
    await page.getByTestId('book-file-input').setInputFiles([
      {
        name: '山林旧事.epub',
        mimeType: 'application/epub+zip',
        buffer: epub2Buf,
      },
      {
        name: '江南手记.txt',
        mimeType: 'text/plain',
        buffer: txtBuf,
      },
    ]);

    const cards = page.getByTestId('book-card');
    const grid = page.getByTestId('book-grid');
    await expect(cards).toHaveCount(2);
    await expect(grid).toContainText('山林旧事');
    await expect(grid).toContainText('江南手记');

    // 再通过文件选择器导入 EPUB 3 验证多级目录和中文路径
    await page.getByTestId('book-file-input').setInputFiles([
      {
        name: '星河手记.epub',
        mimeType: 'application/epub+zip',
        buffer: epub3Buf,
      },
    ]);
    await expect(cards).toHaveCount(3);
    await expect(grid).toContainText('星河手记');

    // 3. 打开 EPUB 2《山林旧事》，切换到滚动模式验证正文、插图加载且 XSS 未执行
    await cards.filter({ hasText: '山林旧事' }).click();
    await expect(page.getByTestId('reader-page')).toBeVisible();
    await page.getByTestId('reader-mode-scroll').click();
    await expect(page.getByTestId('reader-book-title')).toHaveText('山林旧事');
    await expect(page.getByTestId('reader-article')).toContainText('山间薄雾缓缓散开');

    const xssTriggered = await page.evaluate(() => Boolean((window as { __xss?: boolean }).__xss));
    expect(xssTriggered).toBe(false);

    const imgSrc = await page.locator('article img').first().getAttribute('src');
    expect(imgSrc).toMatch(/^blob:/);

    // 验证滚动模式跨章切换（下一章 -> 上一章）
    await page.getByTestId('scroll-next-chapter').click();
    await expect(page.getByTestId('reader-chapter-title')).toContainText('第二章 远山钟声');
    await expect(page.getByTestId('reader-article')).toContainText('古寺传来沉静的钟声');

    await page.getByTestId('scroll-prev-chapter').click();
    await expect(page.getByTestId('reader-chapter-title')).toContainText('第一章 清晨雾起');

    // 返回书架，打开长篇 TXT《江南手记》测试滚动、分页、目录、书签与续读
    await page.getByTestId('reader-back-btn').click();
    await expect(page.getByTestId('book-grid')).toBeVisible();

    await cards.filter({ hasText: '江南手记' }).click();
    await expect(page.getByTestId('reader-book-title')).toHaveText('江南手记');

    // 4. 目录跳转：打开目录并跳转到「第一章 江南晨雾」
    await page.getByTestId('reader-toc-btn').click();
    await expect(page.getByTestId('toc-list')).toBeVisible();
    await page.getByTestId('toc-item').filter({ hasText: '第一章 江南晨雾' }).click();
    await expect(page.getByTestId('reader-chapter-title')).toHaveText('第一章 江南晨雾');

    // 滚动阅读并确认进度更新
    await page.getByTestId('scroll-viewport').evaluate((el) => {
      el.scrollTop = Math.floor((el.scrollHeight - el.clientHeight) * 0.5);
    });
    await page.waitForTimeout(450);
    await expect(page.getByTestId('reader-chapter-progress')).not.toHaveText('本章 0%');

    // 5. 添加书签
    await page.getByTestId('reader-quick-bookmark-btn').click();
    await expect(page.getByTestId('reader-quick-bookmark-btn')).toHaveClass(/is-active/);

    // 跳转到第三章，再通过书签面板回跳回第一章
    await page.getByTestId('reader-toc-btn').click();
    await page.getByTestId('toc-item').filter({ hasText: '第三章 暮色归途' }).click();
    await expect(page.getByTestId('reader-chapter-title')).toHaveText('第三章 暮色归途');

    await page.getByTestId('reader-bookmarks-btn').click();
    await expect(page.getByTestId('bookmark-item')).toHaveCount(1);
    await expect(page.getByTestId('bookmark-item').first()).toContainText('第一章 江南晨雾');
    await page.getByTestId('bookmark-item').first().click();
    await expect(page.getByTestId('reader-chapter-title')).toHaveText('第一章 江南晨雾');

    // 删除该书签
    await page.getByTestId('reader-bookmarks-btn').click();
    await page.getByTestId('bookmark-delete-btn').first().click();
    await expect(page.getByTestId('bookmarks-empty')).toBeVisible();
    await page.keyboard.press('Escape');

    // 6. 排版与护眼设置：切换分页模式 + 护眼米黄主题 + 衬线体 + 增大字号 + 宽版心
    await page.getByTestId('reader-settings-btn').click();
    await page.getByTestId('mode-paginated').click();
    await page.getByTestId('theme-sepia').click();
    await page.getByTestId('font-serif').click();
    await page.getByTestId('font-size-inc').click();
    await page.getByTestId('font-size-inc').click();
    await page.getByTestId('width-640').click();
    await page.keyboard.press('Escape');

    await expect(page.getByTestId('paged-viewport')).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'sepia');

    // 键盘翻页与点击翻页验证
    const beforePageText = await page.getByTestId('reader-chapter-progress').textContent();
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(400);
    const afterKeyText = await page.getByTestId('reader-chapter-progress').textContent();
    expect(afterKeyText).not.toBe(beforePageText);

    // 点击左侧按钮回翻一页，再点击右侧按钮翻下一页
    await page.getByTestId('paged-prev-btn').click();
    await page.waitForTimeout(200);
    await page.getByTestId('paged-next-btn').click();
    await page.waitForTimeout(450);

    const savedStatusBeforeReload = await page.getByTestId('reader-chapter-progress').textContent();
    const savedTotalBeforeReload = await page.getByTestId('reader-total-progress').textContent();

    // 7. 刷新页面，验证自动续读与排版/主题设置全部恢复
    await page.reload();
    await expect(page.getByTestId('reader-page')).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'sepia');
    await expect(page.getByTestId('paged-viewport')).toBeVisible();
    await expect(page.getByTestId('reader-chapter-title')).toHaveText('第一章 江南晨雾');
    await expect(page.getByTestId('reader-chapter-progress')).toHaveText(savedStatusBeforeReload!);
    await expect(page.getByTestId('reader-total-progress')).toHaveText(savedTotalBeforeReload!);

    // 8. 返回书架，验证最近阅读排序（《江南手记》排在第一位）与进度更新
    await page.getByTestId('reader-back-btn').click();
    await expect(page.getByTestId('book-grid')).toBeVisible();
    const firstCard = page.getByTestId('book-card').first();
    await expect(firstCard).toContainText('江南手记');
    await expect(firstCard.getByTestId('book-progress-label')).toContainText('已读');

    // 9. 移除书籍：先点取消，再确认移除
    await firstCard.getByTestId('book-delete-btn').click();
    await page.getByTestId('confirm-cancel').click();
    await expect(page.getByTestId('book-card')).toHaveCount(3);

    await firstCard.getByTestId('book-delete-btn').click();
    await page.getByTestId('confirm-ok').click();
    await expect(page.getByTestId('book-card')).toHaveCount(2);
    await expect(page.getByTestId('book-grid')).not.toContainText('江南手记');

    // 刷新页面确认数据已持久化删除
    await page.reload();
    await expect(page.getByTestId('book-card')).toHaveCount(2);

    // 10. 访问不存在的 bookId 应自动友好回跳书架
    await page.goto('/#/read/non-existent-id');
    await expect(page.getByTestId('book-grid')).toBeVisible();
  });

  test('异常与交互边界：DRM 加密 EPUB 友好拒绝、分页左右区域点击与中间切换沉浸栏', async ({
    page,
  }) => {
    await disableAutoSampleSeeding(page);
    const drmBuf = toUploadBuffer(await buildDrmEpubSample());
    const txtBuf = makeLongTxtBuffer();

    await page.goto('/');
    await page.getByTestId('book-file-input').setInputFiles([
      {
        name: '加密图书.epub',
        mimeType: 'application/epub+zip',
        buffer: drmBuf,
      },
      {
        name: '可读样本.txt',
        mimeType: 'text/plain',
        buffer: txtBuf,
      },
    ]);

    await expect(page.getByRole('alert')).toContainText('暂不支持受 DRM 加密保护的电子书');
    await expect(page.getByTestId('book-card')).toHaveCount(1);
    await expect(page.getByTestId('book-grid')).toContainText('可读样本');

    // 进入阅读页切换到分页模式，验证点击左右 30% 翻页和中间 40% 切换沉浸模式
    await page.getByTestId('book-card').first().click();
    await page.getByTestId('reader-toc-btn').click();
    await page.getByTestId('toc-item').filter({ hasText: '第一章 江南晨雾' }).click();

    await page.getByTestId('reader-settings-btn').click();
    await page.getByTestId('mode-paginated').click();
    await page.keyboard.press('Escape');

    const viewport = page.getByTestId('paged-viewport');
    await expect(viewport).toBeVisible();
    const box = await viewport.boundingBox();
    expect(box).not.toBeNull();

    // 点击中间区域隐藏工具栏，再点击一次恢复
    await page.mouse.click(box!.x + box!.width * 0.5, box!.y + box!.height * 0.5);
    await expect(page.getByTestId('reader-page')).toHaveClass(/is-chrome-hidden/);
    await page.mouse.click(box!.x + box!.width * 0.5, box!.y + box!.height * 0.5);
    await expect(page.getByTestId('reader-page')).not.toHaveClass(/is-chrome-hidden/);

    // 点击右侧 30% 区域翻到下一页
    const initialPageStatus = await page.getByTestId('reader-chapter-progress').textContent();
    await page.mouse.click(box!.x + box!.width * 0.85, box!.y + box!.height * 0.5);
    await expect(page.getByTestId('reader-chapter-progress')).not.toHaveText(initialPageStatus!);

    // 点击左侧 30% 区域翻回上一页
    await page.mouse.click(box!.x + box!.width * 0.15, box!.y + box!.height * 0.5);
    await expect(page.getByTestId('reader-chapter-progress')).toHaveText(initialPageStatus!);

    // 分页模式鼠标滚轮向下翻到下一页，冷却后向上翻回上一页
    await page.mouse.move(box!.x + box!.width * 0.5, box!.y + box!.height * 0.5);
    await page.mouse.wheel(0, 120);
    await expect(page.getByTestId('reader-chapter-progress')).not.toHaveText(initialPageStatus!);
    await page.waitForTimeout(300);
    await page.mouse.wheel(0, -120);
    await expect(page.getByTestId('reader-chapter-progress')).toHaveText(initialPageStatus!);
  });

  test('数据备份与恢复：导出 JSON、清库重导后按书籍指纹自动还原进度/书签/主题', async ({
    page,
  }) => {
    await disableAutoSampleSeeding(page);
    // 记录最近一次下载的 JSON Blob 文本，同时保持真实浏览器下载行为
    await page.addInitScript(() => {
      const origCreate = URL.createObjectURL.bind(URL);
      URL.createObjectURL = (obj: Blob | MediaSource) => {
        if (obj instanceof Blob && obj.type.includes('application/json')) {
          void obj.text().then((txt) => {
            (window as unknown as { __lastBackupJson?: string }).__lastBackupJson = txt;
          });
        }
        return origCreate(obj);
      };
    });

    const txtBuf = makeLongTxtBuffer();
    await page.goto('/');

    // 1. 导入书籍并产生阅读进度、书签和自定义主题/字号
    await page.getByTestId('book-file-input').setInputFiles([
      {
        name: '江南手记.txt',
        mimeType: 'text/plain',
        buffer: txtBuf,
      },
    ]);
    await expect(page.getByTestId('book-card')).toHaveCount(1);

    await page.getByTestId('book-card').first().click();
    await expect(page.getByTestId('reader-page')).toBeVisible();
    await page.getByTestId('reader-mode-scroll').click();

    // 跳转到第二章并添加书签、切换为夜间主题
    await page.getByTestId('reader-toc-btn').click();
    await page.getByTestId('toc-item').filter({ hasText: '第二章 午后书店' }).click();
    await expect(page.getByTestId('reader-chapter-title')).toHaveText('第二章 午后书店');

    await page.getByTestId('reader-quick-bookmark-btn').click();
    await expect(page.getByTestId('reader-quick-bookmark-btn')).toContainText('已加签');

    await page.getByTestId('reader-settings-btn').click();
    await page.getByTestId('theme-dark').click();
    await page.keyboard.press('Escape');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

    // 返回书架并打开备份弹窗导出 JSON
    await page.getByTestId('reader-back-btn').click();
    await expect(page.getByTestId('book-grid')).toBeVisible();

    await page.getByTestId('bookshelf-backup-btn').click();
    await expect(page.getByTestId('backup-modal')).toBeVisible();
    await expect(page.getByTestId('backup-summary')).toContainText('1');

    const downloadPromise = page.waitForEvent('download');
    await page.getByTestId('backup-export-btn').click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/^sujian-backup-\d{4}-\d{2}-\d{2}\.json$/);

    await page.waitForFunction(
      () => Boolean((window as unknown as { __lastBackupJson?: string }).__lastBackupJson),
    );
    const exportedJson = await page.evaluate(
      () => (window as unknown as { __lastBackupJson?: string }).__lastBackupJson ?? '',
    );
    expect(exportedJson).toContain('"app": "local-ebook-reader"');
    expect(exportedJson).toContain('江南手记');

    await page.getByTestId('backup-modal-close').click();

    // 2. 模拟清空数据：移除书籍、切回日间主题，再重新导入同一本原文件（生成全新 bookId）
    await page.getByTestId('book-delete-btn').first().click();
    await page.getByTestId('confirm-ok').click();
    await expect(page.getByTestId('empty-bookshelf')).toBeVisible();

    await page.getByTestId('bookshelf-theme-toggle').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');

    await page.getByTestId('book-file-input').setInputFiles([
      {
        name: '江南手记.txt',
        mimeType: 'text/plain',
        buffer: txtBuf,
      },
    ]);
    await expect(page.getByTestId('book-progress-label').first()).toHaveText('未开始阅读');

    // 3. 通过备份弹窗先测试非法 JSON 错误拦截，再导入刚才导出的合法备份
    await page.getByTestId('bookshelf-backup-btn').click();
    await page.getByTestId('backup-restore-input').setInputFiles([
      {
        name: 'broken.json',
        mimeType: 'application/json',
        buffer: toUploadBuffer(new TextEncoder().encode('{bad json')),
      },
    ]);
    await expect(page.getByTestId('backup-restore-result')).toContainText('有效的 JSON 格式');

    await page.getByTestId('backup-restore-input').setInputFiles([
      {
        name: 'sujian-backup.json',
        mimeType: 'application/json',
        buffer: toUploadBuffer(new TextEncoder().encode(exportedJson)),
      },
    ]);
    await expect(page.getByTestId('backup-restore-result')).toContainText('匹配 1 本书');
    await expect(page.getByTestId('backup-restore-result')).toContainText('新增 1 条书签');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

    await page.getByTestId('backup-modal-close').click();
    await expect(page.getByTestId('book-progress-label').first()).toContainText('已读');

    // 4. 点开书籍确认续读到第二章且书签已完整还原
    await page.getByTestId('book-card').first().click();
    await expect(page.getByTestId('reader-chapter-title')).toHaveText('第二章 午后书店');
    await page.getByTestId('reader-bookmarks-btn').click();
    await expect(page.getByTestId('bookmark-item')).toHaveCount(1);
    await expect(page.getByTestId('bookmark-item').first()).toContainText('第二章 午后书店');
  });

  test('真实复杂 EPUB 渲染体检与 PWA Manifest / 图标 / theme-color 验证', async ({
    page,
    request,
  }) => {
    await disableAutoSampleSeeding(page);
    const complexEpubBuf = toUploadBuffer(await buildComplexRealWorldEpubSample());

    await page.goto('/');

    // 1. 校验 PWA manifest 与全部声明图标可正常访问，且未触发安装事件时安装按钮处于隐藏状态
    await expect(page.getByTestId('bookshelf-install-pwa-btn')).toBeHidden();
    const manifestHref = await page.locator('link[rel="manifest"]').getAttribute('href');
    expect(manifestHref).toBe('./manifest.webmanifest');

    const manifestResp = await request.get('/manifest.webmanifest');
    expect(manifestResp.status()).toBe(200);
    const manifest = (await manifestResp.json()) as {
      name: string;
      display: string;
      icons: Array<{ src: string; sizes: string }>;
    };
    expect(manifest.display).toBe('standalone');
    expect(manifest.icons.length).toBeGreaterThanOrEqual(3);

    for (const icon of manifest.icons) {
      const iconUrl = icon.src.replace(/^\.\//, '/');
      const iconResp = await request.get(iconUrl);
      expect(iconResp.status()).toBe(200);
    }

    // 校验社交分享 OG 封面与元数据
    await expect(page.locator('meta[property="og:image"]')).toHaveAttribute(
      'content',
      /og-cover\.png$/,
    );
    const ogResp = await request.get('/og-cover.png');
    expect(ogResp.status()).toBe(200);

    // 主题切换同步 <meta name="theme-color">
    await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#f7f7f4');
    await page.getByTestId('bookshelf-theme-toggle').click();
    await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#f1ece1');
    await page.getByTestId('bookshelf-theme-toggle').click();
    await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#111213');

    // 2. 导入复杂真实 EPUB 验证封面提取、SVG 插图渲染、自闭合 XHTML 锚点与跨章脚注
    await page.getByTestId('book-file-input').setInputFiles([
      {
        name: '复杂排版实测卷.epub',
        mimeType: 'application/epub+zip',
        buffer: complexEpubBuf,
      },
    ]);
    await expect(page.getByTestId('book-card')).toHaveCount(1);
    await expect(page.getByTestId('book-grid')).toContainText('复杂排版实测卷');

    await page.getByTestId('book-card').first().click();
    await expect(page.getByTestId('reader-page')).toBeVisible();
    await page.getByTestId('reader-mode-scroll').click();

    // 封面页 SVG <image> 具备正常非零渲染尺寸
    const svgImageBox = await page.locator('.reader-article svg image').boundingBox();
    expect(svgImageBox).not.toBeNull();
    expect(svgImageBox!.width).toBeGreaterThan(20);
    expect(svgImageBox!.height).toBeGreaterThan(20);

    // 通过目录跳到第一章，验证自闭合 <a id="after-self-close" /> 后面的正文不是 <a> 的子元素
    await page.getByTestId('reader-toc-btn').click();
    await page.getByTestId('toc-item').filter({ hasText: '第一章 自闭合与插图' }).click();
    await expect(page.getByTestId('reader-chapter-title')).toHaveText('第一章 自闭合与插图');

    const isInsideLink = await page.locator('.reader-article p.normal-para').evaluate((el) =>
      Boolean(el.closest('a')),
    );
    expect(isInsideLink).toBe(false);

    // 点击跨章脚注链接跳转至注释附录，再点击返回正文
    await page.locator('.reader-article a[data-epub-href="2#fn1"]').click();
    await expect(page.getByTestId('reader-chapter-title')).toHaveText('注释附录');
    await expect(page.getByTestId('reader-article')).toContainText('这是跨章脚注正文内容');
    await page.locator('.reader-article a[data-epub-href="1#after-self-close"]').click();
    await expect(page.getByTestId('reader-chapter-title')).toHaveText('第一章 自闭合与插图');
  });

  test('漫画导入与阅读全链路：CBZ/ZIP 导入、书架筛选、条漫与单页 RTL 翻页、目录跳话、书签与刷新恢复', async ({
    page,
  }) => {
    await disableAutoSampleSeeding(page);
    const multiComicBuf = toUploadBuffer(await buildMultiChapterComicSample());
    const flatComicBuf = toUploadBuffer(await buildFlatComicSample());
    const txtBuf = makeLongTxtBuffer();

    await page.goto('/');
    await page.getByTestId('book-file-input').setInputFiles([
      {
        name: 'wind-journey.cbz',
        mimeType: 'application/vnd.comicbook+zip',
        buffer: multiComicBuf,
      },
      {
        name: '短篇合集.zip',
        mimeType: 'application/zip',
        buffer: flatComicBuf,
      },
      {
        name: '江南手记.txt',
        mimeType: 'text/plain',
        buffer: txtBuf,
      },
    ]);

    await expect(page.getByTestId('book-card')).toHaveCount(3);

    // 书架筛选：切换到「漫画」只显示 2 本漫画，切换到「电子书」只显示 1 本电子书
    await page.getByTestId('bookshelf-filter-comic').click();
    await expect(page.getByTestId('book-card')).toHaveCount(2);
    await expect(page.getByTestId('book-grid')).toContainText('风之旅人 · 初遇荒漠');
    await expect(page.getByTestId('book-grid')).toContainText('短篇合集');

    await page.getByTestId('bookshelf-filter-ebook').click();
    await expect(page.getByTestId('book-card')).toHaveCount(1);
    await expect(page.getByTestId('book-grid')).toContainText('江南手记');

    await page.getByTestId('bookshelf-filter-comic').click();

    // 打开多话漫画《风之旅人 · 初遇荒漠》
    await page.getByTestId('book-card').filter({ hasText: '风之旅人 · 初遇荒漠' }).click();
    await expect(page.getByTestId('reader-page')).toBeVisible();
    await expect(page.getByTestId('comic-strip-container')).toBeVisible();
    await expect(page.getByTestId('reader-chapter-title')).toHaveText('第1话');
    await expect(page.getByTestId('reader-chapter-progress')).toHaveText('第 1 / 2 页');

    // 验证条漫图片真实加载完成
    const firstComicImg = page.getByTestId('comic-page-img').first();
    await expect(firstComicImg).toHaveJSProperty('complete', true);
    const naturalWidth = await firstComicImg.evaluate((el: HTMLImageElement) => el.naturalWidth);
    expect(naturalWidth).toBeGreaterThan(0);

    // 通过目录跳转到第2话（共 3 页）
    await page.getByTestId('reader-toc-btn').click();
    await page.getByTestId('toc-item').filter({ hasText: '第2话' }).click();
    await expect(page.getByTestId('reader-chapter-title')).toHaveText('第2话');
    await expect(page.getByTestId('reader-chapter-progress')).toHaveText('第 1 / 3 页');

    // 打开漫画阅读设置：切换单页模式 + 日漫从右到左（RTL）+ 适应屏幕
    await page.getByTestId('reader-settings-btn').click();
    await expect(page.getByTestId('comic-mode-single')).toBeVisible();
    await page.getByTestId('comic-mode-single').click();
    await page.getByTestId('comic-dir-rtl').click();
    await page.getByTestId('comic-fit-contain').click();
    await page.keyboard.press('Escape');

    await expect(page.getByTestId('comic-single-viewport')).toBeVisible();
    await expect(page.getByTestId('comic-single-viewport')).toHaveAttribute('data-direction', 'rtl');

    // RTL 模式下：点击左侧热区 / 按左方向键应翻到下一页
    await page.getByTestId('comic-tap-left').click();
    await expect(page.getByTestId('reader-chapter-progress')).toHaveText('第 2 / 3 页');

    await page.keyboard.press('ArrowLeft');
    await expect(page.getByTestId('reader-chapter-progress')).toHaveText('第 3 / 3 页');

    // 单页模式支持鼠标滚轮向上回翻上一页、冷却后向下翻回下一页
    const comicBox = await page.getByTestId('comic-single-viewport').boundingBox();
    expect(comicBox).not.toBeNull();
    await page.mouse.move(comicBox!.x + comicBox!.width / 2, comicBox!.y + comicBox!.height / 2);
    await page.mouse.wheel(0, -120);
    await expect(page.getByTestId('reader-chapter-progress')).toHaveText('第 2 / 3 页');
    await page.waitForTimeout(300);
    await page.mouse.wheel(0, 120);
    await expect(page.getByTestId('reader-chapter-progress')).toHaveText('第 3 / 3 页');

    // 点击中间区域切换顶底栏显隐
    await page.getByTestId('comic-tap-center').click();
    await expect(page.getByTestId('reader-page')).toHaveClass(/is-chrome-hidden/);
    await page.getByTestId('comic-tap-center').click();
    await expect(page.getByTestId('reader-page')).not.toHaveClass(/is-chrome-hidden/);

    // 添加漫画书签
    await page.getByTestId('reader-quick-bookmark-btn').click();
    await page.getByTestId('reader-bookmarks-btn').click();
    await expect(page.getByTestId('bookmark-item')).toHaveCount(1);
    await expect(page.getByTestId('bookmark-item').first()).toContainText('第 3 页');
    await page.keyboard.press('Escape');

    // 刷新页面，验证话数、页码、单页 RTL 设置全部恢复
    await page.waitForTimeout(400);
    await page.reload();
    await expect(page.getByTestId('comic-single-viewport')).toBeVisible();
    await expect(page.getByTestId('reader-chapter-title')).toHaveText('第2话');
    await expect(page.getByTestId('reader-chapter-progress')).toHaveText('第 3 / 3 页');

    // 返回书架验证进度已记录
    await page.getByTestId('reader-back-btn').click();
    await expect(page.getByTestId('book-grid')).toBeVisible();
    const comicCard = page.getByTestId('book-card').filter({ hasText: '风之旅人 · 初遇荒漠' });
    await expect(comicCard.getByTestId('book-progress-label')).toContainText('已读');
  });

  test('阅读页底部可拖动进度条：电子书跨章定位/预览气泡/上下章切换、分页拖动及漫画进度拖动', async ({
    page,
  }) => {
    await disableAutoSampleSeeding(page);
    const txtBuf = makeLongTxtBuffer();
    const multiComicBuf = toUploadBuffer(await buildMultiChapterComicSample());

    await page.goto('/');
    await page.getByTestId('book-file-input').setInputFiles([
      {
        name: '江南手记.txt',
        mimeType: 'text/plain',
        buffer: txtBuf,
      },
      {
        name: 'wind-journey.cbz',
        mimeType: 'application/vnd.comicbook+zip',
        buffer: multiComicBuf,
      },
    ]);
    await expect(page.getByTestId('book-card')).toHaveCount(2);

    // 1. 打开长篇 TXT，测试底部进度条拖动预览与跨章跳转
    await page.getByTestId('book-card').filter({ hasText: '江南手记' }).click();
    await expect(page.getByTestId('reader-page')).toBeVisible();

    const slider = page.getByTestId('reader-progress-slider');
    const preview = page.getByTestId('reader-progress-preview');
    await expect(slider).toBeEnabled();
    await expect(page.getByTestId('progress-prev-chapter')).toBeDisabled();
    await expect(page.getByTestId('progress-next-chapter')).toBeEnabled();

    // 模拟拖动到 85%（第三章 暮色归途）：先触发 input 验证悬浮预览气泡，再触发 change 确认跳转
    await slider.evaluate((el: HTMLInputElement) => {
      el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      el.value = '850';
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await expect(preview).toBeVisible();
    await expect(preview).toContainText('第三章 暮色归途');
    await expect(preview).toContainText('85.0%');

    await slider.evaluate((el: HTMLInputElement) => {
      el.dispatchEvent(new Event('change', { bubbles: true }));
      el.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
    });
    await expect(preview).toBeHidden();
    await expect(page.getByTestId('reader-chapter-title')).toHaveText('第三章 暮色归途');
    await expect(page.getByTestId('reader-total-progress')).toContainText('85.');

    // 使用进度条左侧上一章快捷按钮回到第二章
    await page.getByTestId('progress-prev-chapter').click();
    await expect(page.getByTestId('reader-chapter-title')).toHaveText('第二章 午后书店');

    // 切换到分页模式并拖动滑块定位到第一章，刷新页面确认进度已持久化
    await page.getByTestId('reader-settings-btn').click();
    await page.getByTestId('mode-paginated').click();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('paged-viewport')).toBeVisible();

    await slider.evaluate((el: HTMLInputElement) => {
      el.value = '200';
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await expect(page.getByTestId('reader-chapter-title')).toHaveText('第一章 江南晨雾');
    await page.waitForTimeout(400);

    await page.reload();
    await expect(page.getByTestId('reader-chapter-title')).toHaveText('第一章 江南晨雾');
    const persistedSliderVal = Number(await page.getByTestId('reader-progress-slider').inputValue());
    expect(persistedSliderVal).toBeGreaterThan(50);

    // 2. 返回书架打开多话漫画，验证漫画底部进度条预览页码与跨话拖动
    await page.getByTestId('reader-back-btn').click();
    await page.getByTestId('book-card').filter({ hasText: '风之旅人 · 初遇荒漠' }).click();
    await expect(page.getByTestId('comic-strip-container')).toBeVisible();

    const comicSlider = page.getByTestId('reader-progress-slider');
    await comicSlider.evaluate((el: HTMLInputElement) => {
      el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      el.value = '1000';
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await expect(page.getByTestId('reader-progress-preview')).toContainText('第10话');
    await expect(page.getByTestId('reader-progress-preview')).toContainText('第 2 / 2 页');

    await comicSlider.evaluate((el: HTMLInputElement) => {
      el.dispatchEvent(new Event('change', { bubbles: true }));
      el.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
    });
    await expect(page.getByTestId('reader-chapter-title')).toHaveText('第10话');
    await expect(page.getByTestId('reader-chapter-progress')).toHaveText('第 2 / 2 页');
  });

  test('书架搜索、排序持久化与重复导入处理（跳过 / 替换保留进度 / 保留两份 / 批量同处理）', async ({
    page,
  }) => {
    await disableAutoSampleSeeding(page);
    const epub2Buf = toUploadBuffer(await buildEpub2Sample());
    const txtBuf = makeLongTxtBuffer();
    const multiComicBuf = toUploadBuffer(await buildMultiChapterComicSample());

    await page.goto('/');
    await page.getByTestId('book-file-input').setInputFiles([
      {
        name: '山林旧事.epub',
        mimeType: 'application/epub+zip',
        buffer: epub2Buf,
      },
      {
        name: '江南手记.txt',
        mimeType: 'text/plain',
        buffer: txtBuf,
      },
      {
        name: 'wind-journey.cbz',
        mimeType: 'application/vnd.comicbook+zip',
        buffer: multiComicBuf,
      },
    ]);
    await expect(page.getByTestId('book-card')).toHaveCount(3);

    // 给《江南手记》制造较高的阅读进度并添加书签，后续测试按进度排序与替换保留进度
    await page.getByTestId('book-card').filter({ hasText: '江南手记' }).click();
    await page.getByTestId('reader-toc-btn').click();
    await page.getByTestId('toc-item').filter({ hasText: '第三章 暮色归途' }).click();
    await page.getByTestId('reader-quick-bookmark-btn').click();
    await page.waitForTimeout(350);
    await page.getByTestId('reader-back-btn').click();
    await expect(page.getByTestId('book-card')).toHaveCount(3);

    // 1. 书架搜索：按作者搜索、按书名搜索、无匹配空态与清除搜索
    const searchInput = page.getByTestId('bookshelf-search-input');
    await searchInput.fill('林深');
    await expect(page.getByTestId('book-card')).toHaveCount(1);
    await expect(page.getByTestId('book-card').first()).toContainText('山林旧事');
    await expect(searchInput).toBeFocused();

    await searchInput.fill('不存在的书名关键字');
    await expect(page.getByTestId('empty-search-bookshelf')).toBeVisible();
    await page.getByTestId('clear-search-btn').click();
    await expect(page.getByTestId('book-card')).toHaveCount(3);

    // 2. 书架排序切换与持久化
    const sortSelect = page.getByTestId('bookshelf-sort-select');
    await sortSelect.selectOption('progress');
    await expect(page.getByTestId('book-card').first()).toContainText('江南手记');

    await sortSelect.selectOption('addedAt');
    await expect(page.getByTestId('book-card').first()).toContainText('风之旅人 · 初遇荒漠');

    await sortSelect.selectOption('title');
    await page.reload();
    await expect(page.getByTestId('bookshelf-sort-select')).toHaveValue('title');

    // 3. 重复导入：跳过
    await page.getByTestId('book-file-input').setInputFiles([
      {
        name: '江南手记-重命名副本.txt',
        mimeType: 'text/plain',
        buffer: txtBuf,
      },
    ]);
    await expect(page.getByTestId('duplicate-modal')).toBeVisible();
    await expect(page.getByTestId('duplicate-modal')).toContainText('江南手记');
    await page.getByTestId('duplicate-skip').click();
    await expect(page.getByTestId('duplicate-modal')).toBeHidden();
    await expect(page.getByTestId('book-card')).toHaveCount(3);

    // 4. 重复导入：替换原文件（必须保留原阅读进度和书签）
    await page.getByTestId('book-file-input').setInputFiles([
      {
        name: '江南手记.txt',
        mimeType: 'text/plain',
        buffer: txtBuf,
      },
    ]);
    await expect(page.getByTestId('duplicate-modal')).toBeVisible();
    await page.getByTestId('duplicate-replace').click();
    await expect(page.getByTestId('duplicate-modal')).toBeHidden();
    await expect(page.getByTestId('book-card')).toHaveCount(3);

    await page.getByTestId('book-card').filter({ hasText: '江南手记' }).click();
    await expect(page.getByTestId('reader-chapter-title')).toHaveText('第三章 暮色归途');
    await page.getByTestId('reader-bookmarks-btn').click();
    await expect(page.getByTestId('bookmark-item')).toHaveCount(1);
    await page.keyboard.press('Escape');
    await page.getByTestId('reader-back-btn').click();

    // 5. 重复导入：保留两份
    await page.getByTestId('book-file-input').setInputFiles([
      {
        name: '山林旧事.epub',
        mimeType: 'application/epub+zip',
        buffer: epub2Buf,
      },
    ]);
    await expect(page.getByTestId('duplicate-modal')).toBeVisible();
    await page.getByTestId('duplicate-keep').click();
    await expect(page.getByTestId('book-card')).toHaveCount(4);

    // 6. 批量重复导入并勾选「对本次其余重复书籍应用相同处理」
    await page.getByTestId('book-file-input').setInputFiles([
      {
        name: '山林旧事.epub',
        mimeType: 'application/epub+zip',
        buffer: epub2Buf,
      },
      {
        name: 'wind-journey.cbz',
        mimeType: 'application/vnd.comicbook+zip',
        buffer: multiComicBuf,
      },
    ]);
    await expect(page.getByTestId('duplicate-modal')).toBeVisible();
    await page.getByTestId('duplicate-apply-all').check();
    await page.getByTestId('duplicate-skip').click();
    await expect(page.getByTestId('duplicate-modal')).toBeHidden();
    await expect(page.getByTestId('book-card')).toHaveCount(4);
  });

  test('开箱体验样本与「一笺一读」轻笺卡片全链路：默认轻笺、翻卡计数、导出 PNG、跨章预览与样本生命周期', async ({
    page,
  }) => {
    // 1. 全新访客直接打开首页，无需准备本地文件即展示 2 本原创体验样本
    await page.goto('/');
    const cards = page.getByTestId('book-card');
    await expect(cards).toHaveCount(2);
    await expect(page.getByTestId('book-grid')).toContainText('窗边三刻');
    await expect(page.getByTestId('book-grid')).toContainText('山风散步');

    // 2. 点开《窗边三刻》，验证新用户默认进入轻笺卡片模式
    await cards.filter({ hasText: '窗边三刻' }).click();
    await expect(page.getByTestId('card-viewport')).toBeVisible();
    await expect(page.getByTestId('reader-mode-cards')).toHaveClass(/is-active/);
    await expect(page.getByTestId('card-counter')).toContainText('NO. 01 /');
    await expect(page.getByTestId('daily-reading-counter')).toContainText('今日轻读 1 / 10 笺');

    // 3. 翻卡（按钮 + 键盘 + 鼠标滚轮）并验证今日轻读计数去重递增
    await page.getByTestId('card-next-btn').click();
    await expect(page.getByTestId('card-counter')).toContainText('NO. 02 /');
    await expect(page.getByTestId('daily-reading-counter')).toContainText('今日轻读 2 / 10 笺');

    // 回翻第 1 张不应重复增加计数
    await page.keyboard.press('ArrowLeft');
    await expect(page.getByTestId('card-counter')).toContainText('NO. 01 /');
    await expect(page.getByTestId('daily-reading-counter')).toContainText('今日轻读 2 / 10 笺');

    // 轻笺模式鼠标滚轮向下翻下一笺，等待冷却后向上翻回上一笺
    const cardBox = await page.getByTestId('card-viewport').boundingBox();
    expect(cardBox).not.toBeNull();
    await page.mouse.move(cardBox!.x + cardBox!.width / 2, cardBox!.y + cardBox!.height / 2);
    await page.mouse.wheel(0, 120);
    await expect(page.getByTestId('card-counter')).toContainText('NO. 02 /');
    await page.waitForTimeout(300);
    await page.mouse.wheel(0, -120);
    await expect(page.getByTestId('card-counter')).toContainText('NO. 01 /');

    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await expect(page.getByTestId('daily-reading-counter')).toContainText('今日轻读 3 / 10 笺');

    // 4. 点击「保存卡片」验证导出画册风 PNG 文件
    const downloadPromise = page.waitForEvent('download');
    await page.getByTestId('card-export-btn').click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/^sujian-窗边三刻-no\d+\.png$/);

    // 5. 拖动底部进度条至未访问的第三章：预览气泡回退显示「本章 XX%」，松手后跳章显示精确「第 X / N 笺」
    const slider = page.getByTestId('reader-progress-slider');
    await slider.evaluate((el: HTMLInputElement) => {
      el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      el.value = '900';
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await expect(page.getByTestId('reader-progress-preview')).toContainText('第三刻 · 晚风与灯火');
    await expect(page.getByTestId('reader-progress-preview')).toContainText('本章');

    await slider.evaluate((el: HTMLInputElement) => {
      el.dispatchEvent(new Event('change', { bubbles: true }));
      el.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
    });
    await expect(page.getByTestId('reader-chapter-title')).toHaveText('第三刻 · 晚风与灯火');
    await expect(page.getByTestId('reader-chapter-progress')).toContainText('笺');

    // 6. 顶栏三态模式互切：轻笺 -> 滚动 -> 分页 -> 轻笺，刷新页面保持模式与章节
    await page.getByTestId('reader-mode-scroll').click();
    await expect(page.getByTestId('scroll-viewport')).toBeVisible();
    await page.getByTestId('reader-mode-paginated').click();
    await expect(page.getByTestId('paged-viewport')).toBeVisible();
    await page.getByTestId('reader-mode-cards').click();
    await expect(page.getByTestId('card-viewport')).toBeVisible();

    await page.waitForTimeout(350);
    await page.reload();
    await expect(page.getByTestId('card-viewport')).toBeVisible();
    await expect(page.getByTestId('reader-chapter-title')).toHaveText('第三刻 · 晚风与灯火');

    // 7. 返回书架打开内置漫画样本《山风散步》，验证 6 页 Canvas 生成插画真实可渲染
    await page.getByTestId('reader-back-btn').click();
    await page.getByTestId('book-card').filter({ hasText: '山风散步' }).click();
    await expect(page.getByTestId('comic-strip-container')).toBeVisible();
    const sampleComicImg = page.getByTestId('comic-page-img').first();
    await expect(sampleComicImg).toHaveJSProperty('complete', true);
    const w = await sampleComicImg.evaluate((el: HTMLImageElement) => el.naturalWidth);
    expect(w).toBeGreaterThan(100);

    // 8. 返回书架删除全部 2 本样本，刷新后不强制复生；点击「载入体验样本」可一键恢复
    await page.getByTestId('reader-back-btn').click();
    for (let i = 0; i < 2; i++) {
      await page.getByTestId('book-delete-btn').first().click();
      await page.getByTestId('confirm-ok').click();
    }
    await expect(page.getByTestId('empty-bookshelf')).toBeVisible();

    await page.reload();
    await expect(page.getByTestId('empty-bookshelf')).toBeVisible();

    await page.getByTestId('empty-load-samples-btn').click();
    await expect(page.getByTestId('book-card')).toHaveCount(2);
  });

  test('轻笺模式复杂排版卡片保护：表格/代码块隐藏导出按钮并支持一键切至滚动查看', async ({
    page,
  }) => {
    await disableAutoSampleSeeding(page);
    const richEpubBuf = toUploadBuffer(await buildRichTableEpubSample());

    await page.goto('/');
    await page.getByTestId('book-file-input').setInputFiles([
      {
        name: '表格与代码样本.epub',
        mimeType: 'application/epub+zip',
        buffer: richEpubBuf,
      },
    ]);
    await page.getByTestId('book-card').first().click();
    await expect(page.getByTestId('card-viewport')).toBeVisible();
    // 第一张是普通文本卡，应可见保存卡片按钮
    await expect(page.getByTestId('card-export-btn')).toBeVisible();

    // 翻到下一张表格 rich 卡片：隐藏保存卡片按钮、显示切至滚动按钮并可一键切换
    await page.getByTestId('card-next-btn').click();
    await expect(page.getByTestId('card-export-btn')).toHaveCount(0);
    await expect(page.getByTestId('card-switch-scroll-btn')).toBeVisible();
    await page.getByTestId('card-switch-scroll-btn').click();
    await expect(page.getByTestId('scroll-viewport')).toBeVisible();
    await expect(page.getByTestId('reader-article')).toContainText('3:4 画册留白');
  });
});

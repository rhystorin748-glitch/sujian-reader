import { test, expect } from '@playwright/test';
import {
  buildDrmEpubSample,
  buildEpub2Sample,
  buildEpub3Sample,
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

test.describe('本地 Web 电子书阅读器端到端验收', () => {
  test('完整闭环：导入 EPUB/TXT、滚动与分页阅读、目录/书签、主题与排版持久化、自动续读、排序与级联删除', async ({
    page,
  }) => {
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

    // 3. 打开 EPUB 2《山林旧事》，验证正文、插图加载且 XSS 未执行
    await cards.filter({ hasText: '山林旧事' }).click();
    await expect(page.getByTestId('reader-page')).toBeVisible();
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
  });
});

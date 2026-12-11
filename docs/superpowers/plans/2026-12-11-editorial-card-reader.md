# 素笺「画册杂志风 · 一笺一读」Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 将「素笺」升级为画册杂志美学（风格 B），新增默认启用的「一笺一读」轻笺卡片阅读模式、纯前端画册 PNG 导出、无打扰今日轻读计数以及 2 本零版权风险的开箱体验样本书。

**Architecture:** 在现有纯前端、零运行时依赖的 Vite + TypeScript 架构之上，保持 IndexedDB 表结构与 JSON 备份 v1 协议 100% 向后兼容；通过新增纯函数核心层（`card-splitter.ts`、`card-exporter.ts`、`sample-books.ts`、`daily-reading-store.ts`）与 `CardEngine` 视图引擎接入既有 `reader-view.ts` 与 `bookshelf-view.ts`，并用统一的 CSS Token 重构三套画册杂志风主题。

**Tech Stack:** TypeScript 5.8, Vite 6, Native DOM / Canvas 2D / IndexedDB / localStorage, Vitest (unit), Playwright (E2E)

**Spec:** `docs/superpowers/specs/2026-12-11-editorial-card-reader-design.md`

## Global Constraints

- 运行时零第三方 npm 依赖（不引入 html2canvas、jszip、外部字体 CDN 等）。
- 纯本地离线运行，兼容 GitHub Pages 相对路径（`base: './'`）与 PWA Service Worker。
- 不破坏现有 IndexedDB 表结构、JSON 备份 v1 格式、EPUB XHTML 安全清洗与 DRM 拒绝逻辑。
- 老用户已存的 `mode`（`'scroll'` / `'paginated'`）和字体设置不被新默认值覆盖。
- 内置体验样本 100% 原创且无版权风险，删空书架后不再强行重新注入。
- 每次改动完成后必须创建对应的 git commit，并在交付前确保全部类型检查、单元测试、构建与 E2E 全部通过。

## Review Focus

1. **无标点超长连续文本拆卡不丢字不溢出**：超过 150 字且缺少句号/问号的段落（或长英文串）按次级标点/定长安全切分，拼接回全文无丢失（由 Task 2 单测钉死）。
2. **老用户升级兼容与删空书架不复生样本**：已有 `localStorage` 为 `scroll`/`paginated` 不被新默认 `cards` 覆盖；删光体验样本刷新后保持空书架，仅点「载入体验样本」才重新导入（由 Task 1、Task 4、Task 6 测试钉死）。
3. **跨章拖动进度条预览懒加载边界**：在轻笺模式下拖至当前/已访问章显示 `第 X / N 笺`，拖至未访问章节同步回退显示 `本章 XX%`，不触发整书预解析卡顿（由 Task 5、Task 6 测试钉死）。
4. **富结构卡片（`<table>`/`<pre>`）保护**：`kind: 'rich'` 卡片隐藏「保存卡片」按钮并提示切至滚动模式，直接调用导出器明确拒绝对 `rich` 渲染（由 Task 3、Task 5、Task 6 测试钉死）。
5. **今日轻读去重计数与受限环境降级**：同一卡片反复翻阅不重复累加、跨自然日自动清零；无 Canvas 渲染能力（jsdom）或受限 `localStorage` 下样本生成与计数均安全降级不崩溃（由 Task 1、Task 4 单测钉死）。

---

### Task 1: 扩展阅读模式默认值与实现今日轻读本地存储

**Files:**
- Modify: `src/types/index.ts:1-15`
- Modify: `src/storage/settings-store.ts:1-86`
- Create: `src/storage/daily-reading-store.ts`
- Modify: `tests/unit/storage.test.ts:121-173`
- Create: `tests/unit/daily-reading.test.ts`

**Interfaces:**
- Consumes: `ReaderSettings`, `ReadingMode` from `src/types/index.ts`
- Produces:
  - `ReadingMode = 'cards' | 'scroll' | 'paginated'` in `src/types/index.ts`
  - `DEFAULT_READER_SETTINGS` (`mode: 'cards'`, `fontFamily: 'serif'`) in `src/storage/settings-store.ts`
  - `DAILY_READING_STORAGE_KEY`, `DEFAULT_DAILY_CARD_TARGET = 10`
  - `DailyReadingState = { date: string; count: number; target: number; reachedNow: boolean }`
  - `getLocalDateKey(now?: Date): string`
  - `loadDailyReadingState(now?: Date): DailyReadingState`
  - `recordDailyCardView(cardKey: string, now?: Date): DailyReadingState` in `src/storage/daily-reading-store.ts`

- [ ] **Step 1: 编写失败测试（更新 `tests/unit/storage.test.ts` 并新建 `tests/unit/daily-reading.test.ts`）**

在 `tests/unit/storage.test.ts` 断言：
- `DEFAULT_READER_SETTINGS.mode === 'cards'` 且 `DEFAULT_READER_SETTINGS.fontFamily === 'serif'`
- `sanitizeSettings` 接受 `'cards' | 'scroll' | 'paginated'`，保留老用户已存的 `'scroll'` 与 `'paginated'`，非法 `mode` 回落 `'cards'`

新建 `tests/unit/daily-reading.test.ts` 断言：
- `loadDailyReadingState(new Date(2026, 11, 11))` 初始返回 `{ date: '2026-12-11', count: 0, target: 10, reachedNow: false }`
- 连续对同一 `cardKey` 调用 `recordDailyCardView` 不重复累加计数
- 浏览 10 张不同 `cardKey` 时仅在第 10 张返回 `reachedNow: true`，第 11 张 `count === 11` 且 `reachedNow === false`
- 跨自然日（`2026-12-12`）自动清零重新计数
- `localStorage` 损坏 JSON 或抛错时安全降级不抛异常

- [ ] **Step 2: 运行单测确认失败**

Run: `npx vitest run tests/unit/storage.test.ts tests/unit/daily-reading.test.ts`
Expected: FAIL（`daily-reading-store.js` 不存在且 `DEFAULT_READER_SETTINGS.mode` 仍为 `'scroll'`）

- [ ] **Step 3: 实现类型扩展、设置默认值与 `src/storage/daily-reading-store.ts`**

- 更新 `src/types/index.ts`：`export type ReadingMode = 'cards' | 'scroll' | 'paginated';`
- 更新 `src/storage/settings-store.ts`：`DEFAULT_READER_SETTINGS.mode = 'cards'`、`fontFamily = 'serif'`、`VALID_MODES` 加入 `'cards'`
- 实现 `src/storage/daily-reading-store.ts`：使用 `local-ebook-reader:daily-reading:v1` 存储 `{ date, viewedKeys, target, celebrated }`，单日 `viewedKeys` 最多保留 500 条去重键防止存储膨胀，所有 `localStorage` 访问加 `try/catch`

- [ ] **Step 4: 运行单测确认全部通过**

Run: `npx vitest run tests/unit/storage.test.ts tests/unit/daily-reading.test.ts`
Expected: PASS（0 failures）

- [ ] **Step 5: 提交 Task 1**

```bash
git add src/types/index.ts src/storage/settings-store.ts src/storage/daily-reading-store.ts tests/unit/storage.test.ts tests/unit/daily-reading.test.ts
git commit -m "feat(reader): add cards reading mode default and daily light-reading store"
```

---

### Task 2: 实现轻笺章节拆分器（`src/core/card-splitter.ts`）

**Files:**
- Create: `src/core/card-splitter.ts`
- Create: `tests/unit/card-splitter.test.ts`

**Interfaces:**
- Consumes: 清洗后的章节 HTML 字符串
- Produces:
  - `ReadingCardKind = 'text' | 'image' | 'rich'`
  - `ReadingCard = { index: number; kind: ReadingCardKind; heading?: string; text: string; html: string; imageSrc?: string; imageAlt?: string; caption?: string; anchorIds: string[] }`
  - `splitChapterHtmlToCards(html: string): ReadingCard[]` in `src/core/card-splitter.ts`

- [ ] **Step 1: 编写失败测试 `tests/unit/card-splitter.test.ts`**

覆盖以下断言：
1. 空 HTML / 仅空白标签至少返回 1 张兜底 `text` 卡片（不抛出、不空数组）。
2. 短章首标题（`<h1>第一章 晨雾</h1>` <= 30 字）合并为首张正文卡的 `heading` 字段，而非产生一张只有标题的空旷卡片；仅含标题的章节保留单卡。
3. 两个短段落（合计 <= 110 字）合并为同一张卡片；超长段落（如 5 句共 260 字）按句末标点 `。！？!?…`（含紧随右引号 `”’」』`）拆分为多张 60–120 字卡片，且拼接所有卡文本不丢字。
4. 无标点超长文本（如 320 字无句号文本）退化按逗号/分号或定长切分，每张不超过 150 字且无丢字。
5. 独立 `<img>`、`<figure><img><figcaption>` 及含 `<image>` 的 `<svg>` 产出 `kind: 'image'` 卡片并正确提取 `imageSrc` / `caption`。
6. `<table>` 与 `<pre>` 产出 `kind: 'rich'` 卡片并完整保留原始 HTML 结构。
7. 收集块内 `id` 与 `a[name]` 写入 `anchorIds`，确保目录子锚点和脚注跳转可精确定位卡片索引。

- [ ] **Step 2: 运行单测确认失败**

Run: `npx vitest run tests/unit/card-splitter.test.ts`
Expected: FAIL（模块不存在）

- [ ] **Step 3: 实现 `splitChapterHtmlToCards(html: string): ReadingCard[]` in `src/core/card-splitter.ts`**

使用 `DOMParser` 解析 `text/html`（jsdom 与浏览器原生均支持），按块遍历生成规范化的 `ReadingCard[]`（最终统一重排连续 `index: 0..n-1`），并保留内联安全链接 `a[data-epub-href]` 以便在卡片中点击脚注。

- [ ] **Step 4: 运行单测确认通过**

Run: `npx vitest run tests/unit/card-splitter.test.ts`
Expected: PASS（0 failures）

- [ ] **Step 5: 提交 Task 2**

```bash
git add src/core/card-splitter.ts tests/unit/card-splitter.test.ts
git commit -m "feat(core): implement chapter-to-card splitter for light reading mode"
```

---

### Task 3: 实现画册杂志风卡片 PNG 导出器（`src/core/card-exporter.ts`）

**Files:**
- Create: `src/core/card-exporter.ts`
- Create: `tests/unit/card-exporter.test.ts`

**Interfaces:**
- Consumes: `ReaderTheme` from `src/types/index.ts`; `ReadingCard` from `src/core/card-splitter.ts`
- Produces:
  - `CardExportPayload = { card: ReadingCard; cardIndex: number; totalCards: number; bookTitle: string; author: string; chapterTitle: string; theme: ReaderTheme }`
  - `CARD_EXPORT_WIDTH = 1080`, `CARD_EXPORT_HEIGHT = 1440`
  - `getCardExportPalette(theme: ReaderTheme)`
  - `formatCardExportFileName(bookTitle: string, cardNumber: number): string`
  - `wrapCanvasTextLines(text: string, maxWidth: number, measureText: (s: string) => number, maxLines?: number): string[]`
  - `renderCardToPngBlob(payload: CardExportPayload): Promise<Blob>`
  - `exportReadingCardPng(payload: CardExportPayload): Promise<string>` in `src/core/card-exporter.ts`

- [ ] **Step 1: 编写失败测试 `tests/unit/card-exporter.test.ts`**

覆盖以下断言：
1. `formatCardExportFileName('窗边三刻 / 选集', 3)` 过滤非法路径字符并产出 `'sujian-窗边三刻-选集-no03.png'`。
2. `getCardExportPalette('light' | 'sepia' | 'dark')` 返回风格 B 对应的背景、纸卡、边框、主字、次字配色。
3. `wrapCanvasTextLines` 正确处理中文逐字换行、英文按词不乱断、显式 `\n` 换行及超出 `maxLines` 时末尾加 `…`。
4. `renderCardToPngBlob` 对 `kind: 'rich'` 卡片明确抛出友好错误（不尝试绘制复杂表格）。
5. 注入 mock Canvas 2D context 验证 `renderCardToPngBlob` 以 `1080 × 1440` 绘制正文卡片（包含编号 `NO. 03 / 18`、正文、书名与 `SUJIAN · 素笺` 落款）并返回 `image/png` Blob。

- [ ] **Step 2: 运行单测确认失败**

Run: `npx vitest run tests/unit/card-exporter.test.ts`
Expected: FAIL（模块不存在）

- [ ] **Step 3: 实现 `src/core/card-exporter.ts`**

使用原生 `document.createElement('canvas')`（`1080 × 1440`）绘制风格 B 画册排版：四周留白、1px 发丝线框、顶部大写等宽编号与书名、视觉居中衬线正文（或等比插图 + 图注）、底部发丝分割线 + 章节/作者与「SUJIAN · 素笺」落款；`exportReadingCardPng` 通过临时 `<a download>` 触发下载并及时 `URL.revokeObjectURL`。

- [ ] **Step 4: 运行单测确认通过**

Run: `npx vitest run tests/unit/card-exporter.test.ts`
Expected: PASS（0 failures）

- [ ] **Step 5: 提交 Task 3**

```bash
git add src/core/card-exporter.ts tests/unit/card-exporter.test.ts
git commit -m "feat(core): add editorial PNG card exporter using native Canvas"
```

---

### Task 4: 实现零依赖原创开箱体验样本并接入书架首次初始化

**Files:**
- Create: `src/core/sample-books.ts`
- Modify: `src/ui/bookshelf/bookshelf-view.ts`
- Create: `tests/unit/sample-books.test.ts`

**Interfaces:**
- Consumes: `importBookFiles` from `src/core/importer.js`; `listBooks` from `src/storage/book-store.js`
- Produces:
  - `SAMPLES_SEEDED_STORAGE_KEY = 'local-ebook-reader:samples-seeded:v1'`
  - `buildStoreZip(entries: Array<{ name: string; data: Uint8Array | string }>): ArrayBuffer`
  - `buildSampleBooksFiles(): Promise<File[]>`（返回 2 个原创样本 `File`：`窗边三刻.epub` 与 `山风散步.cbz`）
  - `ensureInitialSampleBooksSeeded(): Promise<boolean>`（仅当书架为空且未初始化标记时写入并设置标记）
  - `loadSampleBooksNow(): Promise<number>`（手动载入体验样本，走 `importBookFiles` 跳过已存在）

- [ ] **Step 1: 编写失败测试 `tests/unit/sample-books.test.ts`**

覆盖以下断言：
1. `buildSampleBooksFiles()` 生成 2 个合法 `File`：
   - 第 1 个可被真实 `parseEpub()` 成功解析，书名为 `窗边三刻`，至少 3 章，含至少 2 张内嵌插图与封面，单章可被 `splitChapterHtmlToCards()` 拆出多张文本卡与插图卡。
   - 第 2 个可被真实 `parseComic()` 成功解析，书名为 `山风散步`，2 话共 6 页，均能正常 `loadUrl()`。
2. `ensureInitialSampleBooksSeeded()` 在空库首次调用返回 `true` 并写入 2 本书与 `localStorage` 标记；删空全部书籍后再次调用返回 `false`（绝不复生样本）。
3. `loadSampleBooksNow()` 在空库手动调用重新载入 2 本样本，重复调用时因去重返回 0 本新增且书架仍为 2 本。

- [ ] **Step 2: 运行单测确认失败**

Run: `npx vitest run tests/unit/sample-books.test.ts`
Expected: FAIL（模块不存在）

- [ ] **Step 3: 实现 `src/core/sample-books.ts` 并接入 `src/ui/bookshelf/bookshelf-view.ts`**

- 在 `src/core/sample-books.ts` 实现零依赖 Store-mode ZIP 打包器（标准本地文件头 + 中央目录 + EOCD + CRC32）、原创散文 EPUB《窗边三刻》与原创极简线条插画 CBZ《山风散步》（浏览器用离屏 Canvas 绘制 900×1200 极简画册 PNG，jsdom 等无 Canvas 环境回退合法最小 PNG 字节）。
- 在 `src/ui/bookshelf/bookshelf-view.ts`：
  - 首次加载书架前调用 `ensureInitialSampleBooksSeeded()`；
  - 空书架视图（`empty-bookshelf`）除「选择本地电子书 / 漫画」主按钮外，新增「载入体验样本」次按钮（`data-testid="empty-load-samples-btn"`），点击调用 `loadSampleBooksNow()` 并刷新书架与提示 Toast。

- [ ] **Step 4: 运行单测确认通过**

Run: `npx vitest run tests/unit/sample-books.test.ts tests/unit/importer-router.test.ts`
Expected: PASS（0 failures）

- [ ] **Step 5: 提交 Task 4**

```bash
git add src/core/sample-books.ts src/ui/bookshelf/bookshelf-view.ts tests/unit/sample-books.test.ts
git commit -m "feat(bookshelf): add built-in original sample EPUB/CBZ books with first-run seeding"
```

---

### Task 5: 实现轻笺卡片阅读引擎（`CardEngine`）并与阅读页、面板深度集成

**Files:**
- Create: `src/ui/reader/card-engine.ts`
- Modify: `src/ui/reader/reader-view.ts`
- Modify: `src/ui/reader/panels.ts`
- Modify: `tests/unit/reader-panels.test.ts`

**Interfaces:**
- Consumes: `splitChapterHtmlToCards`, `ReadingCard` from `src/core/card-splitter.js`; `exportReadingCardPng` from `src/core/card-exporter.js`; `loadDailyReadingState`, `recordDailyCardView` from `src/storage/daily-reading-store.js`; `pageIndexToRatio`, `ratioToPageIndex` from `src/core/progress.js`
- Produces:
  - `CardEngine` in `src/ui/reader/card-engine.ts`：
    - `renderChapter(params: { html: string; bookTitle: string; chapterTitle: string; initialRatio: number; anchor?: string }): number`（返回本章卡片总数 `cardCount`）
    - `nextCard(): void`, `prevCard(): void`, `goToRatio(ratio: number): void`
    - `getRatio(): number`, `getCardCount(): number`, `getCurrentCardIndex(): number`, `getCurrentCard(): ReadingCard | null`
    - `getStatusText(): string`（返回 `第 X / N 笺`）
    - `getVisibleExcerpt(): string`, `updateDailyProgressText(text: string): void`, `destroy(): void`
  - `ReaderPanels` 排版设置新增三态模式按钮 `mode-cards`（轻笺）、`mode-scroll`（滚动）、`mode-paginated`（分页）

- [ ] **Step 1: 编写失败测试（更新 `tests/unit/reader-panels.test.ts`）**

在 `tests/unit/reader-panels.test.ts` 增加断言：
- 打开电子书排版设置面板时同时呈现 `mode-cards`、`mode-scroll`、`mode-paginated` 三个模式按钮；
- 点击 `mode-cards` 触发 `onUpdateSettings({ mode: 'cards' })`；
- 默认字体选项高亮与三态模式选中状态准确同步。

- [ ] **Step 2: 运行单测确认失败**

Run: `npx vitest run tests/unit/reader-panels.test.ts`
Expected: FAIL（`mode-cards` 按钮不存在）

- [ ] **Step 3: 实现 `src/ui/reader/card-engine.ts` 并集成到 `panels.ts` 与 `reader-view.ts`**

- `src/ui/reader/card-engine.ts`：
  - 渲染画册风单卡舞台（`data-testid="card-viewport"`），包含顶部大写元信息（`NO. 03 / 18` + 书名）、正文/插图/富结构内容区（`data-testid="card-content"`）、页脚（章节名 + 今日轻读微计数 `data-testid="daily-reading-counter"` + `data-testid="card-export-btn"`「保存卡片」按钮，仅 `text`/`image` 卡片可见；`rich` 卡片显示柔和提示与一键切滚动按钮 `data-testid="card-switch-scroll-btn"`）。
  - 交互：左右翻卡按钮（`card-prev-btn` / `card-next-btn`）、点击卡片外左右区翻卡/中间区域切换沉浸顶底栏、触摸左右滑动翻卡、内部脚注链接 `a[data-epub-href]` 拦截。
- `src/ui/reader/panels.ts`：排版设置「阅读模式」升级为 3 项分段控件：`轻笺`（`mode-cards`）/ `滚动`（`mode-scroll`）/ `分页`（`mode-paginated`）。
- `src/ui/reader/reader-view.ts`：
  - 电子书顶栏新增紧凑三态模式快捷切换（`reader-mode-cards` / `reader-mode-scroll` / `reader-mode-paginated`，漫画模式隐藏）；
  - 挂载 `CardEngine`，维护 `chapterCardCounts: Map<number, number>` 缓存已访问章节的卡片总数；
  - 底部进度条 `formatSeekPreviewText`：在轻笺模式下，对已缓存章节显示 `章节标题 · 第 X / N 笺 · 全书 XX.X%`，对未访问章节回退为 `章节标题 · 本章 XX% · 全书 XX.X%`；
  - 键盘 `ArrowRight / PageDown / Space` 与 `ArrowLeft / PageUp` 驱动 `cardEngine.nextCard() / prevCard()`；
  - 每次停留在轻笺卡片上调用 `recordDailyCardView(`${bookId}:${currentChapterIndex}:${cardIndex}`)`，更新微计数并在首次达标时弹一次轻 Toast；
  - 点击「保存卡片」调用 `exportReadingCardPng` 并提示 Toast。

- [ ] **Step 4: 运行类型检查与全部单元测试**

Run: `npm run typecheck && npm test`
Expected: PASS（0 errors, all unit tests passing）

- [ ] **Step 5: 提交 Task 5**

```bash
git add src/ui/reader/card-engine.ts src/ui/reader/reader-view.ts src/ui/reader/panels.ts tests/unit/reader-panels.test.ts
git commit -m "feat(reader): implement CardEngine and integrate editorial card mode into reader view"
```

---

### Task 6: 全站「画册杂志（风格 B）」视觉升级、封面焕新、文档与 E2E 全量回归

**Files:**
- Modify: `src/styles/tokens.css`
- Modify: `src/styles/base.css`
- Modify: `src/styles/bookshelf.css`
- Modify: `src/styles/reader.css`
- Modify: `src/core/cover-generator.ts`
- Modify: `README.md`
- Modify: `tests/unit/cover-generator.test.ts`
- Modify: `tests/e2e/reader.spec.ts`

**Interfaces:**
- Consumes: Task 1–5 的全部 `data-testid`、CSS 类名与模块
- Produces: 完整的画册杂志风视觉体验、更新后的 `README.md`、全量通过的单元测试与 Playwright 端到端测试套件

- [ ] **Step 1: 升级全站 CSS 视觉体系（风格 B）与画册风封面生成器**

- `src/styles/tokens.css`：落实风格 B 三套主题变量（象牙白 `#f7f7f4` / 温润米白 `#f1ece1` / 深炭墨黑 `#111213`，极小圆角 `2px / 4px / 6px`，发丝线边框与高对比文字色），保持 `<meta name="theme-color">` 与 `index.html` 防闪烁主题色同步。
- `src/styles/base.css`、`src/styles/bookshelf.css`、`src/styles/reader.css`：
  - 书架采用画册展陈卡片、大留白、极细发丝分割线、衬线书名、大写元信息标签；
  - 轻笺卡片舞台居中大留白、细框画册卡片、翻卡平滑淡入微移过渡（支持 `@media (prefers-reduced-motion: reduce)` 降级）、顶栏三态模式切换与响应式窄屏优雅适配。
- `src/core/cover-generator.ts`：升级无封面书籍自动封面为画册杂志排版风（保持 `generateBookCover(title, author, format)` 签名与 SVG Data URL 输出不变，检查并同步 `tests/unit/cover-generator.test.ts`）。
- `README.md`：更新核心卖点与使用教程，突出「一笺一读」轻笺卡片、画册杂志美学、开箱体验样本与一键保存画册卡片。

- [ ] **Step 2: 适配既有 E2E 用例并新增轻笺卡片与开箱样本端到端测试**

在 `tests/e2e/reader.spec.ts`：
1. 适配既有测试：由于首次打开默认预置 2 本体验样本且电子书默认进入轻笺模式，对原测试中假设空书架或默认滚动模式的步骤做清晰适配（如先清库/切换至滚动模式），确保原有全部 7 条 E2E 回归点完整覆盖。
2. 新增端到端验收用例：
   - **开箱体验样本生命周期**：首次访问无需手动导书即可看到 2 本体验样本（《窗边三刻》+《山风散步》）；删光后刷新页面保持空书架不复生；点击「载入体验样本」可一键恢复。
   - **「一笺一读」轻笺卡片完整闭环**：直接点开《窗边三刻》默认进入轻笺卡片模式 → 验证编号 `NO. 01 / ...`、翻卡（按钮 + 键盘）、插图独立成卡、今日轻读去重计数递增、点击「保存卡片」触发 `.png` 下载、底部进度条跨章拖动预览与松手跳章、轻笺 ↔ 滚动 ↔ 分页三模式互切保位、刷新后位置与模式恢复。

- [ ] **Step 3: 运行全量验证（类型检查 + 单元测试 + 生产构建 + Playwright E2E）**

Run:
1. `npm run typecheck && npm test && npm run build`
2. `npm run test:e2e`
Expected: 全部退出码 0，0 错误、0 失败。

- [ ] **Step 4: 提交 Task 6 并验证工作区干净**

```bash
git add src/styles/ src/core/cover-generator.ts README.md tests/unit/cover-generator.test.ts tests/e2e/reader.spec.ts index.html
git commit -m "feat(ui): apply editorial magazine visual redesign, cover refresh, and full E2E coverage"
```

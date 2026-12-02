# 本地 Web 电子书阅读器 · MVP 技术方案

> 对应产品文档：[product-design.md](./product-design.md)

---

## 1. 技术栈总览与选型说明

本方案面向“纯本地运行、浏览器开箱即用、代码清晰可控”的目标，采用**开发期现代化工程 + 运行时零第三方依赖**的轻量架构：

| 层次 | 选型 | 选型说明 |
| --- | --- | --- |
| **工程构建** | `Vite` + `TypeScript`（`strict` 模式） | 开发期提供热更新与静态类型检查，降低解析与存储层 bug 率；打包产物为纯静态资源，可由任意静态服务直接运行 |
| **界面与样式** | 原生 `HTML` + `CSS`（CSS Variables） | 不引入 React / Vue 等前端框架，减少概念负担；MVP 仅包含 2 个主页面与 3 个按需面板，原生模块化 DOM 足够简洁直观 |
| **解析与渲染** | 纯自研 TypeScript 模块（零运行时依赖） | 基于浏览器原生 `DecompressionStream`、`DOMParser`、`TextDecoder` 与 CSS Multi-column 实现 EPUB / TXT 解析与双模式阅读 |
| **本地存储** | 原生 `IndexedDB` + `localStorage` | `IndexedDB` 存原文件、书籍索引、进度与书签；`localStorage` 存阅读主题与排版偏好 |
| **自动化测试** | `Vitest` + `Playwright` | `Vitest` 覆盖核心解析、存储与进度算法单测；`Playwright` 覆盖浏览器真实交互与端到端链路 |

> **与产品文档第 6 节的衔接**：产品文档建议纯前端单页静态架构。本方案通过 `Vite + TypeScript` 保证开发与测试质量，同时坚持**运行时零外部依赖**，构建输出依然是标准的静态 HTML / CSS / ES Modules。

---

## 2. 项目目录结构规划

核心原则是**业务解析逻辑与界面渲染解耦**，使解析器、存储层、进度计算都能独立编写单元测试：

```text
.
├── docs/
│   ├── product-design.md          # 产品设计文档
│   └── technical-design.md        # 本技术方案文档
├── index.html                     # 单页应用入口
├── package.json                   # 脚本与开发依赖（Vite / TS / Vitest / Playwright）
├── tsconfig.json                  # TypeScript 严格模式配置
├── vite.config.ts                 # Vite 构建与 Vitest 配置
├── playwright.config.ts           # Playwright E2E 配置
├── src/
│   ├── main.ts                    # 应用入口、路由初始化与全局主题加载
│   ├── types/                     # 全局共享类型定义（Book / Chapter / Progress / Settings）
│   ├── core/                      # 纯核心逻辑层（不依赖具体页面 DOM）
│   │   ├── zip.ts                 # 零依赖 ZIP 解压器（支持 Store / Deflate）
│   │   ├── epub-parser.ts         # EPUB 2/3 解析器（元数据、封面、目录、正文清洗）
│   │   ├── txt-parser.ts          # TXT 编码识别、智能分章与大文件自动分段
│   │   ├── cover-generator.ts     # 无封面 EPUB / TXT 简洁排版封面生成
│   │   ├── progress.ts            # 章节权重、全书百分比与双模式进度换算
│   │   └── sanitizer.ts           # EPUB XHTML 安全清洗（移除脚本与危险属性）
│   ├── storage/                   # 本地持久化层
│   │   ├── db.ts                  # IndexedDB 初始化与轻量 Promise 封装
│   │   ├── book-store.ts          # 书籍元数据、原文件、进度与书签读写及级联删除
│   │   └── settings-store.ts      # localStorage 排版与主题设置读写及默认值兜底
│   ├── ui/                        # 界面与交互层
│   │   ├── router.ts              # 轻量 Hash 路由（#/ 书架页、#/read/:bookId 阅读页）
│   │   ├── components/            # 通用轻量组件（确认弹窗、Toast 提示等）
│   │   ├── bookshelf/             # 书架页视图、拖拽上传、书籍卡片渲染
│   │   └── reader/                # 阅读页视图
│   │       ├── reader-view.ts     # 阅读页主控（工具栏、状态栏、快捷键、自动续读）
│   │       ├── scroll-engine.ts   # 滚动阅读引擎
│   │       ├── paged-engine.ts    # CSS 多列分页引擎
│   │       └── panels.ts          # 目录 / 书签 / 排版设置三个抽屉/浮层面板
│   └── styles/                    # 样式体系
│       ├── tokens.css             # 三套主题配色变量与排版变量
│       ├── base.css               # 基础重置与通用组件样式
│       ├── bookshelf.css          # 书架页样式
│       └── reader.css             # 阅读页、分页排版与面板样式
└── tests/
    ├── fixtures/                  # 测试样本生成器（构造标准 EPUB 2/3、多编码 TXT）
    ├── unit/                      # Vitest 单元测试（zip / epub / txt / progress / storage）
    └── e2e/                       # Playwright 端到端测试（导入、阅读、续读、书签、设置）
```

---

## 3. 核心数据模型设计

通过统一的内部数据结构抽象，让 **EPUB 与 TXT 共享同一套阅读器、目录导航、书签与续读逻辑**。

```ts
export type BookFormat = 'epub' | 'txt';
export type ReadingMode = 'scroll' | 'paginated';
export type ReaderTheme = 'light' | 'sepia' | 'dark';
export type ReaderFontFamily = 'system' | 'serif' | 'sans';

/** 书架展示用的轻量元数据（存于 IndexedDB books 表） */
export interface BookMeta {
  id: string;                 // UUID
  title: string;              // 书名
  author: string;             // 作者（缺失时为"未知作者"）
  format: BookFormat;
  fileSize: number;           // 原文件字节数
  coverDataUrl: string;       // 封面图片（提取的封面或生成的 SVG Data URL）
  chapterCount: number;
  totalChars: number;         // 全书字符总数，用于按权重计算阅读百分比
  addedAt: number;            // 导入时间戳
  lastReadAt: number;         // 最近阅读时间戳（用于书架排序）
  progressPercent: number;    // 0 ~ 100，冗余存储便于书架直接展示
}

/** 书籍原文件（独立存于 IndexedDB bookFiles 表，避免打开书架时加载大体积二进制） */
export interface BookFileRecord {
  bookId: string;
  fileName: string;
  data: ArrayBuffer;
}

/** 解析后的统一章节结构（阅读时按需载入内存） */
export interface Chapter {
  index: number;
  id: string;
  title: string;
  href?: string;              // EPUB 章节原始路径（用于解析相对资源与锚点）
  charCount: number;          // 本章纯文本字数
  getHtml: () => Promise<string>; // 懒加载/按需生成本章安全 HTML，降低内存占用
}

export interface TocItem {
  title: string;
  chapterIndex: number;
  anchor?: string;            // EPUB 页内锚点（可选）
  level: number;              // 目录层级（支持多级缩进）
}

export interface ParsedBook {
  title: string;
  author: string;
  coverDataUrl?: string;
  chapters: Chapter[];
  toc: TocItem[];
  cleanup: () => void;        // 释放 EPUB 图片创建的 Blob URL，防止内存泄漏
}

/** 阅读进度（存于 IndexedDB progress 表） */
export interface ReadingProgress {
  bookId: string;
  chapterIndex: number;       // 当前章节索引
  chapterRatio: number;       // 当前章节内阅读比例 0 ~ 1（跨滚动/分页模式通用）
  percent: number;            // 全书阅读百分比 0 ~ 100
  updatedAt: number;
}

/** 轻量书签（存于 IndexedDB bookmarks 表） */
export interface Bookmark {
  id: string;
  bookId: string;
  chapterIndex: number;
  chapterTitle: string;
  chapterRatio: number;       // 章节内定位比例 0 ~ 1
  excerpt: string;            // 当前位置首句摘录（最多约 60 字）
  createdAt: number;
}

/** 全局排版与主题设置（存于 localStorage） */
export interface ReaderSettings {
  theme: ReaderTheme;         // 'light' | 'sepia' | 'dark'
  mode: ReadingMode;          // 'scroll' | 'paginated'
  fontSize: number;           // 如 14 ~ 28（px），默认 18
  lineHeight: number;         // 如 1.4 ~ 2.2，默认 1.8
  contentWidth: number;       // 版心最大宽度（px），如 640 / 760 / 900，默认 760
  fontFamily: ReaderFontFamily;
}
```

---

## 4. 本地存储方案

### 4.1 IndexedDB 结构设计

数据库名：`local-ebook-reader-db`（初始版本 `v1`），拆分 4 张表以兼顾性能与事务一致性：

| Object Store | KeyPath | 索引 | 用途 |
| --- | --- | --- | --- |
| `books` | `id` | `by_lastReadAt` (`lastReadAt`) | 书架页仅读此表，毫秒级渲染卡片列表 |
| `bookFiles` | `bookId` | 无 | 独立存放 `.epub` / `.txt` 原始 `ArrayBuffer`，仅点击进入阅读页时按 `bookId` 读取 |
| `progress` | `bookId` | 无 | 保存单本书的最新精确阅读进度，翻页/滚动时节流写入 |
| `bookmarks` | `id` | `by_bookId` (`bookId`) | 存储书签列表，支持按书籍快速查询与删除 |

**关键细节**：
- **移除书籍**：在同一个 `readwrite` 事务中同步删除 `books`、`bookFiles`、`progress` 及该书名下所有 `bookmarks` 记录，不留孤儿缓存。
- **容量与异常**：捕获 `QuotaExceededError`，在浏览器本地存储空间不足时给出清晰的中文提示。

### 4.2 localStorage 设置持久化

- Key：`local-ebook-reader:settings:v1`。
- 读取时与默认配置对象合并，并对数值做合法范围钳制（clamp），避免配置损坏或字段升级引发页面异常。
- 页面启动瞬间优先读取主题设置并设置 `document.documentElement.dataset.theme`，避免首屏白屏闪烁。

---

## 5. 核心解析模块设计

### 5.1 零依赖 ZIP 解压器（`src/core/zip.ts`）

EPUB 本质为 ZIP 归档文件。自研精简解压器仅需实现读取路径：
1. 从文件末尾向前扫描定位 **End of Central Directory (EOCD)** 记录。
2. 读取 **Central Directory** 获取所有条目的文件名（按 bit 11 判断 UTF-8 解码）、压缩方式、压缩/原始大小及本地头偏移量。
3. 按需读取单个条目（无需一次性解压整本书，加快首屏速度）：
   - `method === 0`（Store）：直接切片返回 `Uint8Array`。
   - `method === 8`（Deflate）：调用浏览器原生 `new DecompressionStream('deflate-raw')` 解压。
4. 遇到加密标记或非标准 ZIP 时抛出明确错误码，便于 UI 提示用户。

### 5.2 EPUB 解析器（`src/core/epub-parser.ts`）

兼容标准 **EPUB 2** 与 **EPUB 3**，解析链路如下：

```text
ZIP 二进制
  → 读取 META-INF/container.xml → 获取 OPF 路径（并记录根基目录）
  → 解析 OPF：
      1. metadata：提取 dc:title / dc:creator
      2. manifest：建立 id / 规范化路径 → media-type 映射
      3. spine：按 itemref 顺序生成章节序列
      4. cover：按优先级提取封面（EPUB 3 cover-image → EPUB 2 meta[name="cover"] → 常见 cover 图片兜底）
  → 解析目录：
      优先解析 EPUB 3 nav.xhtml（properties="nav"）
      回退解析 EPUB 2 toc.ncx
      再回退按 spine 顺序生成默认章节目录
  → 按需加载章节内容：
      解析章节 XHTML → 清洗脚本/危险属性 → 解析相对路径图片并转为 Blob URL → 返回安全 HTML
```

**关键处理细节**：
- **相对路径归一化**：完整处理 `../`、`./`、URL 编码（如中文文件名 `%E7%AC%AC...`）以及 `#anchor` 片段，确保章节跳转和插图加载准确。
- **样式隔离与安全清洗（`sanitizer.ts`）**：
  - 剔除 `<script>`、`<iframe>`、`<object>`、`<form>` 及所有 `on*` 事件属性、`javascript:` 协议链接。
  - 保留常见排版语义标签（`p`、`h1~h6`、`blockquote`、`ul/ol/li`、`em`、`strong`、`img`、`svg`、`table`、`figure` 等），并限制内联字体/颜色覆盖，确保三套主题与字号调节始终生效。
- **DRM 检测**：检查是否存在 `META-INF/encryption.xml` 中的加密条目，若存在明确提示“暂不支持受 DRM 加密保护的电子书”。
- **内存释放**：每本书的 `ParsedBook` 维护已创建的图片 `Blob URL` 集合，切换书籍或返回书架时统一调用 `cleanup()` 释放。

### 5.3 TXT 解析器（`src/core/txt-parser.ts`）

1. **中文编码自动识别**：
   - 先检测文件头 BOM：`EF BB BF`（UTF-8）、`FF FE`（UTF-16LE）、`FE FF`（UTF-16BE）。
   - 无 BOM 时，截取头部样本（如前 64 KB）使用 `new TextDecoder('utf-8', { fatal: true })` 严格校验；校验通过即按 UTF-8 解码，否则回退 `new TextDecoder('gb18030')`（向下完整兼容 GBK 与 GB2312）。
2. **智能目录识别**：
   - 统一换行为 `\n`，逐行匹配常见中英文章节标题规则（如 `第[零一二三四五六七八九十百千万0-9]+[章节回卷部篇集]`、`楔子/序言/前言/引子/尾声/后记/番外`、`Chapter \d+`、`Part \d+` 等），并限定标题行长度（例如 ≤ 40 字）减少正文误判。
   - 若章节标题前有较长引文，自动归为“序章 / 前言”。
3. **无章节大文件自动分段**：
   - 若未识别出有效章节，或单个章节超过设定上限（如 30,000 字），按**自然段落边界**切分为约 15,000 字/节的逻辑章节，命名为“第 1 部分 / 第 2 部分…”，确保几十 MB 的长篇 TXT 在滚动与分页模式下均保持流畅。
4. **正文转 HTML**：按空行或换行拆分为 `<p>` 段落，做 HTML 实体转义防止文本中的 `<`、`>` 被误解析为标签。

### 5.4 无封面排版封面生成（`src/core/cover-generator.ts`）

对无封面的 EPUB 或所有 TXT，根据书名哈希挑选一组柔和的低饱和配色，动态生成一张高清晰度 SVG Data URL（展示书名、作者与格式角标），无需额外图片资源且书架视觉统一克制。

---

## 6. 核心阅读渲染与交互设计

### 6.1 双阅读模式实现

| 模式 | 实现机制 | 交互与定位 |
| --- | --- | --- |
| **滚动模式**（`scroll-engine.ts`） | 单章垂直流式渲染，容器内自然纵向滚动；章首/章末提供「上一章 / 下一章」按钮 | 通过 `scrollTop / (scrollHeight - clientHeight)` 计算 `chapterRatio`；支持滚动节流（300ms）自动保存进度 |
| **分页模式**（`paged-engine.ts`） | 利用 CSS Multi-column（`column-width` = 视口版心宽、`column-gap` = 固定间距、`height: 100%`）把整章横向拆为若干等宽纸页，通过位移 `translateX(-pageIndex * pageStride)` 翻页 | 1. 点击左侧 30% 上一页、右侧 30% 下一页、中间区域切换顶/底栏显隐<br>2. 键盘 `← / → / PageUp / PageDown / Space` 翻页，章首/章末自动衔接相邻章节<br>3. `chapterRatio = currentPage / Math.max(1, totalPages - 1)` |

### 6.2 精确续读与布局变化保持

- **统一进度坐标**：所有进度持久化与书签定位统一使用 `{ chapterIndex, chapterRatio }`。
- **响应式重排保位**：当用户切换滚动/分页模式、调整字号/行距/版心宽度或缩放浏览器窗口时，重新计算布局后，按当前 `chapterRatio` 自动定位回对应滚动高度或页码，避免“改个字号就跳丢位置”。
- **全书进度百分比**：按各章节 `charCount` 累加权重计算：`percent = (前序章节累计字数 + 当前章节字数 × chapterRatio) / totalChars × 100`。
- **退出兜底保存**：除滚动/翻页节流保存外，在 `visibilitychange`、`pagehide` 及返回书架时立即触发一次进度保存。

### 6.3 书签、目录与排版面板

- **目录面板**：展示全书目录，自动高亮并滚动到当前章节；点击立即跳转并关闭抽屉。
- **书签功能**：
  - 点击顶部书签按钮一键添加（若当前位置附近已存在书签则支持一键取消）。
  - 自动抓取当前可视区域第一段有效文字作为首句摘录（`excerpt`）。
  - 书签面板列出当前书籍全部书签，支持点击回跳与单条删除。
- **排版与护眼设置**：
  - 通过修改根元素 `data-theme`（`light` / `sepia` / `dark`）和 CSS Variables（`--reader-font-size`、`--reader-line-height`、`--reader-content-width`、`--reader-font-family`）即时生效。
  - 在分页模式下，排版变量变更后会触发一次分页重算并保持当前阅读比例。

---

## 7. 页面架构与异常边界处理

### 7.1 两页面视图与轻量路由

- `#/`：**书架页**（顶部栏 + 主题快捷切换 + 导入按钮 + 拖拽区域 + 按最近阅读排序的卡片网格；空书架展示清晰导入引导）。
- `#/read/:bookId`：**阅读页**（轻量顶栏 + 中央阅读区 + 底部章节与全书百分比状态栏 + 互斥呼出的目录/书签/设置面板）。
- 进入阅读页若 `bookId` 不存在（例如已被删除），自动友好提示并回跳书架页。

### 7.2 导入与边界场景处理

- **多文件导入**：支持一次选择或拖拽多个 `.epub` / `.txt` 文件，按顺序解析入库；单个文件失败时提示具体原因，不中断同批其余文件导入。
- **防误操作**：移除书籍弹出明确确认提示，确认后清理全部关联本地数据。
- **无障碍与快捷键**：支持 `Esc` 关闭已打开的面板，支持阅读页方向键翻页（打开弹窗或面板时暂停翻页快捷键）。

---

## 8. 质量保障与测试策略

遵循项目规范（每次改动编写/更新测试并在交付前确保全部通过），建立两层自动化测试：

### 8.1 单元测试（Vitest）

针对 `src/core/` 与 `src/storage/`（配合 `fake-indexeddb` 模拟浏览器 IndexedDB）：
1. **ZIP 解压单测**：验证 Store 与 Deflate 压缩条目解压、UTF-8 中文文件名解析、损坏文件报错。
2. **EPUB 解析单测**：动态构造标准 EPUB 2（NCX）与 EPUB 3（Nav）测试包，验证书名/作者/封面提取、目录映射、相对路径图片转换、XSS 脚本清洗、DRM 拒绝提示。
3. **TXT 解析单测**：构造 UTF-8、UTF-16LE/BE、GB18030 样本，验证无乱码解码、常见中英文章节识别、无章节大文本按段落自动分节。
4. **进度与存储单测**：验证按字数加权的全书百分比计算、双模式比例换算、IndexedDB 增删查与删书级联清理、localStorage 脏数据兜底。

### 8.2 端到端测试（Playwright）

在真实浏览器环境运行完整用户路径：
1. 空书架展示 → 按钮/拖拽导入测试用 `.epub` 与 `.txt` → 书架卡片封面/信息展示。
2. 打开书籍 → 滚动模式阅读与跨章切换 → 切换分页模式点击与键盘翻页。
3. 目录跳转、添加/回跳/删除书签。
4. 切换三套主题与字号/行距/版心/字体 → 刷新页面验证设置与上次精确阅读进度自动恢复。
5. 返回书架验证最近阅读排序与进度更新 → 移除书籍并确认清理干净。

---

## 9. 分阶段实施计划（MVP）

按依赖顺序拆分为 6 个可独立验证与提交的阶段：

1. **阶段 1 · 工程骨架**：初始化 Vite + TypeScript + Vitest + Playwright，建立目录结构、主题 CSS 变量体系与基础校验脚本。
2. **阶段 2 · 核心解析层**：实现零依赖 ZIP 解压、EPUB 2/3 解析与安全清洗、TXT 编码识别与分章、自动封面生成，补齐全部单元测试。
3. **阶段 3 · 本地存储与进度层**：实现 IndexedDB 书籍/文件/进度/书签存储与 localStorage 设置存储，补齐存储与进度换算单元测试。
4. **阶段 4 · 书架页**：完成拖拽与按钮导入、书籍网格展示、最近阅读排序、确认删除与主题快捷切换。
5. **阶段 5 · 阅读页**：完成滚动与分页双引擎、目录/书签/排版面板、自动续读、键盘与点击交互。
6. **阶段 6 · 端到端验收与打磨**：编写并跑通全部 Playwright E2E 测试，复测真实中英文 EPUB / TXT 样本与边界体验细节。

---

## 10. 面向后续版本的扩展预留

在不增加 MVP 复杂度的前提下，当前架构为后续版本预留了清晰扩展点：
- **v1.1（全文搜索 / 划线批注 / 阅读统计）**：统一 `Chapter` 模型可直接扩展纯文本索引；`IndexedDB` 升级版本即可新增 `annotations` / `readingSessions` 表。
- **v2.0（PDF / MOBI / TTS / AI 伴读）**：解析层遵循统一的 `ParsedBook` 接口，新增格式只需增加独立解析器模块；朗读与 AI 能力可直接复用当前章节文本提取接口。

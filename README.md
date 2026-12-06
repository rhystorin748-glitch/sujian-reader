# 素笺 · 本地电子书阅读器

一款纯本地运行的极简 Web 电子书阅读器，运行时零第三方依赖，打开浏览器即可使用，支持安装为 PWA 离线应用。

> 书籍原文件、阅读进度、书签与排版偏好均保存在浏览器本地（`IndexedDB` + `localStorage`），不上传任何服务器，无需注册登录。

## 核心功能

- **多格式导入**：支持点击选择或拖拽导入多本 `.epub`（兼容 EPUB 2 / EPUB 3）和 `.txt` 文件
- **智能解析与安全渲染**：
  - 内置零依赖 ZIP 解压与 EPUB 解析，自动提取封面、目录、正文与书内插图，并对章节 XHTML 做安全清洗（拦截脚本与危险属性、识别 DRM 加密书）
  - TXT 自动识别 UTF-8 / UTF-16 / GBK·GB18030 编码，智能识别中英文章节并自动分段大文件
  - 无封面 EPUB 和 TXT 自动生成统一风格的排版封面
- **双模式沉浸阅读**：
  - **滚动模式**：连续纵向滚动，章首/章末快捷切换上下章
  - **分页模式**：CSS 多列模拟纸书翻页，支持点击左右区域、滑动与键盘翻页
- **自动续读与导航**：实时保存精确阅读位置，切换模式或调节排版后自动保位；提供目录抽屉与一键书签管理
- **排版与护眼主题**：内置日间白纸、护眼米黄、夜间深色三套主题，支持调节字号、行距、版心宽度与字体
- **PWA 离线安装**：自动预缓存静态资源，安装到桌面或手机主屏幕后断网也可正常阅读
- **JSON 备份与恢复**：支持一键导出/导入全量或仅元数据备份，方便跨设备迁移与防数据清理丢失

## 快捷键（阅读页）

| 按键 | 作用 |
| --- | --- |
| `→` / `PageDown` / `Space` | 分页模式下：下一页（章末自动进入下一章） |
| `←` / `PageUp` | 分页模式下：上一页（章首自动返回上一章） |
| `Esc` | 关闭当前打开的目录 / 书签 / 排版面板，或恢复隐藏的工具栏 |

> 当弹窗或侧边面板处于打开状态时，翻页快捷键会自动暂停，避免误操作。

## 本地开发与运行

环境要求：Node.js 20+（推荐 22 LTS）。

```bash
# 安装依赖
npm install

# 开发模式（热更新）
npm run dev

# 构建生产包并启动本地预览（默认 http://127.0.0.1:4173）
npm run serve
```

## 测试与验证

```bash
# TypeScript 严格类型检查
npm run typecheck

# 单元测试（Vitest）
npm test

# 端到端测试（Playwright）
npm run test:e2e

# 一键运行全部检查与测试
npm run test:all
```

## 自动部署（免费静态托管）

项目使用相对路径（`base: './'`）与 Hash 路由（`#/`、`#/read/:bookId`），可直接托管在任意根路径或子路径静态平台上。

### 方式一：GitHub Pages（已内置自动部署）

仓库已内置工作流文件 [`.github/workflows/deploy-pages.yml`](./.github/workflows/deploy-pages.yml)。

1. 将代码推送到 GitHub 仓库的 `main` 分支。
2. 在 GitHub 仓库页面打开 **Settings → Pages → Build and deployment → Source**，选择 **GitHub Actions**。
3. 之后每次向 `main` 分支推送代码，GitHub Actions 会自动执行类型检查、单元测试、构建并发布到 `https://<你的用户名>.github.io/<仓库名>/`。

### 方式二：Cloudflare Pages / Netlify / Vercel

如果希望使用其他免费静态平台，直接关联此 GitHub 仓库并填写以下构建参数即可：

- **构建命令（Build command）**：`npm run build`
- **输出目录（Output directory）**：`dist`

## PWA 安装与数据备份提示

- **安装为离线应用**：在 HTTPS 站点（或本地 `127.0.0.1`）打开后，可在书架页右上角点击「安装应用」（iOS Safari 可点击底部分享按钮 →「添加到主屏幕」）。
- **防止浏览器清理数据**：由于书籍和进度保存在浏览器本地存储中，清理浏览器站点数据或更换设备前，请点击书架页右上角的「备份」导出备份文件，在新环境导入即可恢复。

## 项目结构

```text
.
├── .github/workflows/deploy-pages.yml  # GitHub Pages 自动构建与部署工作流
├── docs/
│   ├── product-design.md               # MVP 产品设计文档
│   └── technical-design.md             # MVP 技术方案文档
├── public/                             # PWA manifest 与应用图标
├── src/
│   ├── core/                           # ZIP / EPUB / TXT 解析、安全清洗、封面生成、进度计算
│   ├── pwa/                            # Service Worker 生成逻辑与安装提示管理
│   ├── storage/                        # IndexedDB 书籍存储、设置持久化、JSON 备份恢复
│   ├── styles/                         # 主题变量与书架/阅读页样式
│   ├── types/                          # 全局共享 TypeScript 类型
│   └── ui/                             # 书架页、阅读页（滚动/分页引擎、抽屉面板）与弹窗组件
└── tests/
    ├── fixtures/                       # EPUB / TXT 测试样本生成器
    ├── unit/                           # Vitest 单元测试
    └── e2e/                            # Playwright 端到端测试
```

## 相关文档

- [产品设计文档](./docs/product-design.md)
- [技术方案文档](./docs/technical-design.md)

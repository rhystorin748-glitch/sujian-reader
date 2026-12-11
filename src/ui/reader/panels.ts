import type {
  Bookmark,
  ComicDirection,
  ComicFitMode,
  ComicReadingMode,
  ReaderFontFamily,
  ReaderSettings,
  ReaderTheme,
  ReadingMode,
  TocItem,
} from '../../types/index.js';

export type ActivePanel = 'toc' | 'bookmarks' | 'settings' | null;

export interface PanelsCallbacks {
  onClose: () => void;
  onSelectToc: (item: TocItem) => void;
  onSelectBookmark: (bookmark: Bookmark) => void;
  onDeleteBookmark: (bookmarkId: string) => void;
  onToggleCurrentBookmark: () => void;
  onUpdateSettings: (patch: Partial<ReaderSettings>) => void;
}

function formatBookmarkTime(timestamp: number): string {
  const date = new Date(timestamp);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export class ReaderPanels {
  private readonly backdrop: HTMLDivElement;
  private readonly drawer: HTMLElement;
  private readonly titleEl: HTMLHeadingElement;
  private readonly bodyEl: HTMLDivElement;
  private readonly callbacks: PanelsCallbacks;

  private activePanel: ActivePanel = null;
  private isComicSettings = false;

  constructor(host: HTMLElement, callbacks: PanelsCallbacks) {
    this.callbacks = callbacks;

    this.backdrop = document.createElement('div');
    this.backdrop.className = 'panel-backdrop';
    this.backdrop.dataset.testid = 'panel-backdrop';
    this.backdrop.addEventListener('click', () => this.callbacks.onClose());

    this.drawer = document.createElement('aside');
    this.drawer.className = 'reader-drawer';
    this.drawer.setAttribute('role', 'dialog');
    this.drawer.setAttribute('aria-modal', 'true');
    this.drawer.dataset.testid = 'reader-drawer';

    const header = document.createElement('div');
    header.className = 'drawer-header';

    this.titleEl = document.createElement('h2');
    this.titleEl.className = 'drawer-title';

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'btn-icon';
    closeBtn.setAttribute('aria-label', '关闭面板');
    closeBtn.dataset.testid = 'drawer-close-btn';
    closeBtn.textContent = '✕';
    closeBtn.addEventListener('click', () => this.callbacks.onClose());

    header.append(this.titleEl, closeBtn);

    this.bodyEl = document.createElement('div');
    this.bodyEl.className = 'drawer-body';

    this.drawer.append(header, this.bodyEl);
    host.append(this.backdrop, this.drawer);
  }

  getActivePanel(): ActivePanel {
    return this.activePanel;
  }

  close(): void {
    this.activePanel = null;
    this.backdrop.classList.remove('is-open');
    this.drawer.classList.remove('is-open');
  }

  openToc(toc: TocItem[], currentChapterIndex: number): void {
    this.activePanel = 'toc';
    this.titleEl.textContent = '目录';
    this.drawer.setAttribute('aria-label', '章节目录');
    this.bodyEl.innerHTML = '';

    const list = document.createElement('ul');
    list.className = 'toc-list';
    list.dataset.testid = 'toc-list';

    let activeBtn: HTMLButtonElement | null = null;

    for (const item of toc) {
      const li = document.createElement('li');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'toc-item-btn';
      btn.dataset.testid = 'toc-item';
      btn.style.paddingLeft = `${12 + Math.min(item.level, 4) * 16}px`;
      btn.textContent = item.title;

      if (item.chapterIndex === currentChapterIndex && !activeBtn) {
        btn.classList.add('is-active');
        btn.setAttribute('aria-current', 'true');
        activeBtn = btn;
      }

      btn.addEventListener('click', () => this.callbacks.onSelectToc(item));
      li.appendChild(btn);
      list.appendChild(li);
    }

    this.bodyEl.appendChild(list);
    this.show();

    if (activeBtn) {
      window.requestAnimationFrame(() => {
        activeBtn?.scrollIntoView?.({ block: 'center' });
      });
    }
  }

  openBookmarks(bookmarks: Bookmark[], hasBookmarkAtCurrent: boolean): void {
    this.activePanel = 'bookmarks';
    this.titleEl.textContent = '书签';
    this.drawer.setAttribute('aria-label', '书签列表');
    this.bodyEl.innerHTML = '';

    const topRow = document.createElement('div');
    topRow.className = 'bookmark-panel-top';

    const countEl = document.createElement('span');
    countEl.className = 'bookmark-count';
    countEl.textContent = `共 ${bookmarks.length} 条书签`;

    const addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = hasBookmarkAtCurrent ? 'btn btn-secondary' : 'btn btn-primary';
    addBtn.textContent = hasBookmarkAtCurrent ? '移除当前位置书签' : '+ 添加当前书签';
    addBtn.dataset.testid = 'panel-toggle-bookmark-btn';
    addBtn.addEventListener('click', () => this.callbacks.onToggleCurrentBookmark());

    topRow.append(countEl, addBtn);
    this.bodyEl.appendChild(topRow);

    if (bookmarks.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'panel-empty';
      empty.dataset.testid = 'bookmarks-empty';
      empty.textContent = '还没有书签。点击上方按钮或顶部工具栏书签图标，即可记录当前阅读位置。';
      this.bodyEl.appendChild(empty);
      this.show();
      return;
    }

    const list = document.createElement('ul');
    list.className = 'bookmark-list';
    list.dataset.testid = 'bookmark-list';

    for (const bm of bookmarks) {
      const li = document.createElement('li');
      li.className = 'bookmark-item';
      li.dataset.testid = 'bookmark-item';
      li.tabIndex = 0;

      const header = document.createElement('div');
      header.className = 'bookmark-item-header';

      const chapterSpan = document.createElement('span');
      chapterSpan.className = 'bookmark-chapter';
      chapterSpan.textContent = bm.chapterTitle;

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'bookmark-delete-btn';
      delBtn.textContent = '删除';
      delBtn.dataset.testid = 'bookmark-delete-btn';
      delBtn.addEventListener('click', (event) => {
        event.stopPropagation();
        this.callbacks.onDeleteBookmark(bm.id);
      });

      header.append(chapterSpan, delBtn);

      const excerptEl = document.createElement('p');
      excerptEl.className = 'bookmark-excerpt';
      excerptEl.textContent = bm.excerpt;

      const timeEl = document.createElement('span');
      timeEl.className = 'bookmark-time';
      timeEl.textContent = formatBookmarkTime(bm.createdAt);

      li.append(header, excerptEl, timeEl);
      li.addEventListener('click', () => this.callbacks.onSelectBookmark(bm));
      li.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          this.callbacks.onSelectBookmark(bm);
        }
      });

      list.appendChild(li);
    }

    this.bodyEl.appendChild(list);
    this.show();
  }

  openSettings(settings: ReaderSettings, options?: { isComic?: boolean }): void {
    this.activePanel = 'settings';
    this.isComicSettings = Boolean(options?.isComic);
    this.titleEl.textContent = this.isComicSettings ? '漫画阅读设置' : '排版与护眼';
    this.drawer.setAttribute('aria-label', this.isComicSettings ? '漫画阅读设置' : '排版与护眼设置');
    if (this.isComicSettings) {
      this.renderComicSettingsContent(settings);
    } else {
      this.renderSettingsContent(settings);
    }
    this.show();
  }

  refreshSettingsIfOpen(settings: ReaderSettings, options?: { isComic?: boolean }): void {
    if (this.activePanel === 'settings') {
      const isComic = options?.isComic ?? this.isComicSettings;
      this.isComicSettings = isComic;
      if (isComic) {
        this.renderComicSettingsContent(settings);
      } else {
        this.renderSettingsContent(settings);
      }
    }
  }

  private renderThemeGroup(settings: ReaderSettings, label: string): HTMLDivElement {
    const themeGroup = document.createElement('div');
    themeGroup.className = 'settings-group';
    themeGroup.innerHTML = `<div class="settings-label"><span>${label}</span></div>`;
    const themeControl = document.createElement('div');
    themeControl.className = 'segmented-control';
    const themeOptions: { value: ReaderTheme; label: string; swatch: string }[] = [
      { value: 'light', label: '白纸', swatch: 'is-light' },
      { value: 'sepia', label: '米黄', swatch: 'is-sepia' },
      { value: 'dark', label: '夜间', swatch: 'is-dark' },
    ];
    for (const opt of themeOptions) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `segmented-btn${settings.theme === opt.value ? ' is-active' : ''}`;
      btn.dataset.testid = `theme-${opt.value}`;
      btn.innerHTML = `<span class="theme-swatch ${opt.swatch}" aria-hidden="true"></span><span>${opt.label}</span>`;
      btn.addEventListener('click', () => this.callbacks.onUpdateSettings({ theme: opt.value }));
      themeControl.appendChild(btn);
    }
    themeGroup.appendChild(themeControl);
    return themeGroup;
  }

  private renderComicSettingsContent(settings: ReaderSettings): void {
    this.bodyEl.innerHTML = '';

    // 1. 漫画阅读模式
    this.bodyEl.appendChild(
      this.buildSegmentedGroup<ComicReadingMode>(
        '阅读模式',
        [
          { value: 'strip', label: '条漫滚动', testId: 'comic-mode-strip' },
          { value: 'single', label: '单页翻页', testId: 'comic-mode-single' },
        ],
        settings.comicMode,
        (comicMode) => this.callbacks.onUpdateSettings({ comicMode }),
      ),
    );

    // 2. 翻页方向（单页模式）
    this.bodyEl.appendChild(
      this.buildSegmentedGroup<ComicDirection>(
        '翻页方向（单页）',
        [
          { value: 'ltr', label: '从左到右', testId: 'comic-dir-ltr' },
          { value: 'rtl', label: '日漫从右到左', testId: 'comic-dir-rtl' },
        ],
        settings.comicDirection,
        (comicDirection) => this.callbacks.onUpdateSettings({ comicDirection }),
      ),
    );

    // 3. 画面适配
    this.bodyEl.appendChild(
      this.buildSegmentedGroup<ComicFitMode>(
        '画面适配',
        [
          { value: 'width', label: '适应宽度', testId: 'comic-fit-width' },
          { value: 'contain', label: '适应屏幕', testId: 'comic-fit-contain' },
        ],
        settings.comicFit,
        (comicFit) => this.callbacks.onUpdateSettings({ comicFit }),
      ),
    );

    // 4. 背景主题
    this.bodyEl.appendChild(this.renderThemeGroup(settings, '背景主题'));
  }

  private renderSettingsContent(settings: ReaderSettings): void {
    this.bodyEl.innerHTML = '';

    // 1. 阅读模式
    this.bodyEl.appendChild(
      this.buildSegmentedGroup<ReadingMode>(
        '阅读模式',
        [
          { value: 'cards', label: '轻笺', testId: 'mode-cards' },
          { value: 'scroll', label: '滚动', testId: 'mode-scroll' },
          { value: 'paginated', label: '分页', testId: 'mode-paginated' },
        ],
        settings.mode,
        (mode) => this.callbacks.onUpdateSettings({ mode }),
      ),
    );

    // 2. 阅读主题
    this.bodyEl.appendChild(this.renderThemeGroup(settings, '阅读主题'));

    // 3. 字体切换
    this.bodyEl.appendChild(
      this.buildSegmentedGroup<ReaderFontFamily>(
        '字体风格',
        [
          { value: 'system', label: '系统默认', testId: 'font-system' },
          { value: 'serif', label: '衬线体', testId: 'font-serif' },
          { value: 'sans', label: '无衬线', testId: 'font-sans' },
        ],
        settings.fontFamily,
        (fontFamily) => this.callbacks.onUpdateSettings({ fontFamily }),
      ),
    );

    // 4. 字号大小
    this.bodyEl.appendChild(
      this.buildRangeGroup({
        label: '字号大小',
        displayValue: `${settings.fontSize} px`,
        min: 14,
        max: 28,
        step: 1,
        value: settings.fontSize,
        decTestId: 'font-size-dec',
        incTestId: 'font-size-inc',
        rangeTestId: 'font-size-range',
        onChange: (fontSize) => this.callbacks.onUpdateSettings({ fontSize }),
      }),
    );

    // 5. 行距
    this.bodyEl.appendChild(
      this.buildRangeGroup({
        label: '行距',
        displayValue: settings.lineHeight.toFixed(1),
        min: 1.4,
        max: 2.2,
        step: 0.1,
        value: settings.lineHeight,
        decTestId: 'line-height-dec',
        incTestId: 'line-height-inc',
        rangeTestId: 'line-height-range',
        onChange: (lineHeight) =>
          this.callbacks.onUpdateSettings({ lineHeight: Math.round(lineHeight * 10) / 10 }),
      }),
    );

    // 6. 版心宽度
    this.bodyEl.appendChild(
      this.buildSegmentedGroup<number>(
        '版心宽度',
        [
          { value: 640, label: '窄版', testId: 'width-640' },
          { value: 760, label: '适中', testId: 'width-760' },
          { value: 900, label: '宽版', testId: 'width-900' },
        ],
        settings.contentWidth,
        (contentWidth) => this.callbacks.onUpdateSettings({ contentWidth }),
      ),
    );
  }

  private buildSegmentedGroup<T>(
    label: string,
    options: { value: T; label: string; testId: string }[],
    current: T,
    onSelect: (value: T) => void,
  ): HTMLDivElement {
    const group = document.createElement('div');
    group.className = 'settings-group';
    group.innerHTML = `<div class="settings-label"><span>${label}</span></div>`;

    const control = document.createElement('div');
    control.className = 'segmented-control';
    for (const opt of options) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `segmented-btn${opt.value === current ? ' is-active' : ''}`;
      btn.textContent = opt.label;
      btn.dataset.testid = opt.testId;
      btn.addEventListener('click', () => onSelect(opt.value));
      control.appendChild(btn);
    }

    group.appendChild(control);
    return group;
  }

  private buildRangeGroup(opts: {
    label: string;
    displayValue: string;
    min: number;
    max: number;
    step: number;
    value: number;
    decTestId: string;
    incTestId: string;
    rangeTestId: string;
    onChange: (next: number) => void;
  }): HTMLDivElement {
    const group = document.createElement('div');
    group.className = 'settings-group';

    const labelRow = document.createElement('div');
    labelRow.className = 'settings-label';
    labelRow.innerHTML = `<span>${opts.label}</span><span class="settings-value">${opts.displayValue}</span>`;

    const row = document.createElement('div');
    row.className = 'stepper-row';

    const decBtn = document.createElement('button');
    decBtn.type = 'button';
    decBtn.className = 'stepper-btn';
    decBtn.textContent = '−';
    decBtn.disabled = opts.value <= opts.min;
    decBtn.dataset.testid = opts.decTestId;
    decBtn.setAttribute('aria-label', `减小${opts.label}`);
    decBtn.addEventListener('click', () =>
      opts.onChange(Math.max(opts.min, Number((opts.value - opts.step).toFixed(2)))),
    );

    const range = document.createElement('input');
    range.type = 'range';
    range.min = String(opts.min);
    range.max = String(opts.max);
    range.step = String(opts.step);
    range.value = String(opts.value);
    range.dataset.testid = opts.rangeTestId;
    range.setAttribute('aria-label', opts.label);
    range.addEventListener('input', () => opts.onChange(Number(range.value)));

    const incBtn = document.createElement('button');
    incBtn.type = 'button';
    incBtn.className = 'stepper-btn';
    incBtn.textContent = '+';
    incBtn.disabled = opts.value >= opts.max;
    incBtn.dataset.testid = opts.incTestId;
    incBtn.setAttribute('aria-label', `增大${opts.label}`);
    incBtn.addEventListener('click', () =>
      opts.onChange(Math.min(opts.max, Number((opts.value + opts.step).toFixed(2)))),
    );

    row.append(decBtn, range, incBtn);
    group.append(labelRow, row);
    return group;
  }

  private show(): void {
    this.backdrop.classList.add('is-open');
    this.drawer.classList.add('is-open');
  }
}

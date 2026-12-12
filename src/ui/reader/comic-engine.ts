import type {
  ComicChapter,
  ComicDirection,
  ComicFitMode,
  ComicReadingMode,
} from '../../types/index.js';
import { clampRatio } from '../../core/progress.js';
import { canElementConsumeWheel, WheelPager } from './wheel-pager.js';

export interface ComicEngineOptions {
  mode: ComicReadingMode;
  direction: ComicDirection;
  fit: ComicFitMode;
  onRatioChange: (ratio: number) => void;
  onRequestPrevChapter: () => void;
  onRequestNextChapter: () => void;
  onToggleChrome: () => void;
}

export interface ComicRenderInput {
  chapter: ComicChapter;
  chapterIndex: number;
  totalChapters: number;
  initialRatio: number;
}

const STRIP_PRELOAD_BEFORE = 2;
const STRIP_PRELOAD_AFTER = 3;
const STRIP_RELEASE_DISTANCE = 10;
const SINGLE_PRELOAD_RADIUS = 2;

export class ComicEngine {
  private readonly host: HTMLElement;
  private readonly callbacks: Pick<
    ComicEngineOptions,
    'onRatioChange' | 'onRequestPrevChapter' | 'onRequestNextChapter' | 'onToggleChrome'
  >;

  private mode: ComicReadingMode;
  private direction: ComicDirection;
  private fit: ComicFitMode;

  private chapter: ComicChapter | null = null;
  private chapterIndex = 0;
  private totalChapters = 1;
  private currentPageIndex = 0;

  private stripScroller: HTMLDivElement | null = null;
  private stripPageEls: HTMLDivElement[] = [];
  private stripObserver: IntersectionObserver | null = null;
  private scrollRaf: number | null = null;

  private singleViewport: HTMLDivElement | null = null;
  private singleImgEl: HTMLImageElement | null = null;
  private singlePlaceholderEl: HTMLDivElement | null = null;
  private singleRenderToken = 0;
  private chapterRenderToken = 0;
  private destroyed = false;
  private readonly wheelPager: WheelPager;

  constructor(host: HTMLElement, options: ComicEngineOptions) {
    this.host = host;
    this.mode = options.mode;
    this.direction = options.direction;
    this.fit = options.fit;
    this.callbacks = {
      onRatioChange: options.onRatioChange,
      onRequestPrevChapter: options.onRequestPrevChapter,
      onRequestNextChapter: options.onRequestNextChapter,
      onToggleChrome: options.onToggleChrome,
    };
    this.wheelPager = new WheelPager({
      onNext: () => this.nextPage(),
      onPrev: () => this.prevPage(),
      shouldAllowNativeScroll: (_event, axis, delta) => {
        if (axis !== 'y' || !this.singleViewport) return false;
        return canElementConsumeWheel(this.singleViewport, 'y', delta);
      },
    });
  }

  private ratioToPageIndex(ratio: number, pageCount: number): number {
    if (pageCount <= 1) return 0;
    const clamped = clampRatio(ratio);
    return Math.max(0, Math.min(pageCount - 1, Math.round(clamped * (pageCount - 1))));
  }

  private pageIndexToRatio(pageIndex: number, pageCount: number): number {
    if (pageCount <= 1) return 0;
    return clampRatio(pageIndex / (pageCount - 1));
  }

  renderChapter(input: ComicRenderInput): void {
    this.chapterRenderToken++;
    this.teardownCurrentView();
    this.releaseChapterUrls(this.chapter);

    this.chapter = input.chapter;
    this.chapterIndex = input.chapterIndex;
    this.totalChapters = Math.max(1, input.totalChapters);
    this.currentPageIndex = this.ratioToPageIndex(input.initialRatio, input.chapter.pages.length);

    if (this.mode === 'single') {
      this.mountSingleMode();
    } else {
      this.mountStripMode();
    }
  }

  updateSettings(patch: {
    mode?: ComicReadingMode;
    direction?: ComicDirection;
    fit?: ComicFitMode;
  }): void {
    const prevMode = this.mode;
    if (patch.mode) this.mode = patch.mode;
    if (patch.direction) this.direction = patch.direction;
    if (patch.fit) this.fit = patch.fit;

    if (!this.chapter) return;

    if (this.mode !== prevMode) {
      const savedRatio = this.pageIndexToRatio(this.currentPageIndex, this.chapter.pages.length);
      this.renderChapter({
        chapter: this.chapter,
        chapterIndex: this.chapterIndex,
        totalChapters: this.totalChapters,
        initialRatio: savedRatio,
      });
      return;
    }

    if (this.mode === 'single' && this.singleViewport) {
      this.singleViewport.classList.toggle('is-fit-contain', this.fit === 'contain');
      this.singleViewport.classList.toggle('is-fit-width', this.fit === 'width');
      this.singleViewport.dataset.direction = this.direction;
    } else if (this.mode === 'strip' && this.stripScroller) {
      this.stripScroller.classList.toggle('is-fit-contain', this.fit === 'contain');
      this.stripScroller.classList.toggle('is-fit-width', this.fit === 'width');
    }
  }

  goToRatio(ratio: number): void {
    if (!this.chapter || this.chapter.pages.length === 0) return;
    const targetIdx = this.ratioToPageIndex(ratio, this.chapter.pages.length);
    this.goToPage(targetIdx, true);
  }

  nextPage(): void {
    if (!this.chapter) return;
    if (this.currentPageIndex < this.chapter.pages.length - 1) {
      this.goToPage(this.currentPageIndex + 1, true);
    } else {
      this.callbacks.onRequestNextChapter();
    }
  }

  prevPage(): void {
    if (!this.chapter) return;
    if (this.currentPageIndex > 0) {
      this.goToPage(this.currentPageIndex - 1, true);
    } else {
      this.callbacks.onRequestPrevChapter();
    }
  }

  /** 按视觉方向翻页（如点击左/右或按左右方向键） */
  stepVisualLeft(): void {
    if (this.direction === 'rtl') {
      this.nextPage();
    } else {
      this.prevPage();
    }
  }

  stepVisualRight(): void {
    if (this.direction === 'rtl') {
      this.prevPage();
    } else {
      this.nextPage();
    }
  }

  getStatusText(): string {
    const total = this.chapter?.pages.length ?? 0;
    if (total === 0) return '0 / 0 页';
    return `第 ${this.currentPageIndex + 1} / ${total} 页`;
  }

  getVisibleExcerpt(): string {
    if (!this.chapter || this.chapter.pages.length === 0) return '';
    const page = this.chapter.pages[this.currentPageIndex];
    const pageNum = this.currentPageIndex + 1;
    return page ? `第 ${pageNum} 页 · ${page.name}` : `第 ${pageNum} 页`;
  }

  destroy(): void {
    this.destroyed = true;
    this.chapterRenderToken++;
    this.singleRenderToken++;
    this.teardownCurrentView();
    this.releaseChapterUrls(this.chapter);
    this.chapter = null;
    this.host.innerHTML = '';
  }

  private goToPage(targetIndex: number, notify: boolean): void {
    if (!this.chapter || this.chapter.pages.length === 0) return;
    const clamped = Math.max(0, Math.min(this.chapter.pages.length - 1, targetIndex));
    this.currentPageIndex = clamped;

    if (this.mode === 'single') {
      void this.renderSinglePage(clamped);
    } else if (this.stripPageEls[clamped]) {
      this.ensureStripWindowLoaded(clamped);
      this.stripPageEls[clamped]!.scrollIntoView?.({ behavior: 'auto', block: 'start' });
    }

    if (notify) {
      this.callbacks.onRatioChange(
        this.pageIndexToRatio(this.currentPageIndex, this.chapter.pages.length),
      );
    }
  }

  private mountStripMode(): void {
    if (!this.chapter) return;
    const chapter = this.chapter;
    const renderToken = this.chapterRenderToken;

    const scroller = document.createElement('div');
    scroller.className = `comic-strip-container ${this.fit === 'contain' ? 'is-fit-contain' : 'is-fit-width'}`;
    scroller.dataset.testid = 'comic-strip-container';

    const list = document.createElement('div');
    list.className = 'comic-strip-list';

    this.stripPageEls = [];

    for (let i = 0; i < chapter.pages.length; i++) {
      const pageWrap = document.createElement('div');
      pageWrap.className = 'comic-strip-page';
      pageWrap.dataset.pageIndex = String(i);
      pageWrap.dataset.testid = 'comic-page';

      const placeholder = document.createElement('div');
      placeholder.className = 'comic-page-placeholder';
      placeholder.textContent = `加载第 ${i + 1} 页…`;

      const img = document.createElement('img');
      img.className = 'comic-page-img';
      img.alt = `${chapter.title} 第 ${i + 1} 页`;
      img.decoding = 'async';
      img.dataset.testid = 'comic-page-img';

      pageWrap.append(placeholder, img);
      list.appendChild(pageWrap);
      this.stripPageEls.push(pageWrap);
    }

    const nav = document.createElement('nav');
    nav.className = 'chapter-nav comic-chapter-nav';
    nav.setAttribute('aria-label', '漫画分话切换');

    const prevBtn = document.createElement('button');
    prevBtn.type = 'button';
    prevBtn.className = 'btn btn-secondary';
    prevBtn.textContent = '← 上一话';
    prevBtn.disabled = this.chapterIndex <= 0;
    prevBtn.dataset.testid = 'comic-prev-chapter-btn';
    prevBtn.addEventListener('click', () => this.callbacks.onRequestPrevChapter());

    const chapterInfo = document.createElement('span');
    chapterInfo.className = 'comic-nav-info';
    chapterInfo.textContent = `${this.chapterIndex + 1} / ${this.totalChapters} 话 · 共 ${chapter.pages.length} 页`;

    const nextBtn = document.createElement('button');
    nextBtn.type = 'button';
    nextBtn.className = 'btn btn-secondary';
    nextBtn.textContent = '下一话 →';
    nextBtn.disabled = this.chapterIndex >= this.totalChapters - 1;
    nextBtn.dataset.testid = 'comic-next-chapter-btn';
    nextBtn.addEventListener('click', () => this.callbacks.onRequestNextChapter());

    nav.append(prevBtn, chapterInfo, nextBtn);

    scroller.append(list, nav);
    this.host.innerHTML = '';
    this.host.appendChild(scroller);
    this.stripScroller = scroller;

    // 使用 IntersectionObserver 辅助触发进入视野的页面加载
    if (typeof IntersectionObserver !== 'undefined') {
      this.stripObserver = new IntersectionObserver(
        (entries) => {
          if (this.destroyed || renderToken !== this.chapterRenderToken) return;
          for (const entry of entries) {
            if (!entry.isIntersecting) continue;
            const idx = Number((entry.target as HTMLElement).dataset.pageIndex);
            if (Number.isInteger(idx)) {
              void this.loadStripPage(idx, renderToken);
            }
          }
        },
        { root: scroller, rootMargin: '600px 0px' },
      );
      for (const el of this.stripPageEls) {
        this.stripObserver.observe(el);
      }
    }

    scroller.addEventListener('scroll', this.handleStripScroll, { passive: true });

    this.ensureStripWindowLoaded(this.currentPageIndex);
    if (this.currentPageIndex > 0) {
      window.requestAnimationFrame(() => {
        if (this.destroyed || renderToken !== this.chapterRenderToken) return;
        this.stripPageEls[this.currentPageIndex]?.scrollIntoView?.({
          behavior: 'auto',
          block: 'start',
        });
      });
    }
  }

  private readonly handleStripScroll = (): void => {
    if (this.scrollRaf !== null) return;
    this.scrollRaf = window.requestAnimationFrame(() => {
      this.scrollRaf = null;
      if (this.destroyed || !this.stripScroller || !this.chapter) return;

      const scrollerRect = this.stripScroller.getBoundingClientRect();
      const anchorY = scrollerRect.top + Math.min(180, scrollerRect.height * 0.35);

      let activeIdx = this.currentPageIndex;
      let bestDistance = Number.POSITIVE_INFINITY;

      for (let i = 0; i < this.stripPageEls.length; i++) {
        const rect = this.stripPageEls[i]!.getBoundingClientRect();
        if (rect.top <= anchorY && rect.bottom >= anchorY) {
          activeIdx = i;
          bestDistance = 0;
          break;
        }
        const dist = Math.min(Math.abs(rect.top - anchorY), Math.abs(rect.bottom - anchorY));
        if (dist < bestDistance) {
          bestDistance = dist;
          activeIdx = i;
        }
      }

      if (activeIdx !== this.currentPageIndex) {
        this.currentPageIndex = activeIdx;
        this.ensureStripWindowLoaded(activeIdx);
        this.callbacks.onRatioChange(
          this.pageIndexToRatio(activeIdx, this.chapter.pages.length),
        );
      }
    });
  };

  private ensureStripWindowLoaded(centerIndex: number): void {
    if (!this.chapter) return;
    const renderToken = this.chapterRenderToken;
    const total = this.chapter.pages.length;

    const start = Math.max(0, centerIndex - STRIP_PRELOAD_BEFORE);
    const end = Math.min(total - 1, centerIndex + STRIP_PRELOAD_AFTER);
    for (let i = start; i <= end; i++) {
      void this.loadStripPage(i, renderToken);
    }

    // 释放远离当前视野的图片 Blob URL，控制大体积漫画内存占用
    for (let i = 0; i < total; i++) {
      if (Math.abs(i - centerIndex) > STRIP_RELEASE_DISTANCE) {
        const pageEl = this.stripPageEls[i];
        const img = pageEl?.querySelector<HTMLImageElement>('img.comic-page-img');
        if (img && img.getAttribute('src')) {
          img.removeAttribute('src');
          pageEl?.classList.remove('is-loaded');
        }
        this.chapter.pages[i]?.releaseUrl();
      }
    }
  }

  private async loadStripPage(pageIndex: number, renderToken: number): Promise<void> {
    if (!this.chapter || renderToken !== this.chapterRenderToken) return;
    const page = this.chapter.pages[pageIndex];
    const pageEl = this.stripPageEls[pageIndex];
    if (!page || !pageEl) return;

    const img = pageEl.querySelector<HTMLImageElement>('img.comic-page-img');
    const placeholder = pageEl.querySelector<HTMLDivElement>('.comic-page-placeholder');
    if (!img || img.getAttribute('src')) return;

    try {
      const url = await page.loadUrl();
      if (this.destroyed || renderToken !== this.chapterRenderToken) return;
      img.onload = () => {
        pageEl.classList.add('is-loaded');
      };
      img.onerror = () => {
        if (placeholder) placeholder.textContent = `第 ${pageIndex + 1} 页图片解码失败`;
      };
      img.src = url;
      if (img.complete && img.naturalWidth > 0) {
        pageEl.classList.add('is-loaded');
      }
    } catch {
      if (placeholder && renderToken === this.chapterRenderToken) {
        placeholder.textContent = `第 ${pageIndex + 1} 页加载失败`;
      }
    }
  }

  private mountSingleMode(): void {
    const viewport = document.createElement('div');
    viewport.className = `comic-single-viewport ${this.fit === 'contain' ? 'is-fit-contain' : 'is-fit-width'}`;
    viewport.dataset.testid = 'comic-single-viewport';
    viewport.dataset.direction = this.direction;

    const frame = document.createElement('div');
    frame.className = 'comic-single-frame';

    const placeholder = document.createElement('div');
    placeholder.className = 'comic-page-placeholder';
    placeholder.textContent = '正在加载漫画页面…';

    const img = document.createElement('img');
    img.className = 'comic-single-img';
    img.decoding = 'async';
    img.dataset.testid = 'comic-single-img';

    frame.append(placeholder, img);

    const prevZone = document.createElement('button');
    prevZone.type = 'button';
    prevZone.className = 'comic-tap-zone comic-tap-left';
    prevZone.setAttribute('aria-label', '向左翻页');
    prevZone.dataset.testid = 'comic-tap-left';
    prevZone.addEventListener('click', (event) => {
      event.stopPropagation();
      this.stepVisualLeft();
    });

    const centerZone = document.createElement('button');
    centerZone.type = 'button';
    centerZone.className = 'comic-tap-zone comic-tap-center';
    centerZone.setAttribute('aria-label', '切换工具栏显隐');
    centerZone.dataset.testid = 'comic-tap-center';
    centerZone.addEventListener('click', (event) => {
      event.stopPropagation();
      this.callbacks.onToggleChrome();
    });

    const nextZone = document.createElement('button');
    nextZone.type = 'button';
    nextZone.className = 'comic-tap-zone comic-tap-right';
    nextZone.setAttribute('aria-label', '向右翻页');
    nextZone.dataset.testid = 'comic-tap-right';
    nextZone.addEventListener('click', (event) => {
      event.stopPropagation();
      this.stepVisualRight();
    });

    viewport.append(frame, prevZone, centerZone, nextZone);
    this.host.innerHTML = '';
    this.host.appendChild(viewport);

    this.singleViewport = viewport;
    this.singleImgEl = img;
    this.singlePlaceholderEl = placeholder;
    this.wheelPager.reset();
    viewport.addEventListener('wheel', this.handleSingleWheel, { passive: false });

    void this.renderSinglePage(this.currentPageIndex);
  }

  private readonly handleSingleWheel = (event: WheelEvent): void => {
    this.wheelPager.handleWheel(event);
  };

  private async renderSinglePage(pageIndex: number): Promise<void> {
    if (!this.chapter || !this.singleImgEl || !this.singleViewport) return;
    const page = this.chapter.pages[pageIndex];
    if (!page) return;

    const token = ++this.singleRenderToken;
    const img = this.singleImgEl;
    const placeholder = this.singlePlaceholderEl;

    this.singleViewport.scrollTop = 0;
    this.singleViewport.classList.remove('is-loaded');
    if (placeholder) {
      placeholder.textContent = `加载第 ${pageIndex + 1} 页…`;
    }

    try {
      const url = await page.loadUrl();
      if (this.destroyed || token !== this.singleRenderToken || !this.singleImgEl) return;
      img.alt = `${this.chapter.title} 第 ${pageIndex + 1} 页`;
      img.onload = () => {
        if (token === this.singleRenderToken) {
          this.singleViewport?.classList.add('is-loaded');
        }
      };
      img.onerror = () => {
        if (token === this.singleRenderToken && placeholder) {
          placeholder.textContent = `第 ${pageIndex + 1} 页图片解码失败`;
        }
      };
      img.src = url;
      if (img.complete && img.naturalWidth > 0) {
        this.singleViewport.classList.add('is-loaded');
      }

      // 预加载相邻页，并释放远端页
      this.preloadSingleNeighbors(pageIndex);
    } catch {
      if (token === this.singleRenderToken && placeholder) {
        placeholder.textContent = `第 ${pageIndex + 1} 页加载失败`;
      }
    }
  }

  private preloadSingleNeighbors(centerIndex: number): void {
    if (!this.chapter) return;
    const total = this.chapter.pages.length;
    const start = Math.max(0, centerIndex - SINGLE_PRELOAD_RADIUS);
    const end = Math.min(total - 1, centerIndex + SINGLE_PRELOAD_RADIUS);

    for (let i = start; i <= end; i++) {
      if (i !== centerIndex) {
        void this.chapter.pages[i]?.loadUrl().catch(() => {});
      }
    }

    for (let i = 0; i < total; i++) {
      if (Math.abs(i - centerIndex) > SINGLE_PRELOAD_RADIUS + 2) {
        this.chapter.pages[i]?.releaseUrl();
      }
    }
  }

  private teardownCurrentView(): void {
    if (this.scrollRaf !== null) {
      window.cancelAnimationFrame(this.scrollRaf);
      this.scrollRaf = null;
    }
    this.stripObserver?.disconnect();
    this.stripObserver = null;
    if (this.stripScroller) {
      this.stripScroller.removeEventListener('scroll', this.handleStripScroll);
      this.stripScroller = null;
    }
    this.stripPageEls = [];
    if (this.singleViewport) {
      this.singleViewport.removeEventListener('wheel', this.handleSingleWheel);
      this.singleViewport = null;
    }
    this.wheelPager.reset();
    this.singleImgEl = null;
    this.singlePlaceholderEl = null;
  }

  private releaseChapterUrls(chapter: ComicChapter | null): void {
    if (!chapter) return;
    for (const page of chapter.pages) {
      page.releaseUrl();
    }
  }
}

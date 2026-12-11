import { clampRatio, pageIndexToRatio, ratioToPageIndex } from '../../core/progress.js';
import { WheelPager } from './wheel-pager.js';

export interface PagedRenderParams {
  html: string;
  initialRatio: number;
  anchor?: string;
}

export interface PagedEngineCallbacks {
  onRatioChange: (ratio: number, pageIndex: number, totalPages: number) => void;
  onRequestPrevChapter: () => void;
  onRequestNextChapter: () => void;
  onToggleChrome: () => void;
  onInternalLink: (target: string) => void;
}

const COLUMN_GAP = 48;

function trimExcerpt(text: string): string {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  if (cleaned.length <= 60) return cleaned;
  return `${cleaned.slice(0, 60)}…`;
}

export class PagedEngine {
  private readonly viewport: HTMLDivElement;
  private readonly frame: HTMLDivElement;
  private readonly track: HTMLDivElement;
  private readonly article: HTMLElement;
  private readonly callbacks: PagedEngineCallbacks;

  private pageStride = 600 + COLUMN_GAP;
  private currentPage = 0;
  private totalPages = 1;
  private currentRatio = 0;
  private pointerDownPos: { x: number; y: number; pointerType: string } | null = null;
  private suppressNextClick = false;
  private resizeObserver: ResizeObserver | null = null;
  private readonly wheelPager: WheelPager;

  constructor(container: HTMLElement, callbacks: PagedEngineCallbacks) {
    this.callbacks = callbacks;

    this.viewport = document.createElement('div');
    this.viewport.className = 'paged-viewport';
    this.viewport.dataset.testid = 'paged-viewport';

    const prevHint = document.createElement('button');
    prevHint.type = 'button';
    prevHint.className = 'paged-hint-zone is-prev';
    prevHint.setAttribute('aria-label', '上一页');
    prevHint.dataset.testid = 'paged-prev-btn';
    prevHint.textContent = '‹';
    prevHint.addEventListener('click', (e) => {
      e.stopPropagation();
      this.prevPage();
    });

    const nextHint = document.createElement('button');
    nextHint.type = 'button';
    nextHint.className = 'paged-hint-zone is-next';
    nextHint.setAttribute('aria-label', '下一页');
    nextHint.dataset.testid = 'paged-next-btn';
    nextHint.textContent = '›';
    nextHint.addEventListener('click', (e) => {
      e.stopPropagation();
      this.nextPage();
    });

    this.frame = document.createElement('div');
    this.frame.className = 'paged-frame';

    this.track = document.createElement('div');
    this.track.className = 'paged-track';

    this.article = document.createElement('article');
    this.article.className = 'reader-article';
    this.article.dataset.testid = 'reader-article';

    this.track.appendChild(this.article);
    this.frame.appendChild(this.track);
    this.viewport.append(prevHint, this.frame, nextHint);

    container.innerHTML = '';
    container.appendChild(this.viewport);

    this.wheelPager = new WheelPager({
      onNext: () => this.nextPage(),
      onPrev: () => this.prevPage(),
    });

    this.viewport.addEventListener('pointerdown', this.handlePointerDown);
    this.viewport.addEventListener('pointerup', this.handlePointerUp);
    this.viewport.addEventListener('click', this.handleViewportClick);
    this.viewport.addEventListener('wheel', this.handleWheel, { passive: false });

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => {
        this.recomputeLayout(this.currentRatio, false);
      });
      this.resizeObserver.observe(this.frame);
    }
  }

  renderChapter(params: PagedRenderParams): void {
    this.wheelPager.reset();
    this.article.innerHTML = params.html;
    this.currentRatio = clampRatio(params.initialRatio);

    for (const img of Array.from(this.article.querySelectorAll('img'))) {
      img.addEventListener(
        'load',
        () => {
          const prevTotal = this.totalPages;
          this.recomputeLayout(this.currentRatio, false);
          if (this.totalPages !== prevTotal) {
            this.callbacks.onRatioChange(this.currentRatio, this.currentPage, this.totalPages);
          }
        },
        { once: true },
      );
    }

    this.recomputeLayout(this.currentRatio, false);

    if (params.anchor) {
      const target = this.findAnchorElement(params.anchor);
      if (target) {
        const frameLeft = this.frame.getBoundingClientRect().left;
        const targetLeft = target.getBoundingClientRect().left;
        const offsetFromTrackStart = targetLeft - frameLeft + this.currentPage * this.pageStride;
        const targetPage = Math.max(
          0,
          Math.min(this.totalPages - 1, Math.floor(offsetFromTrackStart / this.pageStride)),
        );
        this.applyPage(targetPage, false, true);
        return;
      }
    }

    this.callbacks.onRatioChange(this.currentRatio, this.currentPage, this.totalPages);
  }

  nextPage(): void {
    if (this.currentPage < this.totalPages - 1) {
      this.applyPage(this.currentPage + 1, true, true);
    } else {
      this.callbacks.onRequestNextChapter();
    }
  }

  prevPage(): void {
    if (this.currentPage > 0) {
      this.applyPage(this.currentPage - 1, true, true);
    } else {
      this.callbacks.onRequestPrevChapter();
    }
  }

  goToRatio(ratio: number): void {
    const safeRatio = clampRatio(ratio);
    const targetPage = ratioToPageIndex(safeRatio, this.totalPages);
    this.applyPage(targetPage, false, true);
  }

  relayoutPreserveRatio(): void {
    this.recomputeLayout(this.currentRatio, true);
  }

  getRatio(): number {
    return this.currentRatio;
  }

  getStatusText(): string {
    return `第 ${this.currentPage + 1} / ${this.totalPages} 页`;
  }

  getVisibleExcerpt(): string {
    const frameRect = this.frame.getBoundingClientRect();
    const candidates = this.article.querySelectorAll('p, h1, h2, h3, blockquote, li');
    for (const el of Array.from(candidates)) {
      const text = el.textContent?.replace(/\s+/g, ' ').trim() ?? '';
      if (text.length < 4) continue;
      const rect = el.getBoundingClientRect();
      if (rect.right > frameRect.left + 8 && rect.left < frameRect.right - 8) {
        return trimExcerpt(text);
      }
    }
    const fallback = this.article.textContent?.replace(/\s+/g, ' ').trim() ?? '';
    return trimExcerpt(fallback || '（当前页）');
  }

  destroy(): void {
    this.viewport.removeEventListener('pointerdown', this.handlePointerDown);
    this.viewport.removeEventListener('pointerup', this.handlePointerUp);
    this.viewport.removeEventListener('click', this.handleViewportClick);
    this.viewport.removeEventListener('wheel', this.handleWheel);
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
  }

  private recomputeLayout(preserveRatio: number, notify: boolean): void {
    const measuredWidth = Math.max(240, Math.floor(this.frame.clientWidth));
    const measuredHeight = Math.max(200, Math.floor(this.frame.clientHeight));
    this.frame.style.setProperty('--paged-frame-height', `${measuredHeight}px`);
    this.pageStride = measuredWidth + COLUMN_GAP;

    this.track.style.width = `${measuredWidth}px`;
    this.track.style.columnWidth = `${measuredWidth}px`;
    this.track.style.columnGap = `${COLUMN_GAP}px`;

    // 强制重排获取最新横向总宽度
    const scrollWidth = this.track.scrollWidth;
    this.totalPages = Math.max(1, Math.ceil((scrollWidth + COLUMN_GAP - 2) / this.pageStride));

    const targetPage = ratioToPageIndex(preserveRatio, this.totalPages);
    this.applyPage(targetPage, false, notify);
  }

  private applyPage(pageIndex: number, animate: boolean, notify: boolean): void {
    const safePage = Math.max(0, Math.min(this.totalPages - 1, pageIndex));
    this.currentPage = safePage;
    this.currentRatio = pageIndexToRatio(safePage, this.totalPages);

    if (!animate) {
      this.track.classList.add('no-transition');
    } else {
      this.track.classList.remove('no-transition');
    }

    this.track.style.transform = `translateX(-${safePage * this.pageStride}px)`;

    if (!animate) {
      // 触发一次样式刷新后恢复后续翻页过渡
      void this.track.offsetWidth;
      this.track.classList.remove('no-transition');
    }

    if (notify) {
      this.callbacks.onRatioChange(this.currentRatio, this.currentPage, this.totalPages);
    }
  }

  private findAnchorElement(anchor: string): Element | null {
    const byId = this.article.querySelector(`[id="${CSS.escape(anchor)}"]`);
    if (byId) return byId;
    return this.article.querySelector(`a[name="${CSS.escape(anchor)}"]`);
  }

  private readonly handleWheel = (event: WheelEvent): void => {
    this.wheelPager.handleWheel(event);
  };

  private readonly handlePointerDown = (event: PointerEvent): void => {
    this.pointerDownPos = {
      x: event.clientX,
      y: event.clientY,
      pointerType: event.pointerType || 'mouse',
    };
    this.suppressNextClick = false;
  };

  private readonly handlePointerUp = (event: PointerEvent): void => {
    const start = this.pointerDownPos;
    if (!start || start.pointerType !== 'touch') return;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    const selectedText = window.getSelection()?.toString().trim();
    if (selectedText) return;

    if (Math.abs(dx) >= 48 && Math.abs(dx) > Math.abs(dy) * 1.4) {
      this.suppressNextClick = true;
      if (dx < 0) {
        this.nextPage();
      } else {
        this.prevPage();
      }
    }
  };

  private readonly handleViewportClick = (event: MouseEvent): void => {
    if (this.suppressNextClick) {
      this.suppressNextClick = false;
      return;
    }
    const target = event.target as HTMLElement | null;
    if (target?.closest('button')) return;

    const internalLink = target?.closest('a[data-epub-href]') as HTMLAnchorElement | null;
    if (internalLink) {
      event.preventDefault();
      const href = internalLink.getAttribute('data-epub-href');
      if (href) this.callbacks.onInternalLink(href);
      return;
    }

    if (target?.closest('a')) return;

    // 拖拽选字时不触发翻页或切换工具栏
    const dragDistance = this.pointerDownPos
      ? Math.hypot(event.clientX - this.pointerDownPos.x, event.clientY - this.pointerDownPos.y)
      : 0;
    const selectedText = window.getSelection()?.toString().trim();
    if (dragDistance > 6 && selectedText) return;

    const rect = this.viewport.getBoundingClientRect();
    const clickRatioX = (event.clientX - rect.left) / Math.max(1, rect.width);

    if (clickRatioX < 0.3) {
      this.prevPage();
    } else if (clickRatioX > 0.7) {
      this.nextPage();
    } else {
      this.callbacks.onToggleChrome();
    }
  };
}

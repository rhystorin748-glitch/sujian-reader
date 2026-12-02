import { clampRatio, ratioToScrollTop, scrollPositionToRatio } from '../../core/progress.js';

export interface ScrollRenderParams {
  html: string;
  chapterIndex: number;
  totalChapters: number;
  initialRatio: number;
  anchor?: string;
}

export interface ScrollEngineCallbacks {
  onRatioChange: (ratio: number) => void;
  onNavigateChapter: (delta: -1 | 1) => void;
  onInternalLink: (target: string) => void;
}

function trimExcerpt(text: string): string {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  if (cleaned.length <= 60) return cleaned;
  return `${cleaned.slice(0, 60)}…`;
}

export class ScrollEngine {
  private readonly viewport: HTMLDivElement;
  private readonly shell: HTMLDivElement;
  private readonly article: HTMLElement;
  private readonly topNav: HTMLDivElement;
  private readonly bottomNav: HTMLDivElement;
  private readonly callbacks: ScrollEngineCallbacks;

  private currentRatio = 0;
  private suppressScrollEvent = false;
  private resizeObserver: ResizeObserver | null = null;

  constructor(container: HTMLElement, callbacks: ScrollEngineCallbacks) {
    this.callbacks = callbacks;

    this.viewport = document.createElement('div');
    this.viewport.className = 'scroll-viewport';
    this.viewport.dataset.testid = 'scroll-viewport';

    this.shell = document.createElement('div');
    this.shell.className = 'scroll-content-shell';

    this.topNav = document.createElement('div');
    this.topNav.className = 'chapter-nav-bar is-top';

    this.article = document.createElement('article');
    this.article.className = 'reader-article';
    this.article.dataset.testid = 'reader-article';

    this.bottomNav = document.createElement('div');
    this.bottomNav.className = 'chapter-nav-bar';

    this.shell.append(this.topNav, this.article, this.bottomNav);
    this.viewport.appendChild(this.shell);
    container.innerHTML = '';
    container.appendChild(this.viewport);

    this.viewport.addEventListener('scroll', this.handleScroll, { passive: true });
    this.article.addEventListener('click', this.handleArticleClick);

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => {
        this.applyRatio(this.currentRatio, false);
      });
      this.resizeObserver.observe(this.viewport);
    }
  }

  renderChapter(params: ScrollRenderParams): void {
    this.article.innerHTML = params.html;
    this.renderNavButtons(params.chapterIndex, params.totalChapters);

    this.currentRatio = clampRatio(params.initialRatio);

    // 等待插图加载时也尽量保持位置
    for (const img of Array.from(this.article.querySelectorAll('img'))) {
      img.addEventListener(
        'load',
        () => {
          this.applyRatio(this.currentRatio, false);
        },
        { once: true },
      );
    }

    if (params.anchor) {
      const target = this.findAnchorElement(params.anchor);
      if (target) {
        this.suppressScrollEvent = true;
        target.scrollIntoView?.({ block: 'start' });
        this.currentRatio = scrollPositionToRatio(
          this.viewport.scrollTop,
          this.viewport.scrollHeight,
          this.viewport.clientHeight,
        );
        window.requestAnimationFrame(() => {
          this.suppressScrollEvent = false;
        });
        this.callbacks.onRatioChange(this.currentRatio);
        return;
      }
    }

    this.applyRatio(this.currentRatio, true);
  }

  goToRatio(ratio: number): void {
    this.currentRatio = clampRatio(ratio);
    this.applyRatio(this.currentRatio, true);
  }

  relayoutPreserveRatio(): void {
    this.applyRatio(this.currentRatio, false);
  }

  getRatio(): number {
    return this.currentRatio;
  }

  getStatusText(): string {
    return `本章 ${Math.round(this.currentRatio * 100)}%`;
  }

  getVisibleExcerpt(): string {
    const viewportTop = this.viewport.getBoundingClientRect().top;
    const candidates = this.article.querySelectorAll('p, h1, h2, h3, blockquote, li');
    for (const el of Array.from(candidates)) {
      const text = el.textContent?.replace(/\s+/g, ' ').trim() ?? '';
      if (text.length < 4) continue;
      const rect = el.getBoundingClientRect();
      if (rect.bottom > viewportTop + 12) {
        return trimExcerpt(text);
      }
    }
    const fallback = this.article.textContent?.replace(/\s+/g, ' ').trim() ?? '';
    return trimExcerpt(fallback || '（当前位置）');
  }

  destroy(): void {
    this.viewport.removeEventListener('scroll', this.handleScroll);
    this.article.removeEventListener('click', this.handleArticleClick);
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
  }

  private renderNavButtons(chapterIndex: number, totalChapters: number): void {
    const hasPrev = chapterIndex > 0;
    const hasNext = chapterIndex < totalChapters - 1;

    this.topNav.innerHTML = '';
    if (hasPrev) {
      this.topNav.style.display = 'flex';
      const prevBtn = document.createElement('button');
      prevBtn.type = 'button';
      prevBtn.className = 'btn btn-secondary';
      prevBtn.textContent = '← 上一章';
      prevBtn.dataset.testid = 'scroll-prev-chapter-top';
      prevBtn.addEventListener('click', () => this.callbacks.onNavigateChapter(-1));
      this.topNav.appendChild(prevBtn);
    } else {
      this.topNav.style.display = 'none';
    }

    this.bottomNav.innerHTML = '';
    const prevBottom = document.createElement('button');
    prevBottom.type = 'button';
    prevBottom.className = 'btn btn-secondary';
    prevBottom.textContent = '← 上一章';
    prevBottom.disabled = !hasPrev;
    prevBottom.dataset.testid = 'scroll-prev-chapter';
    prevBottom.addEventListener('click', () => this.callbacks.onNavigateChapter(-1));

    const nextBottom = document.createElement('button');
    nextBottom.type = 'button';
    nextBottom.className = 'btn btn-primary';
    nextBottom.textContent = hasNext ? '下一章 →' : '已是最后一章';
    nextBottom.disabled = !hasNext;
    nextBottom.dataset.testid = 'scroll-next-chapter';
    nextBottom.addEventListener('click', () => this.callbacks.onNavigateChapter(1));

    this.bottomNav.append(prevBottom, nextBottom);
  }

  private findAnchorElement(anchor: string): Element | null {
    const byId = this.article.querySelector(`[id="${CSS.escape(anchor)}"]`);
    if (byId) return byId;
    return this.article.querySelector(`a[name="${CSS.escape(anchor)}"]`);
  }

  private applyRatio(ratio: number, notify: boolean): void {
    this.suppressScrollEvent = true;
    const targetTop = ratioToScrollTop(
      ratio,
      this.viewport.scrollHeight,
      this.viewport.clientHeight,
    );
    this.viewport.scrollTop = targetTop;
    window.requestAnimationFrame(() => {
      this.suppressScrollEvent = false;
    });
    if (notify) {
      this.callbacks.onRatioChange(this.currentRatio);
    }
  }

  private readonly handleScroll = (): void => {
    if (this.suppressScrollEvent) return;
    this.currentRatio = scrollPositionToRatio(
      this.viewport.scrollTop,
      this.viewport.scrollHeight,
      this.viewport.clientHeight,
    );
    this.callbacks.onRatioChange(this.currentRatio);
  };

  private readonly handleArticleClick = (event: MouseEvent): void => {
    const target = event.target as HTMLElement | null;
    const link = target?.closest('a[data-epub-href]') as HTMLAnchorElement | null;
    if (!link) return;
    event.preventDefault();
    const epubHref = link.getAttribute('data-epub-href');
    if (epubHref) {
      this.callbacks.onInternalLink(epubHref);
    }
  };
}

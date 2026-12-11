import { splitChapterHtmlToCards, type ReadingCard } from '../../core/card-splitter.js';
import { clampRatio, pageIndexToRatio, ratioToPageIndex } from '../../core/progress.js';
import { canElementConsumeWheel, WheelPager } from './wheel-pager.js';

export interface CardRenderParams {
  html: string;
  bookTitle: string;
  chapterTitle: string;
  initialRatio: number;
  anchor?: string;
}

export interface CardEngineCallbacks {
  onCardChange: (ratio: number, cardIndex: number, totalCards: number) => void;
  onRequestPrevChapter: () => void;
  onRequestNextChapter: () => void;
  onToggleChrome: () => void;
  onInternalLink: (target: string) => void;
  onExportCard: (card: ReadingCard, cardIndex: number, totalCards: number) => void;
  onSwitchToScroll: () => void;
}

function formatCardNo(index: number, total: number): string {
  const safeTotal = Math.max(1, total);
  const safeIdx = Math.max(0, Math.min(safeTotal - 1, index)) + 1;
  const width = Math.max(2, String(safeTotal).length);
  return `NO. ${String(safeIdx).padStart(width, '0')} / ${String(safeTotal).padStart(width, '0')}`;
}

function trimExcerpt(text: string): string {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  if (cleaned.length <= 60) return cleaned;
  return `${cleaned.slice(0, 60)}…`;
}

export class CardEngine {
  private readonly viewport: HTMLDivElement;
  private readonly cardEl: HTMLElement;
  private readonly counterEl: HTMLSpanElement;
  private readonly bookNameEl: HTMLSpanElement;
  private readonly bodyEl: HTMLDivElement;
  private readonly chapterNameEl: HTMLSpanElement;
  private readonly dailyEl: HTMLSpanElement;
  private readonly footerActionsEl: HTMLDivElement;
  private readonly callbacks: CardEngineCallbacks;

  private cards: ReadingCard[] = [];
  private currentIndex = 0;
  private currentRatio = 0;
  private dailyText = '';
  private exporting = false;
  private exportBtn: HTMLButtonElement | null = null;
  private pointerDownPos: { x: number; y: number; pointerType: string } | null = null;
  private suppressNextClick = false;
  private animTimer: number | null = null;
  private readonly wheelPager: WheelPager;

  constructor(container: HTMLElement, callbacks: CardEngineCallbacks) {
    this.callbacks = callbacks;

    this.viewport = document.createElement('div');
    this.viewport.className = 'card-viewport';
    this.viewport.dataset.testid = 'card-viewport';

    const prevBtn = document.createElement('button');
    prevBtn.type = 'button';
    prevBtn.className = 'card-nav-btn is-prev';
    prevBtn.textContent = '‹';
    prevBtn.setAttribute('aria-label', '上一笺');
    prevBtn.dataset.testid = 'card-prev-btn';
    prevBtn.addEventListener('click', (event) => {
      event.stopPropagation();
      this.prevCard();
    });

    const nextBtn = document.createElement('button');
    nextBtn.type = 'button';
    nextBtn.className = 'card-nav-btn is-next';
    nextBtn.textContent = '›';
    nextBtn.setAttribute('aria-label', '下一笺');
    nextBtn.dataset.testid = 'card-next-btn';
    nextBtn.addEventListener('click', (event) => {
      event.stopPropagation();
      this.nextCard();
    });

    this.cardEl = document.createElement('article');
    this.cardEl.className = 'editorial-card';
    this.cardEl.dataset.testid = 'editorial-card';

    const header = document.createElement('div');
    header.className = 'editorial-card-header';

    this.counterEl = document.createElement('span');
    this.counterEl.className = 'editorial-card-no';
    this.counterEl.dataset.testid = 'card-counter';

    this.bookNameEl = document.createElement('span');
    this.bookNameEl.className = 'editorial-card-book';

    header.append(this.counterEl, this.bookNameEl);

    this.bodyEl = document.createElement('div');
    this.bodyEl.className = 'editorial-card-body';
    this.bodyEl.dataset.testid = 'card-content';

    const footer = document.createElement('div');
    footer.className = 'editorial-card-footer';

    const footerLeft = document.createElement('div');
    footerLeft.className = 'editorial-card-footer-left';

    this.chapterNameEl = document.createElement('span');
    this.chapterNameEl.className = 'editorial-card-chapter';

    this.dailyEl = document.createElement('span');
    this.dailyEl.className = 'editorial-daily-counter';
    this.dailyEl.dataset.testid = 'daily-reading-counter';

    footerLeft.append(this.chapterNameEl, this.dailyEl);

    this.footerActionsEl = document.createElement('div');
    this.footerActionsEl.className = 'editorial-card-footer-actions';

    footer.append(footerLeft, this.footerActionsEl);
    this.cardEl.append(header, this.bodyEl, footer);
    this.viewport.append(prevBtn, this.cardEl, nextBtn);

    container.innerHTML = '';
    container.appendChild(this.viewport);

    this.wheelPager = new WheelPager({
      onNext: () => this.nextCard(),
      onPrev: () => this.prevCard(),
      shouldAllowNativeScroll: (event, axis, delta) => {
        const target = event.target as HTMLElement | null;
        if (!target) return false;
        const richWrap = target.closest('.editorial-card-rich') as HTMLElement | null;
        if (richWrap && canElementConsumeWheel(richWrap, axis, delta)) {
          return true;
        }
        if (axis === 'y' && this.bodyEl.contains(target)) {
          return canElementConsumeWheel(this.bodyEl, 'y', delta);
        }
        return false;
      },
    });

    this.viewport.addEventListener('pointerdown', this.handlePointerDown);
    this.viewport.addEventListener('pointerup', this.handlePointerUp);
    this.viewport.addEventListener('pointercancel', this.handlePointerCancel);
    this.viewport.addEventListener('click', this.handleViewportClick);
    this.viewport.addEventListener('wheel', this.handleWheel, { passive: false });
  }

  renderChapter(params: CardRenderParams): number {
    this.wheelPager.reset();
    this.cards = splitChapterHtmlToCards(params.html);
    this.bookNameEl.textContent = params.bookTitle;
    this.chapterNameEl.textContent = params.chapterTitle;

    let startIndex = ratioToPageIndex(clampRatio(params.initialRatio), this.cards.length);
    if (params.anchor) {
      const anchorIdx = this.cards.findIndex((card) => card.anchorIds.includes(params.anchor!));
      if (anchorIdx >= 0) {
        startIndex = anchorIdx;
      }
    }

    this.showCard(startIndex, 'none', true);
    return this.cards.length;
  }

  nextCard(): void {
    if (this.currentIndex < this.cards.length - 1) {
      this.showCard(this.currentIndex + 1, 'next', true);
    } else {
      this.callbacks.onRequestNextChapter();
    }
  }

  prevCard(): void {
    if (this.currentIndex > 0) {
      this.showCard(this.currentIndex - 1, 'prev', true);
    } else {
      this.callbacks.onRequestPrevChapter();
    }
  }

  goToRatio(ratio: number): void {
    if (this.cards.length === 0) return;
    const targetIdx = ratioToPageIndex(clampRatio(ratio), this.cards.length);
    this.showCard(targetIdx, 'none', true);
  }

  getRatio(): number {
    return this.currentRatio;
  }

  getCardCount(): number {
    return this.cards.length;
  }

  getCurrentCardIndex(): number {
    return this.currentIndex;
  }

  getCurrentCard(): ReadingCard | null {
    return this.cards[this.currentIndex] ?? null;
  }

  getStatusText(): string {
    const total = this.cards.length;
    if (total === 0) return '第 0 / 0 笺';
    return `第 ${this.currentIndex + 1} / ${total} 笺`;
  }

  getVisibleExcerpt(): string {
    const card = this.cards[this.currentIndex];
    if (!card) return '（当前轻笺）';
    return trimExcerpt(card.text || card.caption || card.heading || '（当前轻笺）');
  }

  updateDailyProgressText(text: string): void {
    this.dailyText = text;
    this.dailyEl.textContent = text;
  }

  setExporting(busy: boolean): void {
    this.exporting = busy;
    if (this.exportBtn) {
      this.exportBtn.disabled = busy;
      this.exportBtn.textContent = busy ? '生成中…' : '保存卡片';
    }
  }

  destroy(): void {
    if (this.animTimer !== null) {
      window.clearTimeout(this.animTimer);
      this.animTimer = null;
    }
    this.viewport.removeEventListener('pointerdown', this.handlePointerDown);
    this.viewport.removeEventListener('pointerup', this.handlePointerUp);
    this.viewport.removeEventListener('pointercancel', this.handlePointerCancel);
    this.viewport.removeEventListener('click', this.handleViewportClick);
    this.viewport.removeEventListener('wheel', this.handleWheel);
  }

  private showCard(
    index: number,
    direction: 'none' | 'next' | 'prev',
    notify: boolean,
  ): void {
    const total = Math.max(1, this.cards.length);
    const clamped = Math.max(0, Math.min(total - 1, index));
    this.currentIndex = clamped;
    this.currentRatio = pageIndexToRatio(clamped, total);

    const card = this.cards[clamped];
    this.counterEl.textContent = formatCardNo(clamped, total);
    this.dailyEl.textContent = this.dailyText;
    this.bodyEl.innerHTML = '';
    this.footerActionsEl.innerHTML = '';
    this.exportBtn = null;

    if (card) {
      this.cardEl.dataset.cardKind = card.kind;

      if (card.heading) {
        const headingEl = document.createElement('div');
        headingEl.className = 'editorial-card-heading';
        headingEl.textContent = card.heading;
        this.bodyEl.appendChild(headingEl);
      }

      if (card.kind === 'image' && card.imageSrc) {
        const figure = document.createElement('figure');
        figure.className = 'editorial-card-figure';

        const img = document.createElement('img');
        img.className = 'editorial-card-img';
        img.src = card.imageSrc;
        img.alt = card.imageAlt || card.caption || '插图';
        figure.appendChild(img);

        if (card.caption) {
          const cap = document.createElement('figcaption');
          cap.className = 'editorial-card-caption';
          cap.textContent = card.caption;
          figure.appendChild(cap);
        }
        this.bodyEl.appendChild(figure);
      } else if (card.kind === 'rich') {
        const richWrap = document.createElement('div');
        richWrap.className = 'editorial-card-rich reader-article';
        richWrap.dataset.testid = 'reader-article';
        richWrap.innerHTML = card.html;
        this.bodyEl.appendChild(richWrap);
      } else {
        const textWrap = document.createElement('div');
        textWrap.className = 'editorial-card-text reader-article';
        textWrap.dataset.testid = 'reader-article';
        textWrap.innerHTML = card.html;
        this.bodyEl.appendChild(textWrap);
      }

      if (card.kind === 'rich') {
        const hint = document.createElement('span');
        hint.className = 'editorial-rich-hint';
        hint.textContent = '复杂排版';

        const switchBtn = document.createElement('button');
        switchBtn.type = 'button';
        switchBtn.className = 'editorial-card-action';
        switchBtn.textContent = '切至滚动查看';
        switchBtn.dataset.testid = 'card-switch-scroll-btn';
        switchBtn.addEventListener('click', (event) => {
          event.stopPropagation();
          this.callbacks.onSwitchToScroll();
        });
        this.footerActionsEl.append(hint, switchBtn);
      } else {
        const exportBtn = document.createElement('button');
        exportBtn.type = 'button';
        exportBtn.className = 'editorial-card-action';
        exportBtn.textContent = this.exporting ? '生成中…' : '保存卡片';
        exportBtn.disabled = this.exporting;
        exportBtn.dataset.testid = 'card-export-btn';
        exportBtn.addEventListener('click', (event) => {
          event.stopPropagation();
          this.callbacks.onExportCard(card, clamped, total);
        });
        this.exportBtn = exportBtn;
        this.footerActionsEl.appendChild(exportBtn);
      }
    }

    // 轻微翻卡过渡反馈
    this.cardEl.classList.remove('is-enter-next', 'is-enter-prev');
    if (direction !== 'none') {
      void this.cardEl.offsetWidth;
      this.cardEl.classList.add(direction === 'next' ? 'is-enter-next' : 'is-enter-prev');
      if (this.animTimer !== null) window.clearTimeout(this.animTimer);
      this.animTimer = window.setTimeout(() => {
        this.animTimer = null;
        this.cardEl.classList.remove('is-enter-next', 'is-enter-prev');
      }, 240);
    }

    if (notify) {
      this.callbacks.onCardChange(this.currentRatio, clamped, total);
    }
  }

  private readonly handleWheel = (event: WheelEvent): void => {
    this.wheelPager.handleWheel(event);
  };

  private readonly handlePointerDown = (event: PointerEvent): void => {
    this.suppressNextClick = false;
    this.pointerDownPos = {
      x: event.clientX,
      y: event.clientY,
      pointerType: event.pointerType,
    };
  };

  private readonly handlePointerCancel = (): void => {
    this.pointerDownPos = null;
  };

  private readonly handlePointerUp = (event: PointerEvent): void => {
    if (!this.pointerDownPos) return;
    const dx = event.clientX - this.pointerDownPos.x;
    const dy = event.clientY - this.pointerDownPos.y;
    const pointerType = this.pointerDownPos.pointerType;
    this.pointerDownPos = null;

    if (pointerType === 'touch' && Math.abs(dx) >= 44 && Math.abs(dx) > Math.abs(dy) * 1.2) {
      this.suppressNextClick = true;
      if (dx < 0) {
        this.nextCard();
      } else {
        this.prevCard();
      }
    }
  };

  private readonly handleViewportClick = (event: MouseEvent): void => {
    if (this.suppressNextClick) {
      this.suppressNextClick = false;
      return;
    }

    const target = event.target as HTMLElement | null;
    if (!target) return;

    const link = target.closest('a[data-epub-href]') as HTMLAnchorElement | null;
    if (link) {
      event.preventDefault();
      const href = link.getAttribute('data-epub-href');
      if (href) this.callbacks.onInternalLink(href);
      return;
    }

    if (target.closest('button, a, input, select')) {
      return;
    }

    const selection = window.getSelection?.();
    if (selection && selection.toString().trim().length > 0) {
      return;
    }

    const rect = this.viewport.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratioX = (event.clientX - rect.left) / rect.width;

    if (ratioX <= 0.25) {
      this.prevCard();
    } else if (ratioX >= 0.75) {
      this.nextCard();
    } else {
      this.callbacks.onToggleChrome();
    }
  };
}

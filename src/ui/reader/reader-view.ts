import type {
  Bookmark,
  ParsedBook,
  ParsedComic,
  ReaderSettings,
  ReadingMode,
} from '../../types/index.js';
import { exportReadingCardPng } from '../../core/card-exporter.js';
import { parseComic } from '../../core/comic-parser.js';
import { parseEpub } from '../../core/epub-parser.js';
import {
  calculateBookPercent,
  clampRatio,
  isNearBookmarkPosition,
  ratioToPageIndex,
  resolveBookPositionFromPercent,
} from '../../core/progress.js';
import { parseTxt } from '../../core/txt-parser.js';
import {
  addBookmark,
  deleteBookmark,
  getBookFile,
  getBookMeta,
  getProgress,
  listBookmarks,
  saveProgress,
  touchBookLastRead,
} from '../../storage/book-store.js';
import { loadDailyReadingState, recordDailyCardView } from '../../storage/daily-reading-store.js';
import {
  applySettingsToDocument,
  loadSettings,
  saveSettings,
} from '../../storage/settings-store.js';
import { showToast } from '../components/toast.js';
import { navigateToBookshelf } from '../router.js';
import { CardEngine } from './card-engine.js';
import { ComicEngine } from './comic-engine.js';
import { PagedEngine } from './paged-engine.js';
import { ReaderPanels } from './panels.js';
import { ScrollEngine } from './scroll-engine.js';

function createBookmarkId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `bm-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function mountReaderView(container: HTMLElement, bookId: string): () => void {
  let disposed = false;
  let parsedBook: ParsedBook | null = null;
  let parsedComic: ParsedComic | null = null;
  let currentBookTitle = '';
  let currentBookAuthor = '';
  let chapterCharCounts: number[] = [];
  const chapterCardCounts = new Map<number, number>();
  let settings: ReaderSettings = loadSettings();
  let bookmarks: Bookmark[] = [];

  let currentChapterIndex = 0;
  let currentChapterRatio = 0;
  let currentBookPercent = 0;

  let cardEngine: CardEngine | null = null;
  let scrollEngine: ScrollEngine | null = null;
  let pagedEngine: PagedEngine | null = null;
  let comicEngine: ComicEngine | null = null;
  let saveTimer: number | null = null;
  let isScrubbingProgress = false;
  let isPointerScrubbing = false;
  let previewHideTimer: number | null = null;

  const isComicMode = (): boolean => parsedComic !== null;
  const getTotalChapterCount = (): number =>
    parsedComic ? parsedComic.chapters.length : parsedBook?.chapters.length ?? 0;
  const getChapterTitleAt = (index: number): string =>
    parsedComic
      ? parsedComic.chapters[index]?.title ?? `第 ${index + 1} 话`
      : parsedBook?.chapters[index]?.title ?? `第 ${index + 1} 章`;
  const getCurrentChapterTitle = (): string =>
    parsedComic
      ? parsedComic.chapters[currentChapterIndex]?.title ?? ''
      : parsedBook?.chapters[currentChapterIndex]?.title ?? '';

  applySettingsToDocument(settings);

  container.innerHTML = '';
  const page = document.createElement('div');
  page.className = 'reader-page';
  page.dataset.testid = 'reader-page';

  // Top bar
  const topbar = document.createElement('header');
  topbar.className = 'reader-topbar';

  const topLeft = document.createElement('div');
  topLeft.className = 'reader-topbar-left';

  const backBtn = document.createElement('button');
  backBtn.type = 'button';
  backBtn.className = 'btn btn-ghost';
  backBtn.textContent = '← 书架';
  backBtn.dataset.testid = 'reader-back-btn';

  const heading = document.createElement('div');
  heading.className = 'reader-book-heading';

  const bookTitleEl = document.createElement('span');
  bookTitleEl.className = 'reader-book-title';
  bookTitleEl.dataset.testid = 'reader-book-title';

  const dividerEl = document.createElement('span');
  dividerEl.className = 'reader-chapter-divider';
  dividerEl.textContent = '/';

  const chapterTitleEl = document.createElement('span');
  chapterTitleEl.className = 'reader-chapter-title';
  chapterTitleEl.dataset.testid = 'reader-chapter-title';

  heading.append(bookTitleEl, dividerEl, chapterTitleEl);
  topLeft.append(backBtn, heading);

  const topActions = document.createElement('div');
  topActions.className = 'reader-topbar-actions';

  const modeSwitcher = document.createElement('div');
  modeSwitcher.className = 'reader-mode-switcher';
  modeSwitcher.setAttribute('role', 'tablist');
  modeSwitcher.setAttribute('aria-label', '快捷切换阅读模式');
  modeSwitcher.dataset.testid = 'reader-mode-switcher';
  modeSwitcher.hidden = true;

  const modeOptions: { mode: ReadingMode; label: string; testId: string }[] = [
    { mode: 'cards', label: '轻笺', testId: 'reader-mode-cards' },
    { mode: 'scroll', label: '滚动', testId: 'reader-mode-scroll' },
    { mode: 'paginated', label: '分页', testId: 'reader-mode-paginated' },
  ];
  const modeButtons = new Map<ReadingMode, HTMLButtonElement>();
  for (const opt of modeOptions) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'reader-mode-pill';
    btn.textContent = opt.label;
    btn.setAttribute('role', 'tab');
    btn.dataset.testid = opt.testId;
    btn.addEventListener('click', () => {
      if (settings.mode !== opt.mode) {
        applySettingsPatch({ mode: opt.mode });
      }
    });
    modeButtons.set(opt.mode, btn);
    modeSwitcher.appendChild(btn);
  }

  const tocBtn = document.createElement('button');
  tocBtn.type = 'button';
  tocBtn.className = 'reader-action-btn';
  tocBtn.dataset.testid = 'reader-toc-btn';
  tocBtn.innerHTML = `<span>☰</span><span class="reader-action-label">目录</span>`;

  const quickBookmarkBtn = document.createElement('button');
  quickBookmarkBtn.type = 'button';
  quickBookmarkBtn.className = 'reader-action-btn';
  quickBookmarkBtn.dataset.testid = 'reader-quick-bookmark-btn';
  quickBookmarkBtn.innerHTML = `<span>☆</span><span class="reader-action-label">加书签</span>`;

  const bookmarksPanelBtn = document.createElement('button');
  bookmarksPanelBtn.type = 'button';
  bookmarksPanelBtn.className = 'reader-action-btn';
  bookmarksPanelBtn.dataset.testid = 'reader-bookmarks-btn';
  bookmarksPanelBtn.innerHTML = `<span>▤</span><span class="reader-action-label">书签</span>`;

  const settingsBtn = document.createElement('button');
  settingsBtn.type = 'button';
  settingsBtn.className = 'reader-action-btn';
  settingsBtn.dataset.testid = 'reader-settings-btn';
  settingsBtn.innerHTML = `<span>Aa</span><span class="reader-action-label">排版</span>`;

  topActions.append(modeSwitcher, tocBtn, quickBookmarkBtn, bookmarksPanelBtn, settingsBtn);
  topbar.append(topLeft, topActions);

  // Stage
  const stage = document.createElement('main');
  stage.className = 'reader-stage';
  stage.innerHTML = `<div class="reader-loading">正在解析书籍内容…</div>`;

  // Bottom status bar (progress scrubber + reading meta)
  const statusbar = document.createElement('footer');
  statusbar.className = 'reader-statusbar';
  statusbar.dataset.testid = 'reader-statusbar';

  const progressRow = document.createElement('div');
  progressRow.className = 'reader-progress-row';

  const progressPrevBtn = document.createElement('button');
  progressPrevBtn.type = 'button';
  progressPrevBtn.className = 'reader-progress-step-btn';
  progressPrevBtn.textContent = '‹';
  progressPrevBtn.title = '上一章';
  progressPrevBtn.setAttribute('aria-label', '上一章');
  progressPrevBtn.dataset.testid = 'progress-prev-chapter';
  progressPrevBtn.disabled = true;

  const progressSliderWrap = document.createElement('div');
  progressSliderWrap.className = 'reader-progress-slider-wrap';

  const progressPreviewEl = document.createElement('div');
  progressPreviewEl.className = 'reader-progress-preview';
  progressPreviewEl.dataset.testid = 'reader-progress-preview';
  progressPreviewEl.hidden = true;

  const progressSlider = document.createElement('input');
  progressSlider.type = 'range';
  progressSlider.className = 'reader-progress-slider';
  progressSlider.min = '0';
  progressSlider.max = '1000';
  progressSlider.step = '1';
  progressSlider.value = '0';
  progressSlider.disabled = true;
  progressSlider.setAttribute('aria-label', '阅读进度');
  progressSlider.dataset.testid = 'reader-progress-slider';
  progressSlider.style.setProperty('--progress-percent', '0%');

  progressSliderWrap.append(progressPreviewEl, progressSlider);

  const progressNextBtn = document.createElement('button');
  progressNextBtn.type = 'button';
  progressNextBtn.className = 'reader-progress-step-btn';
  progressNextBtn.textContent = '›';
  progressNextBtn.title = '下一章';
  progressNextBtn.setAttribute('aria-label', '下一章');
  progressNextBtn.dataset.testid = 'progress-next-chapter';
  progressNextBtn.disabled = true;

  progressRow.append(progressPrevBtn, progressSliderWrap, progressNextBtn);

  const statusMeta = document.createElement('div');
  statusMeta.className = 'reader-status-meta';

  const statusLeft = document.createElement('div');
  statusLeft.className = 'status-left';
  const statusChapterEl = document.createElement('span');
  statusChapterEl.className = 'status-chapter-name';
  const statusSubProgressEl = document.createElement('span');
  statusSubProgressEl.dataset.testid = 'reader-chapter-progress';
  statusLeft.append(statusChapterEl, statusSubProgressEl);

  const statusRight = document.createElement('div');
  statusRight.className = 'status-right';
  const statusModeEl = document.createElement('span');
  const statusTotalPercentEl = document.createElement('span');
  statusTotalPercentEl.dataset.testid = 'reader-total-progress';
  statusRight.append(statusModeEl, statusTotalPercentEl);

  statusMeta.append(statusLeft, statusRight);
  statusbar.append(progressRow, statusMeta);

  page.append(topbar, stage, statusbar);
  container.appendChild(page);

  const findNearbyBookmark = (): Bookmark | undefined =>
    bookmarks.find((bm) =>
      isNearBookmarkPosition(currentChapterIndex, currentChapterRatio, bm.chapterIndex, bm.chapterRatio),
    );

  const updateToolbarState = () => {
    const activePanel = panels.getActivePanel();
    tocBtn.classList.toggle('is-active', activePanel === 'toc');
    bookmarksPanelBtn.classList.toggle('is-active', activePanel === 'bookmarks');
    settingsBtn.classList.toggle('is-active', activePanel === 'settings');

    modeSwitcher.hidden = isComicMode() || !parsedBook;
    for (const [mode, btn] of modeButtons.entries()) {
      const active = settings.mode === mode;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', String(active));
    }

    const hasNearby = Boolean(findNearbyBookmark());
    quickBookmarkBtn.classList.toggle('is-active', hasNearby);
    quickBookmarkBtn.innerHTML = hasNearby
      ? `<span>★</span><span class="reader-action-label">已加签</span>`
      : `<span>☆</span><span class="reader-action-label">加书签</span>`;
    quickBookmarkBtn.setAttribute('aria-label', hasNearby ? '移除当前位置书签' : '为当前位置添加书签');
  };

  const syncProgressSliderUi = (percent: number) => {
    const safePercent = Math.max(0, Math.min(100, percent));
    const sliderVal = Math.round(safePercent * 10);
    progressSlider.value = String(sliderVal);
    progressSlider.style.setProperty('--progress-percent', `${safePercent.toFixed(1)}%`);
    progressSlider.setAttribute(
      'aria-valuetext',
      `${isComicMode() ? '全本' : '全书'} ${safePercent.toFixed(1)}%`,
    );
  };

  const formatSeekPreviewText = (percent: number): string => {
    const safePercent = Math.max(0, Math.min(100, percent));
    const target = resolveBookPositionFromPercent(chapterCharCounts, safePercent);
    const targetTitle = getChapterTitleAt(target.chapterIndex);

    if (parsedComic) {
      const targetChapter = parsedComic.chapters[target.chapterIndex];
      const pageCount = targetChapter?.pages.length ?? 0;
      const pageNum = pageCount > 0 ? ratioToPageIndex(target.chapterRatio, pageCount) + 1 : 0;
      const pageLabel = pageCount > 0 ? `第 ${pageNum} / ${pageCount} 页` : '0 / 0 页';
      if (parsedComic.chapters.length <= 1) {
        return `${pageLabel} · ${safePercent.toFixed(1)}%`;
      }
      return `${targetTitle} · ${pageLabel} · ${safePercent.toFixed(1)}%`;
    }

    if (!parsedComic && settings.mode === 'cards') {
      const knownCardCount = chapterCardCounts.get(target.chapterIndex);
      if (knownCardCount && knownCardCount > 0) {
        const cardNum = ratioToPageIndex(target.chapterRatio, knownCardCount) + 1;
        return `${targetTitle} · 第 ${cardNum} / ${knownCardCount} 笺 · 全书 ${safePercent.toFixed(1)}%`;
      }
    }

    return `${targetTitle} · 本章 ${Math.round(target.chapterRatio * 100)}% · 全书 ${safePercent.toFixed(1)}%`;
  };

  const showSeekPreview = (percent: number) => {
    const safePercent = Math.max(0, Math.min(100, percent));
    progressPreviewEl.textContent = formatSeekPreviewText(safePercent);
    progressPreviewEl.style.left = `${Math.max(10, Math.min(90, safePercent))}%`;
    progressPreviewEl.hidden = false;
  };

  const hideSeekPreview = () => {
    if (previewHideTimer !== null) {
      window.clearTimeout(previewHideTimer);
      previewHideTimer = null;
    }
    progressPreviewEl.hidden = true;
  };

  const updateStatusBar = () => {
    const chTitle = getCurrentChapterTitle();
    chapterTitleEl.textContent = chTitle;
    statusChapterEl.textContent = chTitle;

    currentBookPercent = calculateBookPercent(
      chapterCharCounts,
      currentChapterIndex,
      currentChapterRatio,
    );

    const totalChapters = getTotalChapterCount();
    const loaded = totalChapters > 0;
    const prevLabel = isComicMode() ? '上一话' : '上一章';
    const nextLabel = isComicMode() ? '下一话' : '下一章';
    progressPrevBtn.title = prevLabel;
    progressPrevBtn.setAttribute('aria-label', prevLabel);
    progressNextBtn.title = nextLabel;
    progressNextBtn.setAttribute('aria-label', nextLabel);
    progressPrevBtn.disabled = !loaded || totalChapters <= 1 || currentChapterIndex <= 0;
    progressNextBtn.disabled =
      !loaded || totalChapters <= 1 || currentChapterIndex >= totalChapters - 1;
    progressSlider.disabled = !loaded;

    if (!isScrubbingProgress) {
      syncProgressSliderUi(currentBookPercent);
    }

    if (isComicMode()) {
      statusSubProgressEl.textContent = comicEngine?.getStatusText() ?? '';
      statusModeEl.textContent =
        settings.comicMode === 'single'
          ? settings.comicDirection === 'rtl'
            ? '单页 · 从右到左'
            : '单页 · 从左到右'
          : '条漫模式';
      statusTotalPercentEl.textContent = `全本 ${currentBookPercent.toFixed(1)}%`;
      updateToolbarState();
      return;
    }

    const engineStatus =
      settings.mode === 'cards'
        ? cardEngine?.getStatusText() ?? ''
        : settings.mode === 'paginated'
          ? pagedEngine?.getStatusText() ?? ''
          : scrollEngine?.getStatusText() ?? '';

    statusSubProgressEl.textContent = engineStatus;
    statusModeEl.textContent =
      settings.mode === 'cards'
        ? '轻笺模式'
        : settings.mode === 'paginated'
          ? '分页模式'
          : '滚动模式';
    statusTotalPercentEl.textContent = `全书 ${currentBookPercent.toFixed(1)}%`;
    updateToolbarState();
  };

  const persistProgressNow = () => {
    if (!parsedBook && !parsedComic) return;
    if (saveTimer !== null) {
      window.clearTimeout(saveTimer);
      saveTimer = null;
    }
    const percent = calculateBookPercent(
      chapterCharCounts,
      currentChapterIndex,
      currentChapterRatio,
    );
    void saveProgress({
      bookId,
      chapterIndex: currentChapterIndex,
      chapterRatio: clampRatio(currentChapterRatio),
      percent,
      updatedAt: Date.now(),
    });
  };

  const scheduleProgressSave = () => {
    if (saveTimer !== null) {
      window.clearTimeout(saveTimer);
    }
    saveTimer = window.setTimeout(() => {
      saveTimer = null;
      persistProgressNow();
    }, 300);
  };

  const getCurrentVisibleExcerpt = (): string => {
    if (isComicMode() && comicEngine) {
      return comicEngine.getVisibleExcerpt();
    }
    if (settings.mode === 'cards' && cardEngine) {
      return cardEngine.getVisibleExcerpt();
    }
    if (settings.mode === 'paginated' && pagedEngine) {
      return pagedEngine.getVisibleExcerpt();
    }
    if (scrollEngine) {
      return scrollEngine.getVisibleExcerpt();
    }
    return '';
  };

  const toggleBookmarkAtCurrentPosition = async () => {
    if (!parsedBook && !parsedComic) return;
    const existing = findNearbyBookmark();
    if (existing) {
      await deleteBookmark(existing.id);
      bookmarks = bookmarks.filter((b) => b.id !== existing.id);
      showToast('已移除当前位置书签');
    } else {
      const chTitle = getCurrentChapterTitle() || `第 ${currentChapterIndex + 1} 章`;
      const newBm: Bookmark = {
        id: createBookmarkId(),
        bookId,
        chapterIndex: currentChapterIndex,
        chapterTitle: chTitle,
        chapterRatio: clampRatio(currentChapterRatio),
        excerpt: getCurrentVisibleExcerpt() || chTitle || '（书签位置）',
        createdAt: Date.now(),
      };
      await addBookmark(newBm);
      bookmarks = [newBm, ...bookmarks];
      showToast('已添加书签');
    }

    updateToolbarState();
    if (panels.getActivePanel() === 'bookmarks') {
      panels.openBookmarks(bookmarks, Boolean(findNearbyBookmark()));
    }
  };

  const destroyEngines = () => {
    cardEngine?.destroy();
    cardEngine = null;
    scrollEngine?.destroy();
    scrollEngine = null;
    pagedEngine?.destroy();
    pagedEngine = null;
    comicEngine?.destroy();
    comicEngine = null;
  };

  const handleInternalLink = (target: string) => {
    const [idxPart, anchor] = target.split('#');
    const idx = Number(idxPart);
    if (!Number.isInteger(idx) || !parsedBook) return;
    if (idx >= 0 && idx < parsedBook.chapters.length) {
      void renderChapter(idx, 0, anchor);
    }
  };

  const mountActiveEngine = () => {
    destroyEngines();
    if (isComicMode()) {
      page.classList.remove('is-chrome-hidden');
      comicEngine = new ComicEngine(stage, {
        mode: settings.comicMode,
        direction: settings.comicDirection,
        fit: settings.comicFit,
        onRatioChange: (ratio) => {
          currentChapterRatio = clampRatio(ratio);
          updateStatusBar();
          scheduleProgressSave();
        },
        onRequestPrevChapter: () => {
          if (currentChapterIndex > 0) {
            const targetRatio = settings.comicMode === 'single' ? 1 : 0;
            void renderChapter(currentChapterIndex - 1, targetRatio);
          } else {
            showToast('已经是本漫画第一页');
          }
        },
        onRequestNextChapter: () => {
          if (currentChapterIndex < getTotalChapterCount() - 1) {
            void renderChapter(currentChapterIndex + 1, 0);
          } else {
            showToast('已经看到本漫画末尾');
          }
        },
        onToggleChrome: () => {
          page.classList.toggle('is-chrome-hidden');
        },
      });
      return;
    }
    if (settings.mode === 'cards') {
      cardEngine = new CardEngine(stage, {
        onCardChange: (ratio, cardIndex) => {
          currentChapterRatio = clampRatio(ratio);
          const daily = recordDailyCardView(`${bookId}:${currentChapterIndex}:${cardIndex}`);
          cardEngine?.updateDailyProgressText(`今日轻读 ${daily.count} / ${daily.target} 笺`);
          if (daily.reachedNow) {
            showToast(`今日已完成 ${daily.target} 笺轻读`);
          }
          updateStatusBar();
          scheduleProgressSave();
        },
        onRequestPrevChapter: () => {
          if (currentChapterIndex > 0) {
            void renderChapter(currentChapterIndex - 1, 1);
          } else {
            showToast('已经是本书第一笺');
          }
        },
        onRequestNextChapter: () => {
          if (parsedBook && currentChapterIndex < parsedBook.chapters.length - 1) {
            void renderChapter(currentChapterIndex + 1, 0);
          } else {
            showToast('已经读到本书最后一笺');
          }
        },
        onToggleChrome: () => {
          page.classList.toggle('is-chrome-hidden');
        },
        onInternalLink: handleInternalLink,
        onExportCard: (card, cardIndex, totalCards) => {
          cardEngine?.setExporting(true);
          void exportReadingCardPng({
            card,
            cardIndex,
            totalCards,
            bookTitle: currentBookTitle,
            author: currentBookAuthor,
            chapterTitle: getCurrentChapterTitle(),
            theme: settings.theme,
          })
            .then(() => {
              if (!disposed) showToast('已保存画册卡片');
            })
            .catch((err) => {
              if (!disposed) {
                showToast(err instanceof Error ? err.message : '保存画册卡片失败', 'error');
              }
            })
            .finally(() => {
              if (!disposed) cardEngine?.setExporting(false);
            });
        },
        onSwitchToScroll: () => {
          applySettingsPatch({ mode: 'scroll' });
        },
      });
      const initialDaily = loadDailyReadingState();
      cardEngine.updateDailyProgressText(`今日轻读 ${initialDaily.count} / ${initialDaily.target} 笺`);
    } else if (settings.mode === 'paginated') {
      pagedEngine = new PagedEngine(stage, {
        onRatioChange: (ratio) => {
          currentChapterRatio = clampRatio(ratio);
          updateStatusBar();
          scheduleProgressSave();
        },
        onRequestPrevChapter: () => {
          if (currentChapterIndex > 0) {
            void renderChapter(currentChapterIndex - 1, 1);
          } else {
            showToast('已经是本书第一页');
          }
        },
        onRequestNextChapter: () => {
          if (parsedBook && currentChapterIndex < parsedBook.chapters.length - 1) {
            void renderChapter(currentChapterIndex + 1, 0);
          } else {
            showToast('已经读到本书末尾');
          }
        },
        onToggleChrome: () => {
          page.classList.toggle('is-chrome-hidden');
        },
        onInternalLink: handleInternalLink,
      });
    } else {
      page.classList.remove('is-chrome-hidden');
      scrollEngine = new ScrollEngine(stage, {
        onRatioChange: (ratio) => {
          currentChapterRatio = clampRatio(ratio);
          updateStatusBar();
          scheduleProgressSave();
        },
        onNavigateChapter: (delta) => {
          if (!parsedBook) return;
          const next = currentChapterIndex + delta;
          if (next >= 0 && next < parsedBook.chapters.length) {
            void renderChapter(next, 0);
          }
        },
        onInternalLink: handleInternalLink,
      });
    }
  };

  let renderToken = 0;

  const renderChapter = async (
    chapterIndex: number,
    initialRatio: number,
    anchor?: string,
  ): Promise<void> => {
    if (disposed) return;

    if (parsedComic) {
      const safeIdx = Math.max(0, Math.min(parsedComic.chapters.length - 1, chapterIndex));
      const chapter = parsedComic.chapters[safeIdx]!;
      currentChapterIndex = safeIdx;
      currentChapterRatio = clampRatio(initialRatio);

      if (!comicEngine) mountActiveEngine();
      comicEngine!.renderChapter({
        chapter,
        chapterIndex: safeIdx,
        totalChapters: parsedComic.chapters.length,
        initialRatio: currentChapterRatio,
      });

      updateStatusBar();
      persistProgressNow();
      return;
    }

    if (!parsedBook) return;
    const safeIdx = Math.max(0, Math.min(parsedBook.chapters.length - 1, chapterIndex));
    const chapter = parsedBook.chapters[safeIdx]!;
    const token = ++renderToken;

    currentChapterIndex = safeIdx;
    currentChapterRatio = clampRatio(initialRatio);

    const html = await chapter.getHtml();
    if (disposed || token !== renderToken) return;

    if (settings.mode === 'cards') {
      if (!cardEngine) mountActiveEngine();
      const cardCount = cardEngine!.renderChapter({
        html,
        bookTitle: currentBookTitle,
        chapterTitle: chapter.title,
        initialRatio: currentChapterRatio,
        anchor,
      });
      chapterCardCounts.set(safeIdx, cardCount);
    } else if (settings.mode === 'paginated') {
      if (!pagedEngine) mountActiveEngine();
      pagedEngine!.renderChapter({ html, initialRatio: currentChapterRatio, anchor });
    } else {
      if (!scrollEngine) mountActiveEngine();
      scrollEngine!.renderChapter({
        html,
        chapterIndex: safeIdx,
        totalChapters: parsedBook.chapters.length,
        initialRatio: currentChapterRatio,
        anchor,
      });
    }

    updateStatusBar();
    persistProgressNow();
  };

  const applySettingsPatch = (patch: Partial<ReaderSettings>) => {
    const prevMode = settings.mode;
    const savedRatio = currentChapterRatio;
    settings = saveSettings(patch);
    applySettingsToDocument(settings);
    panels.refreshSettingsIfOpen(settings, { isComic: isComicMode() });

    if (isComicMode()) {
      if (patch.comicMode === 'strip') {
        page.classList.remove('is-chrome-hidden');
      }
      comicEngine?.updateSettings({
        mode: settings.comicMode,
        direction: settings.comicDirection,
        fit: settings.comicFit,
      });
      updateStatusBar();
      return;
    }

    if (patch.mode && patch.mode !== prevMode) {
      if (patch.mode === 'scroll') {
        page.classList.remove('is-chrome-hidden');
      }
      mountActiveEngine();
      void renderChapter(currentChapterIndex, savedRatio);
      return;
    }

    // 字号、行距、版心宽度、字体改变后，保持当前 chapterRatio 重排定位
    window.requestAnimationFrame(() => {
      if (disposed) return;
      if (settings.mode === 'paginated') {
        pagedEngine?.relayoutPreserveRatio();
      } else if (settings.mode === 'scroll') {
        scrollEngine?.relayoutPreserveRatio();
      }
      updateStatusBar();
    });
  };

  const panels = new ReaderPanels(page, {
    onClose: () => {
      panels.close();
      updateToolbarState();
    },
    onSelectToc: (item) => {
      panels.close();
      updateToolbarState();
      void renderChapter(item.chapterIndex, 0, item.anchor);
    },
    onSelectBookmark: (bookmark) => {
      panels.close();
      updateToolbarState();
      if (bookmark.chapterIndex === currentChapterIndex) {
        if (isComicMode()) {
          comicEngine?.goToRatio(bookmark.chapterRatio);
        } else if (settings.mode === 'cards') {
          cardEngine?.goToRatio(bookmark.chapterRatio);
        } else if (settings.mode === 'paginated') {
          pagedEngine?.goToRatio(bookmark.chapterRatio);
        } else {
          scrollEngine?.goToRatio(bookmark.chapterRatio);
        }
        persistProgressNow();
      } else {
        void renderChapter(bookmark.chapterIndex, bookmark.chapterRatio);
      }
    },
    onDeleteBookmark: async (bookmarkId) => {
      await deleteBookmark(bookmarkId);
      bookmarks = bookmarks.filter((b) => b.id !== bookmarkId);
      showToast('已删除书签');
      if (panels.getActivePanel() === 'bookmarks') {
        panels.openBookmarks(bookmarks, Boolean(findNearbyBookmark()));
      }
      updateToolbarState();
    },
    onToggleCurrentBookmark: () => {
      void toggleBookmarkAtCurrentPosition();
    },
    onUpdateSettings: applySettingsPatch,
  });

  const commitSeekPercent = (percent: number) => {
    if (!parsedBook && !parsedComic) return;
    const target = resolveBookPositionFromPercent(chapterCharCounts, percent);
    if (target.chapterIndex === currentChapterIndex) {
      currentChapterRatio = target.chapterRatio;
      if (isComicMode()) {
        comicEngine?.goToRatio(target.chapterRatio);
      } else if (settings.mode === 'cards') {
        cardEngine?.goToRatio(target.chapterRatio);
      } else if (settings.mode === 'paginated') {
        pagedEngine?.goToRatio(target.chapterRatio);
      } else {
        scrollEngine?.goToRatio(target.chapterRatio);
      }
      updateStatusBar();
      persistProgressNow();
    } else {
      void renderChapter(target.chapterIndex, target.chapterRatio);
    }
  };

  progressPrevBtn.addEventListener('click', () => {
    if (currentChapterIndex > 0) {
      void renderChapter(currentChapterIndex - 1, 0);
    }
  });

  progressNextBtn.addEventListener('click', () => {
    if (currentChapterIndex < getTotalChapterCount() - 1) {
      void renderChapter(currentChapterIndex + 1, 0);
    }
  });

  let lastSliderInteractionWasPointer = false;

  const endPointerScrub = () => {
    if (!isPointerScrubbing) return;
    isPointerScrubbing = false;
    isScrubbingProgress = false;
    hideSeekPreview();
  };

  progressSlider.addEventListener('pointerdown', () => {
    if (progressSlider.disabled) return;
    lastSliderInteractionWasPointer = true;
    isPointerScrubbing = true;
    isScrubbingProgress = true;
    if (previewHideTimer !== null) {
      window.clearTimeout(previewHideTimer);
      previewHideTimer = null;
    }
    showSeekPreview(Number(progressSlider.value) / 10);
  });

  progressSlider.addEventListener('keydown', () => {
    lastSliderInteractionWasPointer = false;
  });

  progressSlider.addEventListener('input', () => {
    if (progressSlider.disabled) return;
    const percent = Number(progressSlider.value) / 10;
    progressSlider.style.setProperty('--progress-percent', `${percent.toFixed(1)}%`);
    isScrubbingProgress = true;
    showSeekPreview(percent);

    if (!isPointerScrubbing) {
      // 键盘调节滑块时，短暂展示预览并在 900ms 后自动收起
      if (previewHideTimer !== null) {
        window.clearTimeout(previewHideTimer);
      }
      previewHideTimer = window.setTimeout(() => {
        previewHideTimer = null;
        isScrubbingProgress = false;
        progressPreviewEl.hidden = true;
      }, 900);
    }
  });

  progressSlider.addEventListener('change', () => {
    if (progressSlider.disabled) return;
    const percent = Number(progressSlider.value) / 10;
    isPointerScrubbing = false;
    isScrubbingProgress = false;
    hideSeekPreview();
    commitSeekPercent(percent);
    if (lastSliderInteractionWasPointer) {
      lastSliderInteractionWasPointer = false;
      // 指针拖完后主动移出焦点，防止后续方向键翻页被滑块拦截
      progressSlider.blur();
    }
  });

  progressSlider.addEventListener('pointerup', endPointerScrub);
  progressSlider.addEventListener('pointercancel', endPointerScrub);
  progressSlider.addEventListener('blur', () => {
    isPointerScrubbing = false;
    isScrubbingProgress = false;
    hideSeekPreview();
  });

  backBtn.addEventListener('click', () => {
    persistProgressNow();
    navigateToBookshelf();
  });

  tocBtn.addEventListener('click', () => {
    const toc = parsedComic?.toc ?? parsedBook?.toc;
    if (!toc) return;
    if (panels.getActivePanel() === 'toc') {
      panels.close();
    } else {
      panels.openToc(toc, currentChapterIndex);
    }
    updateToolbarState();
  });

  quickBookmarkBtn.addEventListener('click', () => {
    void toggleBookmarkAtCurrentPosition();
  });

  bookmarksPanelBtn.addEventListener('click', () => {
    if (!parsedBook && !parsedComic) return;
    if (panels.getActivePanel() === 'bookmarks') {
      panels.close();
    } else {
      panels.openBookmarks(bookmarks, Boolean(findNearbyBookmark()));
    }
    updateToolbarState();
  });

  settingsBtn.addEventListener('click', () => {
    if (panels.getActivePanel() === 'settings') {
      panels.close();
    } else {
      panels.openSettings(settings, { isComic: isComicMode() });
    }
    updateToolbarState();
  });

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      if (panels.getActivePanel() !== null) {
        event.preventDefault();
        panels.close();
        updateToolbarState();
      } else if (page.classList.contains('is-chrome-hidden')) {
        page.classList.remove('is-chrome-hidden');
      }
      return;
    }

    // 面板或弹窗打开时不响应翻页快捷键
    if (panels.getActivePanel() !== null || document.querySelector('.modal-backdrop')) {
      return;
    }

    const activeTag = (document.activeElement?.tagName ?? '').toLowerCase();
    if (activeTag === 'input' || activeTag === 'textarea' || activeTag === 'select') {
      return;
    }

    if (isComicMode() && comicEngine && settings.comicMode === 'single') {
      if (event.key === 'ArrowRight') {
        event.preventDefault();
        comicEngine.stepVisualRight();
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault();
        comicEngine.stepVisualLeft();
      } else if (event.key === 'PageDown' || event.key === ' ') {
        event.preventDefault();
        comicEngine.nextPage();
      } else if (event.key === 'PageUp') {
        event.preventDefault();
        comicEngine.prevPage();
      }
      return;
    }

    if (settings.mode === 'cards' && cardEngine) {
      if (event.key === 'ArrowRight' || event.key === 'PageDown' || event.key === ' ') {
        event.preventDefault();
        cardEngine.nextCard();
      } else if (event.key === 'ArrowLeft' || event.key === 'PageUp') {
        event.preventDefault();
        cardEngine.prevCard();
      }
      return;
    }

    if (settings.mode === 'paginated' && pagedEngine) {
      if (event.key === 'ArrowRight' || event.key === 'PageDown' || event.key === ' ') {
        event.preventDefault();
        pagedEngine.nextPage();
      } else if (event.key === 'ArrowLeft' || event.key === 'PageUp') {
        event.preventDefault();
        pagedEngine.prevPage();
      }
    }
  };

  const onVisibilityChange = () => {
    if (document.visibilityState === 'hidden') {
      persistProgressNow();
    }
  };

  const onPageHide = () => {
    persistProgressNow();
  };

  window.addEventListener('keydown', onKeyDown);
  document.addEventListener('visibilitychange', onVisibilityChange);
  window.addEventListener('pagehide', onPageHide);

  // 异步加载书籍
  void (async () => {
    try {
      const [meta, fileRecord, savedProgress, savedBookmarks] = await Promise.all([
        getBookMeta(bookId),
        getBookFile(bookId),
        getProgress(bookId),
        listBookmarks(bookId),
      ]);

      if (disposed) return;

      if (!meta || !fileRecord) {
        showToast('未找到该书籍，可能已被移除', 'error');
        navigateToBookshelf();
        return;
      }

      if (meta.format === 'cbz') {
        const comic = await parseComic(fileRecord.data, fileRecord.fileName);
        if (disposed) {
          comic.cleanup();
          return;
        }

        parsedComic = comic;
        currentBookTitle = meta.title;
        currentBookAuthor = meta.author;
        chapterCharCounts = comic.chapters.map((c) => Math.max(1, c.pages.length));
        bookmarks = savedBookmarks;
        bookTitleEl.textContent = meta.title;
        document.title = `${meta.title} · 素笺`;
        page.classList.add('is-comic');
        settingsBtn.innerHTML = `<span>⚙</span><span class="reader-action-label">阅读</span>`;

        await touchBookLastRead(bookId);

        const startChapter = savedProgress?.chapterIndex ?? 0;
        const startRatio = savedProgress?.chapterRatio ?? 0;

        mountActiveEngine();
        await renderChapter(startChapter, startRatio);
        return;
      }

      const book =
        meta.format === 'epub'
          ? await parseEpub(fileRecord.data, fileRecord.fileName)
          : parseTxt(fileRecord.data, fileRecord.fileName);

      if (disposed) {
        book.cleanup();
        return;
      }

      parsedBook = book;
      currentBookTitle = meta.title;
      currentBookAuthor = meta.author;
      chapterCharCounts = book.chapters.map((c) => Math.max(1, c.charCount));
      bookmarks = savedBookmarks;
      bookTitleEl.textContent = meta.title;
      document.title = `${meta.title} · 素笺`;

      await touchBookLastRead(bookId);

      const startChapter = savedProgress?.chapterIndex ?? 0;
      const startRatio = savedProgress?.chapterRatio ?? 0;

      mountActiveEngine();
      await renderChapter(startChapter, startRatio);
    } catch (err) {
      if (disposed) return;
      showToast(err instanceof Error ? err.message : '打开书籍失败', 'error', 4000);
      navigateToBookshelf();
    }
  })();

  return () => {
    disposed = true;
    persistProgressNow();
    hideSeekPreview();
    window.removeEventListener('keydown', onKeyDown);
    document.removeEventListener('visibilitychange', onVisibilityChange);
    window.removeEventListener('pagehide', onPageHide);
    destroyEngines();
    parsedBook?.cleanup();
    parsedBook = null;
    parsedComic?.cleanup();
    parsedComic = null;
    document.title = '素笺 · 本地电子书与漫画阅读器';
  };
}

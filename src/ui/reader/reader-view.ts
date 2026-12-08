import type { Bookmark, ParsedBook, ParsedComic, ReaderSettings } from '../../types/index.js';
import { parseComic } from '../../core/comic-parser.js';
import { parseEpub } from '../../core/epub-parser.js';
import { calculateBookPercent, clampRatio, isNearBookmarkPosition } from '../../core/progress.js';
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
import {
  applySettingsToDocument,
  loadSettings,
  saveSettings,
} from '../../storage/settings-store.js';
import { showToast } from '../components/toast.js';
import { navigateToBookshelf } from '../router.js';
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
  let chapterCharCounts: number[] = [];
  let settings: ReaderSettings = loadSettings();
  let bookmarks: Bookmark[] = [];

  let currentChapterIndex = 0;
  let currentChapterRatio = 0;
  let currentBookPercent = 0;

  let scrollEngine: ScrollEngine | null = null;
  let pagedEngine: PagedEngine | null = null;
  let comicEngine: ComicEngine | null = null;
  let saveTimer: number | null = null;

  const isComicMode = (): boolean => parsedComic !== null;
  const getTotalChapterCount = (): number =>
    parsedComic ? parsedComic.chapters.length : parsedBook?.chapters.length ?? 0;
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

  topActions.append(tocBtn, quickBookmarkBtn, bookmarksPanelBtn, settingsBtn);
  topbar.append(topLeft, topActions);

  // Stage
  const stage = document.createElement('main');
  stage.className = 'reader-stage';
  stage.innerHTML = `<div class="reader-loading">正在解析书籍内容…</div>`;

  // Bottom status bar
  const statusbar = document.createElement('footer');
  statusbar.className = 'reader-statusbar';
  statusbar.dataset.testid = 'reader-statusbar';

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

  statusbar.append(statusLeft, statusRight);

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

    const hasNearby = Boolean(findNearbyBookmark());
    quickBookmarkBtn.classList.toggle('is-active', hasNearby);
    quickBookmarkBtn.innerHTML = hasNearby
      ? `<span>★</span><span class="reader-action-label">已加签</span>`
      : `<span>☆</span><span class="reader-action-label">加书签</span>`;
    quickBookmarkBtn.setAttribute('aria-label', hasNearby ? '移除当前位置书签' : '为当前位置添加书签');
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
      settings.mode === 'paginated'
        ? pagedEngine?.getStatusText() ?? ''
        : scrollEngine?.getStatusText() ?? '';

    statusSubProgressEl.textContent = engineStatus;
    statusModeEl.textContent = settings.mode === 'paginated' ? '分页模式' : '滚动模式';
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
    if (settings.mode === 'paginated') {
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

    if (settings.mode === 'paginated') {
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
    onUpdateSettings: (patch) => {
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
        mountActiveEngine();
        void renderChapter(currentChapterIndex, savedRatio);
        return;
      }

      // 字号、行距、版心宽度、字体改变后，保持当前 chapterRatio 重排定位
      window.requestAnimationFrame(() => {
        if (disposed) return;
        if (settings.mode === 'paginated') {
          pagedEngine?.relayoutPreserveRatio();
        } else {
          scrollEngine?.relayoutPreserveRatio();
        }
        updateStatusBar();
      });
    },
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
    window.removeEventListener('keydown', onKeyDown);
    document.removeEventListener('visibilitychange', onVisibilityChange);
    window.removeEventListener('pagehide', onPageHide);
    destroyEngines();
    parsedBook?.cleanup();
    parsedBook = null;
    parsedComic?.cleanup();
    parsedComic = null;
    document.title = '素笺 · 本地电子书阅读器';
  };
}

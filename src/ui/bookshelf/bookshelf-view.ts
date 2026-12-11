import type {
  BookMeta,
  BookshelfFilter,
  BookshelfSortBy,
  ReaderTheme,
} from '../../types/index.js';
import {
  filterAndSortBooks,
  loadBookshelfSort,
  saveBookshelfSort,
} from '../../core/bookshelf.js';
import { importBookFiles, type DuplicateStrategy } from '../../core/importer.js';
import { ensureInitialSampleBooksSeeded, loadSampleBooksNow } from '../../core/sample-books.js';
import { promptPwaInstall, subscribeInstallAvailability } from '../../pwa/pwa-manager.js';
import { deleteBook, listBooks } from '../../storage/book-store.js';
import { applySettingsToDocument, loadSettings, saveSettings } from '../../storage/settings-store.js';
import { showBackupModal } from '../components/backup-modal.js';
import { showConfirmModal } from '../components/confirm-modal.js';
import { showDuplicateModal } from '../components/duplicate-modal.js';
import { showToast } from '../components/toast.js';
import { navigateToReader } from '../router.js';

const THEME_CYCLE: ReaderTheme[] = ['light', 'sepia', 'dark'];
const THEME_LABELS: Record<ReaderTheme, string> = {
  light: '日间',
  sepia: '米黄',
  dark: '夜间',
};

const FILTER_OPTIONS: { value: BookshelfFilter; label: string; testId: string }[] = [
  { value: 'all', label: '全部', testId: 'bookshelf-filter-all' },
  { value: 'ebook', label: '电子书', testId: 'bookshelf-filter-ebook' },
  { value: 'comic', label: '漫画', testId: 'bookshelf-filter-comic' },
];

const SORT_OPTIONS: { value: BookshelfSortBy; label: string }[] = [
  { value: 'lastRead', label: '最近阅读' },
  { value: 'addedAt', label: '最近添加' },
  { value: 'title', label: '按书名' },
  { value: 'progress', label: '按阅读进度' },
];

function formatProgressText(percent: number): string {
  if (percent <= 0) return '未开始阅读';
  if (percent >= 99.9) return '已读完';
  return `已读 ${percent.toFixed(1)}%`;
}

export function mountBookshelfView(container: HTMLElement): () => void {
  let disposed = false;
  let importing = false;
  const pendingImportBatches: File[][] = [];
  let dragDepth = 0;
  let activeFilter: BookshelfFilter = 'all';
  let activeSort: BookshelfSortBy = loadBookshelfSort();
  let searchQuery = '';
  let cachedBooks: BookMeta[] = [];

  container.innerHTML = '';

  const page = document.createElement('div');
  page.className = 'bookshelf-page';

  // Hidden file input
  const fileInput = document.createElement('input');
  fileInput.type = 'file';
  fileInput.accept = '.epub,.txt,.cbz,.zip';
  fileInput.multiple = true;
  fileInput.className = 'sr-only';
  fileInput.dataset.testid = 'book-file-input';

  // Header
  const header = document.createElement('header');
  header.className = 'bookshelf-header';

  const headerInner = document.createElement('div');
  headerInner.className = 'bookshelf-header-inner';

  const brand = document.createElement('div');
  brand.className = 'brand';
  brand.innerHTML = `
    <h1 class="brand-title">素笺</h1>
    <span class="brand-subtitle">本地电子书与漫画阅读器</span>
  `;

  const actions = document.createElement('div');
  actions.className = 'bookshelf-actions';

  const themeBtn = document.createElement('button');
  themeBtn.type = 'button';
  themeBtn.className = 'btn btn-secondary';
  themeBtn.dataset.testid = 'bookshelf-theme-toggle';

  const updateThemeButton = () => {
    const currentTheme = loadSettings().theme;
    themeBtn.textContent = `主题：${THEME_LABELS[currentTheme]}`;
    themeBtn.setAttribute('aria-label', `切换阅读主题，当前为${THEME_LABELS[currentTheme]}`);
  };
  updateThemeButton();

  const installBtn = document.createElement('button');
  installBtn.type = 'button';
  installBtn.className = 'btn btn-secondary';
  installBtn.textContent = '安装应用';
  installBtn.title = '安装为离线桌面/手机应用';
  installBtn.dataset.testid = 'bookshelf-install-pwa-btn';
  installBtn.hidden = true;

  const backupBtn = document.createElement('button');
  backupBtn.type = 'button';
  backupBtn.className = 'btn btn-secondary';
  backupBtn.textContent = '备份';
  backupBtn.title = '数据备份与恢复';
  backupBtn.setAttribute('aria-label', '数据备份与恢复');
  backupBtn.dataset.testid = 'bookshelf-backup-btn';

  const importBtn = document.createElement('button');
  importBtn.type = 'button';
  importBtn.className = 'btn btn-primary';
  importBtn.textContent = '+ 导入书籍';
  importBtn.dataset.testid = 'bookshelf-import-btn';

  actions.append(installBtn, backupBtn, themeBtn, importBtn);
  headerInner.append(brand, actions);
  header.appendChild(headerInner);

  // Main
  const main = document.createElement('main');
  main.className = 'bookshelf-main';

  // Persistent empty state container (shown only when bookshelf has 0 books)
  const emptyHost = document.createElement('div');

  // Persistent toolbar (kept mounted while typing so search input never loses focus)
  const toolbarEl = document.createElement('div');
  toolbarEl.className = 'bookshelf-meta-bar';
  toolbarEl.hidden = true;

  const metaLeft = document.createElement('div');
  metaLeft.className = 'bookshelf-meta-left';

  const filterGroup = document.createElement('div');
  filterGroup.className = 'bookshelf-filter-group';
  filterGroup.setAttribute('role', 'tablist');
  filterGroup.setAttribute('aria-label', '按类型筛选书架');

  const filterButtons = new Map<BookshelfFilter, HTMLButtonElement>();
  for (const opt of FILTER_OPTIONS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'bookshelf-filter-btn';
    btn.setAttribute('role', 'tab');
    btn.dataset.testid = opt.testId;
    btn.addEventListener('click', () => {
      if (activeFilter === opt.value) return;
      activeFilter = opt.value;
      renderGrid();
    });
    filterButtons.set(opt.value, btn);
    filterGroup.appendChild(btn);
  }

  metaLeft.appendChild(filterGroup);

  const controlsEl = document.createElement('div');
  controlsEl.className = 'bookshelf-controls';

  // Search box
  const searchWrap = document.createElement('div');
  searchWrap.className = 'bookshelf-search-wrap';

  const searchIcon = document.createElement('span');
  searchIcon.className = 'bookshelf-search-icon';
  searchIcon.setAttribute('aria-hidden', 'true');
  searchIcon.innerHTML = `
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <circle cx="11" cy="11" r="8"></circle>
      <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
    </svg>
  `;

  const searchInput = document.createElement('input');
  searchInput.type = 'search';
  searchInput.className = 'bookshelf-search-input';
  searchInput.placeholder = '搜索书名或作者…';
  searchInput.setAttribute('aria-label', '搜索书架');
  searchInput.dataset.testid = 'bookshelf-search-input';

  const searchClearBtn = document.createElement('button');
  searchClearBtn.type = 'button';
  searchClearBtn.className = 'bookshelf-search-clear';
  searchClearBtn.textContent = '×';
  searchClearBtn.title = '清空搜索';
  searchClearBtn.setAttribute('aria-label', '清空搜索');
  searchClearBtn.dataset.testid = 'bookshelf-search-clear';
  searchClearBtn.hidden = true;

  searchWrap.append(searchIcon, searchInput, searchClearBtn);

  // Sort selector
  const sortWrap = document.createElement('label');
  sortWrap.className = 'bookshelf-sort-wrap';

  const sortLabel = document.createElement('span');
  sortLabel.className = 'bookshelf-sort-label';
  sortLabel.textContent = '排序';

  const sortSelect = document.createElement('select');
  sortSelect.className = 'bookshelf-sort-select';
  sortSelect.setAttribute('aria-label', '书架排序方式');
  sortSelect.dataset.testid = 'bookshelf-sort-select';

  for (const opt of SORT_OPTIONS) {
    const optionEl = document.createElement('option');
    optionEl.value = opt.value;
    optionEl.textContent = opt.label;
    sortSelect.appendChild(optionEl);
  }
  sortSelect.value = activeSort;

  sortWrap.append(sortLabel, sortSelect);
  controlsEl.append(searchWrap, sortWrap);
  toolbarEl.append(metaLeft, controlsEl);

  const contentHost = document.createElement('div');
  main.append(emptyHost, toolbarEl, contentHost);

  // Drag overlay
  const dropOverlay = document.createElement('div');
  dropOverlay.className = 'drop-overlay';
  dropOverlay.innerHTML = `
    <div class="drop-overlay-card">
      <p class="drop-overlay-title">松开鼠标导入书籍或漫画</p>
      <p class="drop-overlay-sub">支持同时拖入多个 .epub、.txt、.cbz 或 .zip 文件</p>
    </div>
  `;

  page.append(fileInput, header, main, dropOverlay);
  container.appendChild(page);

  const updateToolbarCounts = () => {
    const comicCount = cachedBooks.filter((b) => b.format === 'cbz').length;
    const ebookCount = cachedBooks.length - comicCount;

    for (const opt of FILTER_OPTIONS) {
      const btn = filterButtons.get(opt.value);
      if (!btn) continue;
      const count =
        opt.value === 'all'
          ? cachedBooks.length
          : opt.value === 'comic'
            ? comicCount
            : ebookCount;
      const isActive = activeFilter === opt.value;
      btn.classList.toggle('is-active', isActive);
      btn.setAttribute('aria-selected', String(isActive));
      btn.textContent = `${opt.label} (${count})`;
    }

    searchClearBtn.hidden = searchQuery.length === 0;
  };

  const renderEmptyBookshelf = () => {
    emptyHost.innerHTML = '';
    const empty = document.createElement('section');
    empty.className = 'empty-shelf';
    empty.dataset.testid = 'empty-bookshelf';
    empty.innerHTML = `
      <div class="empty-shelf-icon" aria-hidden="true">
        <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
          <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"></path>
          <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"></path>
        </svg>
      </div>
      <h2 class="empty-shelf-title">书架还是空的</h2>
      <p class="empty-shelf-desc">将本地 .epub、.txt 电子书或 .cbz、.zip 漫画拖拽到此处，或先载入内置体验样本感受「一笺一读」。<br/>所有文件、进度与书签均保存在当前浏览器本地。</p>
    `;
    const ctaRow = document.createElement('div');
    ctaRow.className = 'empty-shelf-actions';

    const cta = document.createElement('button');
    cta.type = 'button';
    cta.className = 'btn btn-primary';
    cta.textContent = '选择本地电子书 / 漫画';
    cta.dataset.testid = 'empty-import-btn';
    cta.addEventListener('click', () => fileInput.click());

    const loadSamplesBtn = document.createElement('button');
    loadSamplesBtn.type = 'button';
    loadSamplesBtn.className = 'btn btn-secondary';
    loadSamplesBtn.textContent = '载入体验样本';
    loadSamplesBtn.dataset.testid = 'empty-load-samples-btn';
    loadSamplesBtn.addEventListener('click', async () => {
      if (importing || disposed) return;
      importing = true;
      importBtn.disabled = true;
      loadSamplesBtn.disabled = true;
      loadSamplesBtn.textContent = '载入中…';
      try {
        const added = await loadSampleBooksNow();
        if (disposed) return;
        if (added > 0) {
          showToast(`已载入 ${added} 本体验样本`);
        }
        await refreshBooks();
      } catch (err) {
        if (!disposed) {
          showToast(err instanceof Error ? err.message : '载入体验样本失败', 'error');
        }
      } finally {
        importing = false;
        importBtn.disabled = false;
        loadSamplesBtn.disabled = false;
        loadSamplesBtn.textContent = '载入体验样本';
      }
    });

    ctaRow.append(cta, loadSamplesBtn);
    empty.appendChild(ctaRow);
    emptyHost.appendChild(empty);
  };

  const renderGrid = () => {
    if (disposed) return;

    if (cachedBooks.length === 0) {
      toolbarEl.hidden = true;
      contentHost.innerHTML = '';
      renderEmptyBookshelf();
      return;
    }

    emptyHost.innerHTML = '';
    toolbarEl.hidden = false;
    updateToolbarCounts();
    contentHost.innerHTML = '';

    const visibleBooks = filterAndSortBooks(cachedBooks, {
      filter: activeFilter,
      sortBy: activeSort,
      query: searchQuery,
    });

    if (visibleBooks.length === 0) {
      const trimmedQuery = searchQuery.trim();
      if (trimmedQuery) {
        const emptySearch = document.createElement('section');
        emptySearch.className = 'empty-shelf empty-shelf-filtered';
        emptySearch.dataset.testid = 'empty-search-bookshelf';

        const title = document.createElement('h2');
        title.className = 'empty-shelf-title';
        title.textContent = `未找到与「${trimmedQuery}」匹配的书籍`;

        const desc = document.createElement('p');
        desc.className = 'empty-shelf-desc';
        desc.textContent =
          activeFilter === 'all'
            ? '试试更换关键词，或清空搜索查看全部书架内容。'
            : '试试切换分类标签或清空搜索关键词。';

        const resetBtn = document.createElement('button');
        resetBtn.type = 'button';
        resetBtn.className = 'btn btn-secondary';
        resetBtn.textContent = '清除搜索';
        resetBtn.dataset.testid = 'clear-search-btn';
        resetBtn.addEventListener('click', () => {
          searchQuery = '';
          searchInput.value = '';
          renderGrid();
          searchInput.focus();
        });

        emptySearch.append(title, desc, resetBtn);
        contentHost.appendChild(emptySearch);
        return;
      }

      const emptyFiltered = document.createElement('section');
      emptyFiltered.className = 'empty-shelf empty-shelf-filtered';
      emptyFiltered.dataset.testid = 'empty-filtered-bookshelf';
      const targetLabel = activeFilter === 'comic' ? '漫画' : '电子书';
      const extHint = activeFilter === 'comic' ? '.cbz / .zip' : '.epub / .txt';
      emptyFiltered.innerHTML = `
        <h2 class="empty-shelf-title">当前分类暂无${targetLabel}</h2>
        <p class="empty-shelf-desc">拖入 ${extHint} 文件，或点击右上角“导入书籍”按钮添加。</p>
      `;
      contentHost.appendChild(emptyFiltered);
      return;
    }

    const grid = document.createElement('div');
    grid.className = 'book-grid';
    grid.dataset.testid = 'book-grid';

    for (const book of visibleBooks) {
      const card = document.createElement('article');
      card.className = 'book-card';
      card.dataset.testid = 'book-card';
      card.dataset.bookId = book.id;
      card.tabIndex = 0;
      card.setAttribute('role', 'button');
      card.setAttribute('aria-label', `打开《${book.title}》`);

      const coverWrap = document.createElement('div');
      coverWrap.className = 'book-cover-wrap';

      const img = document.createElement('img');
      img.className = 'book-cover-img';
      img.src = book.coverDataUrl;
      img.alt = `${book.title} 封面`;
      img.loading = 'lazy';

      const badge = document.createElement('span');
      badge.className = `book-format-badge${book.format === 'cbz' ? ' is-comic' : ''}`;
      badge.textContent = book.format.toUpperCase();

      const deleteBtn = document.createElement('button');
      deleteBtn.type = 'button';
      deleteBtn.className = 'book-delete-btn';
      deleteBtn.title = '移除书籍';
      deleteBtn.setAttribute('aria-label', `移除《${book.title}》`);
      deleteBtn.dataset.testid = 'book-delete-btn';
      deleteBtn.innerHTML = `
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <polyline points="3 6 5 6 21 6"></polyline>
          <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path>
          <path d="M10 11v6"></path>
          <path d="M14 11v6"></path>
          <path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"></path>
        </svg>
      `;

      deleteBtn.addEventListener('click', async (event) => {
        event.stopPropagation();
        const confirmed = await showConfirmModal({
          title: '移除书籍',
          message: `确定要从书架移除《${book.title}》吗？移除后将同时清理本地文件缓存、阅读进度和全部书签。`,
          confirmText: '确认移除',
          cancelText: '取消',
          danger: true,
        });
        if (!confirmed || disposed) return;
        try {
          await deleteBook(book.id);
          showToast(`已移除《${book.title}》`);
          await refreshBooks();
        } catch (err) {
          showToast(err instanceof Error ? err.message : '移除书籍失败', 'error');
        }
      });

      coverWrap.append(img, badge, deleteBtn);

      const body = document.createElement('div');
      body.className = 'book-card-body';

      const titleEl = document.createElement('h3');
      titleEl.className = 'book-card-title';
      titleEl.textContent = book.title;

      const authorEl = document.createElement('p');
      authorEl.className = 'book-card-author';
      authorEl.textContent = book.author;

      const progressWrap = document.createElement('div');
      progressWrap.className = 'book-card-progress';

      const track = document.createElement('div');
      track.className = 'progress-track';
      const fill = document.createElement('div');
      fill.className = 'progress-fill';
      fill.style.width = `${Math.max(0, Math.min(100, book.progressPercent))}%`;
      track.appendChild(fill);

      const label = document.createElement('span');
      label.className = 'progress-label';
      label.dataset.testid = 'book-progress-label';
      label.textContent = formatProgressText(book.progressPercent);

      progressWrap.append(track, label);
      body.append(titleEl, authorEl, progressWrap);

      card.append(coverWrap, body);
      card.addEventListener('click', () => navigateToReader(book.id));
      card.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          navigateToReader(book.id);
        }
      });

      grid.appendChild(card);
    }

    contentHost.appendChild(grid);
  };

  const refreshBooks = async () => {
    try {
      const books = await listBooks();
      cachedBooks = books;
      renderGrid();
    } catch (err) {
      showToast(err instanceof Error ? err.message : '读取书架失败', 'error');
    }
  };

  searchInput.addEventListener('input', () => {
    searchQuery = searchInput.value;
    renderGrid();
  });

  searchInput.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && searchQuery) {
      event.preventDefault();
      searchQuery = '';
      searchInput.value = '';
      renderGrid();
    }
  });

  searchClearBtn.addEventListener('click', () => {
    searchQuery = '';
    searchInput.value = '';
    renderGrid();
    searchInput.focus();
  });

  sortSelect.addEventListener('change', () => {
    activeSort = saveBookshelfSort(sortSelect.value as BookshelfSortBy);
    renderGrid();
  });

  const handleImportFiles = async (files: FileList | File[]) => {
    const batch = Array.from(files);
    if (batch.length === 0) return;

    if (importing) {
      pendingImportBatches.push(batch);
      return;
    }

    importing = true;
    importBtn.disabled = true;
    importBtn.textContent = '导入中…';

    try {
      let currentBatch: File[] | undefined = batch;
      while (currentBatch && !disposed) {
        let batchDuplicateStrategy: DuplicateStrategy | null = null;
        const { imported, replaced, skipped, failed } = await importBookFiles(currentBatch, {
          onDuplicate: async (notice) => {
            if (disposed) return 'skip';
            if (batchDuplicateStrategy !== null) {
              return batchDuplicateStrategy;
            }
            const decision = await showDuplicateModal(notice);
            if (decision.applyToAll) {
              batchDuplicateStrategy = decision.strategy;
            }
            return decision.strategy;
          },
        });

        const summaryParts: string[] = [];
        if (imported.length > 0) {
          summaryParts.push(
            imported.length === 1 && replaced.length === 0 && skipped.length === 0
              ? `已导入《${imported[0]!.title}》`
              : `已导入 ${imported.length} 本`,
          );
        }
        if (replaced.length > 0) {
          summaryParts.push(
            replaced.length === 1 && imported.length === 0 && skipped.length === 0
              ? `已更新《${replaced[0]!.title}》（保留原有进度与书签）`
              : `替换更新 ${replaced.length} 本`,
          );
        }
        if (skipped.length > 0) {
          summaryParts.push(
            skipped.length === 1 && imported.length === 0 && replaced.length === 0
              ? `《${skipped[0]!.existingBook.title}》已在书架中，已跳过重复导入`
              : `跳过 ${skipped.length} 本重复`,
          );
        }

        if (summaryParts.length > 0) {
          showToast(summaryParts.join('，'));
        }
        for (const fail of failed) {
          showToast(`《${fail.fileName}》导入失败：${fail.reason}`, 'error', 4200);
        }
        await refreshBooks();

        currentBatch = pendingImportBatches.shift();
      }
    } finally {
      importing = false;
      importBtn.disabled = false;
      importBtn.textContent = '+ 导入书籍';
    }
  };

  let closeBackupModal: (() => void) | null = null;

  const unsubscribeInstall = subscribeInstallAvailability((available) => {
    if (!disposed) {
      installBtn.hidden = !available;
    }
  });

  installBtn.addEventListener('click', async () => {
    const outcome = await promptPwaInstall();
    if (outcome === 'accepted') {
      showToast('已安装素笺阅读器，后续可直接离线打开');
    }
  });

  backupBtn.addEventListener('click', () => {
    closeBackupModal?.();
    closeBackupModal = showBackupModal({
      onRestored: async () => {
        updateThemeButton();
        await refreshBooks();
      },
    });
  });

  themeBtn.addEventListener('click', () => {
    const current = loadSettings().theme;
    const nextIdx = (THEME_CYCLE.indexOf(current) + 1) % THEME_CYCLE.length;
    const nextTheme = THEME_CYCLE[nextIdx]!;
    const updated = saveSettings({ theme: nextTheme });
    applySettingsToDocument(updated);
    updateThemeButton();
  });

  importBtn.addEventListener('click', () => fileInput.click());

  fileInput.addEventListener('change', () => {
    if (fileInput.files && fileInput.files.length > 0) {
      const picked = Array.from(fileInput.files);
      fileInput.value = '';
      void handleImportFiles(picked);
    }
  });

  const onDragEnter = (event: DragEvent) => {
    if (!event.dataTransfer?.types.includes('Files')) return;
    event.preventDefault();
    dragDepth++;
    dropOverlay.classList.add('is-visible');
  };

  const onDragOver = (event: DragEvent) => {
    if (!event.dataTransfer?.types.includes('Files')) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
  };

  const onDragLeave = (event: DragEvent) => {
    if (!event.dataTransfer?.types.includes('Files')) return;
    event.preventDefault();
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) {
      dropOverlay.classList.remove('is-visible');
    }
  };

  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    dragDepth = 0;
    dropOverlay.classList.remove('is-visible');
    const files = event.dataTransfer?.files;
    if (files && files.length > 0) {
      void handleImportFiles(files);
    }
  };

  window.addEventListener('dragenter', onDragEnter);
  window.addEventListener('dragover', onDragOver);
  window.addEventListener('dragleave', onDragLeave);
  window.addEventListener('drop', onDrop);

  void (async () => {
    try {
      await ensureInitialSampleBooksSeeded();
    } catch {
      // 样本初始化失败不影响正常使用书架
    }
    if (!disposed) {
      await refreshBooks();
    }
  })();

  return () => {
    disposed = true;
    unsubscribeInstall();
    closeBackupModal?.();
    closeBackupModal = null;
    window.removeEventListener('dragenter', onDragEnter);
    window.removeEventListener('dragover', onDragOver);
    window.removeEventListener('dragleave', onDragLeave);
    window.removeEventListener('drop', onDrop);
  };
}

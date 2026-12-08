import type { BookMeta, ReaderTheme } from '../../types/index.js';
import { importBookFiles } from '../../core/importer.js';
import { promptPwaInstall, subscribeInstallAvailability } from '../../pwa/pwa-manager.js';
import { deleteBook, listBooks } from '../../storage/book-store.js';
import { applySettingsToDocument, loadSettings, saveSettings } from '../../storage/settings-store.js';
import { showBackupModal } from '../components/backup-modal.js';
import { showConfirmModal } from '../components/confirm-modal.js';
import { showToast } from '../components/toast.js';
import { navigateToReader } from '../router.js';

const THEME_CYCLE: ReaderTheme[] = ['light', 'sepia', 'dark'];
const THEME_LABELS: Record<ReaderTheme, string> = {
  light: '日间',
  sepia: '米黄',
  dark: '夜间',
};

function formatProgressText(percent: number): string {
  if (percent <= 0) return '未开始阅读';
  if (percent >= 99.9) return '已读完';
  return `已读 ${percent.toFixed(1)}%`;
}

type BookshelfFilter = 'all' | 'ebook' | 'comic';

const FILTER_OPTIONS: { value: BookshelfFilter; label: string; testId: string }[] = [
  { value: 'all', label: '全部', testId: 'bookshelf-filter-all' },
  { value: 'ebook', label: '电子书', testId: 'bookshelf-filter-ebook' },
  { value: 'comic', label: '漫画', testId: 'bookshelf-filter-comic' },
];

function matchesBookshelfFilter(book: BookMeta, filter: BookshelfFilter): boolean {
  if (filter === 'comic') return book.format === 'cbz';
  if (filter === 'ebook') return book.format !== 'cbz';
  return true;
}

export function mountBookshelfView(container: HTMLElement): () => void {
  let disposed = false;
  let importing = false;
  let dragDepth = 0;
  let activeFilter: BookshelfFilter = 'all';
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
    <span class="brand-subtitle">本地电子书阅读器</span>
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

  const renderBooks = (books: BookMeta[]) => {
    if (disposed) return;
    main.innerHTML = '';

    if (books.length === 0) {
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
        <p class="empty-shelf-desc">将本地 .epub、.txt 电子书或 .cbz、.zip 漫画拖拽到此处，或点击下方按钮导入。<br/>所有文件、进度与书签均保存在当前浏览器本地。</p>
      `;
      const cta = document.createElement('button');
      cta.type = 'button';
      cta.className = 'btn btn-primary';
      cta.textContent = '选择本地电子书 / 漫画';
      cta.dataset.testid = 'empty-import-btn';
      cta.addEventListener('click', () => fileInput.click());
      empty.appendChild(cta);
      main.appendChild(empty);
      return;
    }

    const filteredBooks = books.filter((b) => matchesBookshelfFilter(b, activeFilter));
    const comicCount = books.filter((b) => b.format === 'cbz').length;
    const ebookCount = books.length - comicCount;

    const metaBar = document.createElement('div');
    metaBar.className = 'bookshelf-meta-bar';

    const metaLeft = document.createElement('div');
    metaLeft.className = 'bookshelf-meta-left';

    const filterGroup = document.createElement('div');
    filterGroup.className = 'bookshelf-filter-group';
    filterGroup.setAttribute('role', 'tablist');
    filterGroup.setAttribute('aria-label', '按类型筛选书架');

    for (const opt of FILTER_OPTIONS) {
      const count =
        opt.value === 'all' ? books.length : opt.value === 'comic' ? comicCount : ebookCount;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `bookshelf-filter-btn${activeFilter === opt.value ? ' is-active' : ''}`;
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-selected', String(activeFilter === opt.value));
      btn.dataset.testid = opt.testId;
      btn.textContent = `${opt.label} (${count})`;
      btn.addEventListener('click', () => {
        if (activeFilter === opt.value) return;
        activeFilter = opt.value;
        renderBooks(cachedBooks);
      });
      filterGroup.appendChild(btn);
    }

    const summarySpan = document.createElement('span');
    summarySpan.className = 'bookshelf-summary';
    summarySpan.innerHTML = `按最近阅读排序`;

    metaLeft.append(filterGroup, summarySpan);

    const hintSpan = document.createElement('span');
    hintSpan.className = 'bookshelf-hint';
    hintSpan.textContent = '支持拖拽 .epub / .txt / .cbz / .zip 快速导入';

    metaBar.append(metaLeft, hintSpan);
    main.appendChild(metaBar);

    if (filteredBooks.length === 0) {
      const emptyFiltered = document.createElement('section');
      emptyFiltered.className = 'empty-shelf empty-shelf-filtered';
      emptyFiltered.dataset.testid = 'empty-filtered-bookshelf';
      const targetLabel = activeFilter === 'comic' ? '漫画' : '电子书';
      const extHint = activeFilter === 'comic' ? '.cbz / .zip' : '.epub / .txt';
      emptyFiltered.innerHTML = `
        <h2 class="empty-shelf-title">当前分类暂无${targetLabel}</h2>
        <p class="empty-shelf-desc">拖入 ${extHint} 文件，或点击右上角“导入书籍”按钮添加。</p>
      `;
      main.appendChild(emptyFiltered);
      return;
    }

    const grid = document.createElement('div');
    grid.className = 'book-grid';
    grid.dataset.testid = 'book-grid';

    for (const book of filteredBooks) {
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

    main.appendChild(grid);
  };

  const refreshBooks = async () => {
    try {
      const books = await listBooks();
      cachedBooks = books;
      renderBooks(books);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '读取书架失败', 'error');
    }
  };

  const handleImportFiles = async (files: FileList | File[]) => {
    if (importing || files.length === 0) return;
    importing = true;
    importBtn.disabled = true;
    importBtn.textContent = '导入中…';

    try {
      const { imported, failed } = await importBookFiles(files);
      if (imported.length > 0) {
        const msg =
          imported.length === 1
            ? `已导入《${imported[0]!.title}》`
            : `已成功导入 ${imported.length} 本书`;
        showToast(msg);
      }
      for (const fail of failed) {
        showToast(`《${fail.fileName}》导入失败：${fail.reason}`, 'error', 4200);
      }
      await refreshBooks();
    } finally {
      importing = false;
      importBtn.disabled = false;
      importBtn.textContent = '+ 导入书籍';
      fileInput.value = '';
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
      void handleImportFiles(fileInput.files);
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

  void refreshBooks();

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

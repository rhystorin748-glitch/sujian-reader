export type BookFormat = 'epub' | 'txt' | 'cbz';
export type BookshelfFilter = 'all' | 'ebook' | 'comic';
export type BookshelfSortBy = 'lastRead' | 'addedAt' | 'title' | 'progress';
export type ReadingMode = 'cards' | 'scroll' | 'paginated';
export type ComicReadingMode = 'strip' | 'single';
export type ComicDirection = 'ltr' | 'rtl';
export type ComicFitMode = 'width' | 'contain';
export type ReaderTheme = 'light' | 'sepia' | 'dark';
export type ReaderFontFamily = 'system' | 'serif' | 'sans';

/** 书架展示用的轻量元数据（存于 IndexedDB books 表） */
export interface BookMeta {
  id: string;
  title: string;
  author: string;
  format: BookFormat;
  fileSize: number;
  coverDataUrl: string;
  chapterCount: number;
  totalChars: number;
  addedAt: number;
  lastReadAt: number;
  progressPercent: number;
  /** 可选内容指纹，用于高效精准识别重复导入 */
  fileFingerprint?: string;
}

/** 书籍原文件（独立存于 IndexedDB bookFiles 表，避免打开书架时加载大体积二进制） */
export interface BookFileRecord {
  bookId: string;
  fileName: string;
  data: ArrayBuffer;
}

/** 解析后的统一章节结构（阅读时按需载入内存） */
export interface Chapter {
  index: number;
  id: string;
  title: string;
  href?: string;
  charCount: number;
  getHtml: () => Promise<string>;
}

export interface TocItem {
  title: string;
  chapterIndex: number;
  anchor?: string;
  level: number;
}

export interface ParsedBook {
  title: string;
  author: string;
  coverDataUrl?: string;
  chapters: Chapter[];
  toc: TocItem[];
  cleanup: () => void;
}

/** 漫画单页结构（按需解压与释放 Blob URL） */
export interface ComicPage {
  index: number;
  name: string;
  mimeType: string;
  loadUrl: () => Promise<string>;
  releaseUrl: () => void;
}

/** 漫画分话/分卷结构 */
export interface ComicChapter {
  index: number;
  id: string;
  title: string;
  pages: ComicPage[];
}

export interface ParsedComic {
  title: string;
  author: string;
  coverDataUrl?: string;
  chapters: ComicChapter[];
  toc: TocItem[];
  totalPages: number;
  cleanup: () => void;
}

/** 阅读进度（存于 IndexedDB progress 表） */
export interface ReadingProgress {
  bookId: string;
  chapterIndex: number;
  chapterRatio: number;
  percent: number;
  updatedAt: number;
}

/** 轻量书签（存于 IndexedDB bookmarks 表） */
export interface Bookmark {
  id: string;
  bookId: string;
  chapterIndex: number;
  chapterTitle: string;
  chapterRatio: number;
  excerpt: string;
  createdAt: number;
}

/** 全局排版与主题设置（存于 localStorage） */
export interface ReaderSettings {
  theme: ReaderTheme;
  mode: ReadingMode;
  fontSize: number;
  lineHeight: number;
  contentWidth: number;
  fontFamily: ReaderFontFamily;
  comicMode: ComicReadingMode;
  comicDirection: ComicDirection;
  comicFit: ComicFitMode;
}

export interface BackupProgressRecord {
  chapterIndex: number;
  chapterRatio: number;
  percent: number;
  updatedAt: number;
}

export interface BackupBookmarkRecord {
  id: string;
  chapterIndex: number;
  chapterTitle: string;
  chapterRatio: number;
  excerpt: string;
  createdAt: number;
}

export interface BackupBookEntry {
  bookId: string;
  title: string;
  author: string;
  format: BookFormat;
  fileSize: number;
  chapterCount: number;
  progress?: BackupProgressRecord;
  bookmarks: BackupBookmarkRecord[];
}

export interface ReaderBackupV1 {
  schemaVersion: 1;
  app: 'local-ebook-reader';
  exportedAt: number;
  settings: ReaderSettings;
  books: BackupBookEntry[];
}

export interface BackupSummary {
  bookCount: number;
  booksWithProgressCount: number;
  bookmarkCount: number;
}

export interface BackupRestoreResult {
  settings: ReaderSettings;
  matchedBooks: number;
  restoredProgressCount: number;
  restoredBookmarksCount: number;
  skippedDuplicateBookmarksCount: number;
  unmatchedBooks: string[];
}

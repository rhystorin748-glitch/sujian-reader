import type {
  ComicDirection,
  ComicFitMode,
  ComicReadingMode,
  ReaderFontFamily,
  ReaderSettings,
  ReaderTheme,
  ReadingMode,
} from '../types/index.js';

export const SETTINGS_STORAGE_KEY = 'local-ebook-reader:settings:v1';

export const DEFAULT_READER_SETTINGS: Readonly<ReaderSettings> = {
  theme: 'light',
  mode: 'cards',
  fontSize: 18,
  lineHeight: 1.8,
  contentWidth: 760,
  fontFamily: 'serif',
  comicMode: 'strip',
  comicDirection: 'ltr',
  comicFit: 'width',
};

const VALID_THEMES = new Set<ReaderTheme>(['light', 'sepia', 'dark']);
const VALID_MODES = new Set<ReadingMode>(['cards', 'scroll', 'paginated']);
const VALID_FONTS = new Set<ReaderFontFamily>(['system', 'serif', 'sans']);
const VALID_COMIC_MODES = new Set<ComicReadingMode>(['strip', 'single']);
const VALID_COMIC_DIRECTIONS = new Set<ComicDirection>(['ltr', 'rtl']);
const VALID_COMIC_FITS = new Set<ComicFitMode>(['width', 'contain']);

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, value));
}

export function sanitizeSettings(input: unknown): ReaderSettings {
  const raw = (typeof input === 'object' && input !== null ? input : {}) as Record<
    string,
    unknown
  >;

  const theme = VALID_THEMES.has(raw.theme as ReaderTheme)
    ? (raw.theme as ReaderTheme)
    : DEFAULT_READER_SETTINGS.theme;

  const mode = VALID_MODES.has(raw.mode as ReadingMode)
    ? (raw.mode as ReadingMode)
    : DEFAULT_READER_SETTINGS.mode;

  const fontFamily = VALID_FONTS.has(raw.fontFamily as ReaderFontFamily)
    ? (raw.fontFamily as ReaderFontFamily)
    : DEFAULT_READER_SETTINGS.fontFamily;

  const fontSize = Math.round(clampNumber(raw.fontSize, 14, 28, DEFAULT_READER_SETTINGS.fontSize));
  const lineHeight =
    Math.round(clampNumber(raw.lineHeight, 1.4, 2.2, DEFAULT_READER_SETTINGS.lineHeight) * 10) /
    10;
  const contentWidth = Math.round(
    clampNumber(raw.contentWidth, 560, 1000, DEFAULT_READER_SETTINGS.contentWidth),
  );

  const comicMode = VALID_COMIC_MODES.has(raw.comicMode as ComicReadingMode)
    ? (raw.comicMode as ComicReadingMode)
    : DEFAULT_READER_SETTINGS.comicMode;

  const comicDirection = VALID_COMIC_DIRECTIONS.has(raw.comicDirection as ComicDirection)
    ? (raw.comicDirection as ComicDirection)
    : DEFAULT_READER_SETTINGS.comicDirection;

  const comicFit = VALID_COMIC_FITS.has(raw.comicFit as ComicFitMode)
    ? (raw.comicFit as ComicFitMode)
    : DEFAULT_READER_SETTINGS.comicFit;

  return {
    theme,
    mode,
    fontSize,
    lineHeight,
    contentWidth,
    fontFamily,
    comicMode,
    comicDirection,
    comicFit,
  };
}

function getStorage(): Storage | null {
  if (typeof window !== 'undefined' && window.localStorage && typeof window.localStorage.getItem === 'function') {
    return window.localStorage;
  }
  if (typeof localStorage !== 'undefined' && typeof localStorage.getItem === 'function') {
    return localStorage;
  }
  return null;
}

export function loadSettings(): ReaderSettings {
  try {
    const storage = getStorage();
    const raw = storage?.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_READER_SETTINGS };
    return sanitizeSettings(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_READER_SETTINGS };
  }
}

export function saveSettings(patch: Partial<ReaderSettings>): ReaderSettings {
  const next = sanitizeSettings({ ...loadSettings(), ...patch });
  try {
    getStorage()?.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // 忽略隐私模式或存储受限时的异常，仍返回内存中的新设置
  }
  return next;
}

const THEME_META_COLORS: Record<ReaderTheme, string> = {
  light: '#f7f5f0',
  sepia: '#f3ebd8',
  dark: '#15181e',
};

export function applySettingsToDocument(settings: ReaderSettings): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.dataset.theme = settings.theme;
  const themeMeta = document.querySelector('meta[name="theme-color"]');
  if (themeMeta) {
    themeMeta.setAttribute('content', THEME_META_COLORS[settings.theme]);
  }
  root.style.setProperty('--reader-font-size', `${settings.fontSize}px`);
  root.style.setProperty('--reader-line-height', String(settings.lineHeight));
  root.style.setProperty('--reader-content-width', `${settings.contentWidth}px`);

  const fontVar =
    settings.fontFamily === 'serif'
      ? 'var(--font-serif)'
      : settings.fontFamily === 'sans'
        ? 'var(--font-sans)'
        : 'var(--font-system)';
  root.style.setProperty('--reader-font-family', fontVar);
}

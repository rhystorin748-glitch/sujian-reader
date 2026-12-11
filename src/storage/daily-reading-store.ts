export const DAILY_READING_STORAGE_KEY = 'local-ebook-reader:daily-reading:v1';
export const DEFAULT_DAILY_CARD_TARGET = 10;

const MAX_STORED_VIEWED_KEYS = 500;

export interface DailyReadingState {
  date: string;
  count: number;
  target: number;
  reachedNow: boolean;
}

interface StoredDailyReadingRecord {
  date: string;
  viewedKeys: string[];
  target: number;
  celebrated: boolean;
}

export function getLocalDateKey(now = new Date()): string {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function getStorage(): Storage | null {
  if (
    typeof window !== 'undefined' &&
    window.localStorage &&
    typeof window.localStorage.getItem === 'function'
  ) {
    return window.localStorage;
  }
  if (typeof localStorage !== 'undefined' && typeof localStorage.getItem === 'function') {
    return localStorage;
  }
  return null;
}

function createEmptyRecord(date: string): StoredDailyReadingRecord {
  return {
    date,
    viewedKeys: [],
    target: DEFAULT_DAILY_CARD_TARGET,
    celebrated: false,
  };
}

function readRecord(date: string): StoredDailyReadingRecord {
  try {
    const raw = getStorage()?.getItem(DAILY_READING_STORAGE_KEY);
    if (!raw) return createEmptyRecord(date);
    const parsed = JSON.parse(raw) as Partial<StoredDailyReadingRecord> | null;
    if (!parsed || typeof parsed !== 'object' || parsed.date !== date) {
      return createEmptyRecord(date);
    }
    const viewedKeys = Array.isArray(parsed.viewedKeys)
      ? Array.from(
          new Set(
            parsed.viewedKeys.filter((item): item is string => typeof item === 'string' && item.length > 0),
          ),
        ).slice(0, MAX_STORED_VIEWED_KEYS)
      : [];
    const target =
      typeof parsed.target === 'number' && Number.isFinite(parsed.target) && parsed.target >= 1
        ? Math.floor(parsed.target)
        : DEFAULT_DAILY_CARD_TARGET;
    const celebrated = Boolean(parsed.celebrated) || viewedKeys.length >= target;
    return { date, viewedKeys, target, celebrated };
  } catch {
    return createEmptyRecord(date);
  }
}

function writeRecord(record: StoredDailyReadingRecord): void {
  try {
    getStorage()?.setItem(DAILY_READING_STORAGE_KEY, JSON.stringify(record));
  } catch {
    // 忽略隐私模式或配额受限时的写入异常
  }
}

export function loadDailyReadingState(now = new Date()): DailyReadingState {
  const date = getLocalDateKey(now);
  const record = readRecord(date);
  return {
    date: record.date,
    count: record.viewedKeys.length,
    target: record.target,
    reachedNow: false,
  };
}

export function recordDailyCardView(cardKey: string, now = new Date()): DailyReadingState {
  const date = getLocalDateKey(now);
  const record = readRecord(date);
  const trimmedKey = cardKey.trim();

  let reachedNow = false;
  if (trimmedKey && !record.viewedKeys.includes(trimmedKey)) {
    if (record.viewedKeys.length < MAX_STORED_VIEWED_KEYS) {
      record.viewedKeys.push(trimmedKey);
    }
    if (!record.celebrated && record.viewedKeys.length >= record.target) {
      record.celebrated = true;
      reachedNow = true;
    }
    writeRecord(record);
  }

  return {
    date: record.date,
    count: record.viewedKeys.length,
    target: record.target,
    reachedNow,
  };
}

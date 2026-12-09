export function clampRatio(ratio: number): number {
  if (!Number.isFinite(ratio)) return 0;
  if (ratio <= 0) return 0;
  if (ratio >= 1) return 1;
  return ratio;
}

export function calculateBookPercent(
  chapterCharCounts: number[],
  chapterIndex: number,
  chapterRatio: number,
): number {
  if (chapterCharCounts.length === 0) return 0;
  const totalChars = chapterCharCounts.reduce((sum, n) => sum + Math.max(1, n), 0);
  if (totalChars <= 0) return 0;

  const safeIndex = Math.max(0, Math.min(chapterIndex, chapterCharCounts.length - 1));
  const safeRatio = clampRatio(chapterRatio);

  let charsBefore = 0;
  for (let i = 0; i < safeIndex; i++) {
    charsBefore += Math.max(1, chapterCharCounts[i]!);
  }

  const currentChars = Math.max(1, chapterCharCounts[safeIndex]!);
  const rawPercent = ((charsBefore + currentChars * safeRatio) / totalChars) * 100;
  const clamped = Math.max(0, Math.min(100, rawPercent));
  return Math.round(clamped * 10) / 10;
}

export interface BookPosition {
  chapterIndex: number;
  chapterRatio: number;
}

/** 根据全书百分比（0~100）反算对应的章节索引与章内位置比例 */
export function resolveBookPositionFromPercent(
  chapterCharCounts: number[],
  percent: number,
): BookPosition {
  if (chapterCharCounts.length === 0) {
    return { chapterIndex: 0, chapterRatio: 0 };
  }
  if (!Number.isFinite(percent) || percent <= 0) {
    return { chapterIndex: 0, chapterRatio: 0 };
  }
  if (percent >= 100) {
    return { chapterIndex: chapterCharCounts.length - 1, chapterRatio: 1 };
  }

  const weights = chapterCharCounts.map((n) => Math.max(1, n));
  const totalWeight = weights.reduce((sum, w) => sum + w, 0);
  const targetOffset = (percent / 100) * totalWeight;

  let accumulated = 0;
  for (let i = 0; i < weights.length; i++) {
    const weight = weights[i]!;
    if (targetOffset < accumulated + weight || i === weights.length - 1) {
      return {
        chapterIndex: i,
        chapterRatio: clampRatio((targetOffset - accumulated) / weight),
      };
    }
    accumulated += weight;
  }

  return { chapterIndex: weights.length - 1, chapterRatio: 1 };
}

export function scrollPositionToRatio(
  scrollTop: number,
  scrollHeight: number,
  clientHeight: number,
): number {
  const maxScrollable = scrollHeight - clientHeight;
  if (maxScrollable <= 1) return 0;
  return clampRatio(scrollTop / maxScrollable);
}

export function ratioToScrollTop(
  ratio: number,
  scrollHeight: number,
  clientHeight: number,
): number {
  const maxScrollable = Math.max(0, scrollHeight - clientHeight);
  return Math.round(clampRatio(ratio) * maxScrollable);
}

export function pageIndexToRatio(currentPage: number, totalPages: number): number {
  if (totalPages <= 1) return 0;
  return clampRatio(currentPage / (totalPages - 1));
}

export function ratioToPageIndex(ratio: number, totalPages: number): number {
  if (totalPages <= 1) return 0;
  return Math.round(clampRatio(ratio) * (totalPages - 1));
}

export function isNearBookmarkPosition(
  targetChapterIndex: number,
  targetRatio: number,
  bookmarkChapterIndex: number,
  bookmarkRatio: number,
  threshold = 0.03,
): boolean {
  return (
    targetChapterIndex === bookmarkChapterIndex &&
    Math.abs(clampRatio(targetRatio) - clampRatio(bookmarkRatio)) <= threshold
  );
}

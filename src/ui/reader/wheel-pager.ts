export type WheelAxis = 'x' | 'y';

export interface WheelPagerOptions {
  onNext: () => void;
  onPrev: () => void;
  isDisabled?: () => boolean;
  shouldAllowNativeScroll?: (event: WheelEvent, axis: WheelAxis, delta: number) => boolean;
  thresholdPx?: number;
  cooldownMs?: number;
  resetGapMs?: number;
  now?: () => number;
}

const DEFAULT_THRESHOLD_PX = 36;
const DEFAULT_COOLDOWN_MS = 260;
const DEFAULT_RESET_GAP_MS = 180;
const LINE_MODE_MULTIPLIER = 32;
const PAGE_MODE_MULTIPLIER = 300;
const SCROLL_EDGE_EPSILON = 2;

function normalizeWheelDelta(delta: number, deltaMode: number): number {
  if (deltaMode === 1) return delta * LINE_MODE_MULTIPLIER;
  if (deltaMode === 2) return delta * PAGE_MODE_MULTIPLIER;
  return delta;
}

function defaultIsDisabled(): boolean {
  if (typeof document === 'undefined') return false;
  return Boolean(document.querySelector('.reader-drawer.is-open, .modal-backdrop'));
}

/** 判断指定容器在当前滚动方向上是否仍有可原生滚动的空间 */
export function canElementConsumeWheel(
  el: HTMLElement | null | undefined,
  axis: WheelAxis,
  delta: number,
): boolean {
  if (!el || delta === 0) return false;
  if (axis === 'y') {
    if (el.scrollHeight <= el.clientHeight + SCROLL_EDGE_EPSILON) return false;
    if (delta > 0) {
      return el.scrollTop + el.clientHeight < el.scrollHeight - SCROLL_EDGE_EPSILON;
    }
    return el.scrollTop > SCROLL_EDGE_EPSILON;
  }

  if (el.scrollWidth <= el.clientWidth + SCROLL_EDGE_EPSILON) return false;
  if (delta > 0) {
    return el.scrollLeft + el.clientWidth < el.scrollWidth - SCROLL_EDGE_EPSILON;
  }
  return el.scrollLeft > SCROLL_EDGE_EPSILON;
}

/** 兼顾机械鼠标滚轮与触控板惯性防连翻的滚轮翻页控制器 */
export class WheelPager {
  private readonly onNext: () => void;
  private readonly onPrev: () => void;
  private readonly isDisabled: () => boolean;
  private readonly shouldAllowNativeScroll?: (
    event: WheelEvent,
    axis: WheelAxis,
    delta: number,
  ) => boolean;
  private readonly thresholdPx: number;
  private readonly cooldownMs: number;
  private readonly resetGapMs: number;
  private readonly now: () => number;

  private accumulated = 0;
  private lastEventAt = 0;
  private lastTriggerAt = -Infinity;

  constructor(options: WheelPagerOptions) {
    this.onNext = options.onNext;
    this.onPrev = options.onPrev;
    this.isDisabled = options.isDisabled ?? defaultIsDisabled;
    this.shouldAllowNativeScroll = options.shouldAllowNativeScroll;
    this.thresholdPx = options.thresholdPx ?? DEFAULT_THRESHOLD_PX;
    this.cooldownMs = options.cooldownMs ?? DEFAULT_COOLDOWN_MS;
    this.resetGapMs = options.resetGapMs ?? DEFAULT_RESET_GAP_MS;
    this.now = options.now ?? (() => Date.now());
  }

  reset(): void {
    this.accumulated = 0;
    this.lastEventAt = 0;
  }

  handleWheel = (event: WheelEvent): boolean => {
    // 保留 Ctrl/Meta + 滚轮（浏览器页面缩放或触控板双指捏合）
    if (event.ctrlKey || event.metaKey) return false;
    if (this.isDisabled()) return false;

    const dx = normalizeWheelDelta(event.deltaX, event.deltaMode);
    const dy = normalizeWheelDelta(event.deltaY, event.deltaMode);
    const axis: WheelAxis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
    const delta = axis === 'x' ? dx : dy;

    if (!Number.isFinite(delta) || Math.abs(delta) < 0.5) return false;

    if (this.shouldAllowNativeScroll?.(event, axis, delta)) {
      this.accumulated = 0;
      return false;
    }

    event.preventDefault();

    const currentTime = this.now();
    if (currentTime - this.lastTriggerAt < this.cooldownMs) {
      // 冷却期内吸收触控板惯性尾巴，避免单次滑动连翻多页
      this.accumulated = 0;
      this.lastEventAt = currentTime;
      return false;
    }

    if (
      currentTime - this.lastEventAt > this.resetGapMs ||
      (this.accumulated !== 0 && Math.sign(this.accumulated) !== Math.sign(delta))
    ) {
      this.accumulated = 0;
    }

    this.lastEventAt = currentTime;
    this.accumulated += delta;

    if (Math.abs(this.accumulated) >= this.thresholdPx) {
      const forward = this.accumulated > 0;
      this.accumulated = 0;
      this.lastTriggerAt = currentTime;
      if (forward) {
        this.onNext();
      } else {
        this.onPrev();
      }
      return true;
    }

    return false;
  };
}

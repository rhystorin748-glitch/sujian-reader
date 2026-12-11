import { describe, expect, it, vi } from 'vitest';
import { canElementConsumeWheel, WheelPager } from '../../src/ui/reader/wheel-pager.js';

function makeWheelEvent(
  overrides: Partial<{
    deltaX: number;
    deltaY: number;
    deltaMode: number;
    ctrlKey: boolean;
    metaKey: boolean;
  }> = {},
): WheelEvent {
  return new WheelEvent('wheel', {
    deltaX: overrides.deltaX ?? 0,
    deltaY: overrides.deltaY ?? 0,
    deltaMode: overrides.deltaMode ?? 0,
    ctrlKey: overrides.ctrlKey ?? false,
    metaKey: overrides.metaKey ?? false,
    cancelable: true,
    bubbles: true,
  });
}

describe('WheelPager', () => {
  it('turns pages on vertical and horizontal mouse wheel ticks and respects cooldown against trackpad inertia', () => {
    let clock = 1000;
    const onNext = vi.fn();
    const onPrev = vi.fn();

    const pager = new WheelPager({
      onNext,
      onPrev,
      isDisabled: () => false,
      thresholdPx: 36,
      cooldownMs: 260,
      now: () => clock,
    });

    // 向下滚一格（100px）触发下一页
    const down1 = makeWheelEvent({ deltaY: 100 });
    expect(pager.handleWheel(down1)).toBe(true);
    expect(down1.defaultPrevented).toBe(true);
    expect(onNext).toHaveBeenCalledTimes(1);

    // 冷却期内（+100ms）连续惯性事件被吸收，不连翻
    clock += 100;
    const inertia = makeWheelEvent({ deltaY: 80 });
    expect(pager.handleWheel(inertia)).toBe(false);
    expect(inertia.defaultPrevented).toBe(true);
    expect(onNext).toHaveBeenCalledTimes(1);

    // 超过冷却期（再 +200ms，总间隔 300ms）向上滚一格触发上一页
    clock += 200;
    const up1 = makeWheelEvent({ deltaY: -100 });
    expect(pager.handleWheel(up1)).toBe(true);
    expect(onPrev).toHaveBeenCalledTimes(1);

    // 触控板小增量多次累积达阈值才触发（横向滑页同样支持）
    clock += 400;
    expect(pager.handleWheel(makeWheelEvent({ deltaX: 20 }))).toBe(false);
    clock += 20;
    expect(pager.handleWheel(makeWheelEvent({ deltaX: 20 }))).toBe(true);
    expect(onNext).toHaveBeenCalledTimes(2);
  });

  it('ignores browser zoom gestures (Ctrl/Meta + wheel), disabled state, and line-mode scales correctly', () => {
    let clock = 1000;
    const onNext = vi.fn();
    const onPrev = vi.fn();
    let disabled = false;

    const pager = new WheelPager({
      onNext,
      onPrev,
      isDisabled: () => disabled,
      now: () => clock,
    });

    const zoomEvt = makeWheelEvent({ deltaY: 120, ctrlKey: true });
    expect(pager.handleWheel(zoomEvt)).toBe(false);
    expect(zoomEvt.defaultPrevented).toBe(false);
    expect(onNext).not.toHaveBeenCalled();

    disabled = true;
    const blockedEvt = makeWheelEvent({ deltaY: 120 });
    expect(pager.handleWheel(blockedEvt)).toBe(false);
    expect(blockedEvt.defaultPrevented).toBe(false);

    // deltaMode === 1（行单位）：2 行 = 64px > 36px 应触发翻页
    disabled = false;
    clock += 400;
    expect(pager.handleWheel(makeWheelEvent({ deltaY: -2, deltaMode: 1 }))).toBe(true);
    expect(onPrev).toHaveBeenCalledTimes(1);
  });

  it('allows native scrolling inside overflowing card elements until reaching scroll boundaries', () => {
    const scrollable = document.createElement('div');
    Object.defineProperty(scrollable, 'clientHeight', { value: 300, configurable: true });
    Object.defineProperty(scrollable, 'scrollHeight', { value: 600, configurable: true });
    Object.defineProperty(scrollable, 'scrollTop', { value: 0, writable: true, configurable: true });

    // 在顶部向下滚：还能原生滚动，不翻卡
    expect(canElementConsumeWheel(scrollable, 'y', 50)).toBe(true);
    // 在顶部向上滚：已在顶边缘，可翻上一卡
    expect(canElementConsumeWheel(scrollable, 'y', -50)).toBe(false);

    // 滚动到中间：上下都能原生滚动
    scrollable.scrollTop = 120;
    expect(canElementConsumeWheel(scrollable, 'y', 50)).toBe(true);
    expect(canElementConsumeWheel(scrollable, 'y', -50)).toBe(true);

    // 滚动到底部：向下滚应放行触发翻下一卡
    scrollable.scrollTop = 300;
    expect(canElementConsumeWheel(scrollable, 'y', 50)).toBe(false);
    expect(canElementConsumeWheel(scrollable, 'y', -50)).toBe(true);

    const onNext = vi.fn();
    const pager = new WheelPager({
      onNext,
      onPrev: vi.fn(),
      isDisabled: () => false,
      shouldAllowNativeScroll: (_e, axis, delta) =>
        canElementConsumeWheel(scrollable, axis, delta),
    });

    scrollable.scrollTop = 100;
    const midEvt = makeWheelEvent({ deltaY: 120 });
    expect(pager.handleWheel(midEvt)).toBe(false);
    expect(midEvt.defaultPrevented).toBe(false);
    expect(onNext).not.toHaveBeenCalled();

    scrollable.scrollTop = 300;
    const edgeEvt = makeWheelEvent({ deltaY: 120 });
    expect(pager.handleWheel(edgeEvt)).toBe(true);
    expect(edgeEvt.defaultPrevented).toBe(true);
    expect(onNext).toHaveBeenCalledTimes(1);
  });
});

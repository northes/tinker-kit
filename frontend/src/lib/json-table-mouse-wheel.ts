const DOM_DELTA_PIXEL = 0;
const DOM_DELTA_LINE = 1;
const DOM_DELTA_PAGE = 2;

type LegacyWheelEvent = WheelEvent & { wheelDeltaY?: number };

/** 触控板是连续像素滚动。罗技这类鼠标的一格会让 WebKit 做平滑动画，动画中表格占位高度一变就会弹回。 */
export function isTrackpadWheel(event: WheelEvent): boolean {
  if (event.ctrlKey) return true;
  const wheelDeltaY = (event as LegacyWheelEvent).wheelDeltaY;
  if (
    typeof wheelDeltaY === 'number' &&
    event.deltaY !== 0 &&
    Math.abs(wheelDeltaY + event.deltaY * 3) < 1
  ) {
    return true;
  }
  if (typeof wheelDeltaY === 'number' && wheelDeltaY !== 0 && Math.abs(wheelDeltaY) % 120 === 0) {
    return false;
  }
  if (event.deltaMode !== DOM_DELTA_PIXEL) return false;
  return !Number.isInteger(event.deltaY);
}

function wheelDeltaToPixels(delta: number, deltaMode: number, pageSize: number): number {
  if (deltaMode === DOM_DELTA_LINE) return delta * 16;
  if (deltaMode === DOM_DELTA_PAGE) return delta * pageSize;
  return delta;
}

/** 鼠标滚轮改为立刻改 scrollTop，不交给 WebKit 的平滑动画。触控板返回 false，保持原生滚动。 */
export function applyDiscreteMouseWheel(viewport: HTMLElement, event: WheelEvent): boolean {
  if (event.defaultPrevented || isTrackpadWheel(event)) return false;
  if (event.deltaX === 0 && event.deltaY === 0) return false;
  const dy = wheelDeltaToPixels(event.deltaY, event.deltaMode, viewport.clientHeight);
  const dx = wheelDeltaToPixels(event.deltaX, event.deltaMode, viewport.clientWidth);
  event.preventDefault();
  if (event.shiftKey && event.deltaX === 0) viewport.scrollLeft += dy;
  else {
    viewport.scrollTop += dy;
    viewport.scrollLeft += dx;
  }
  return true;
}

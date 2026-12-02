import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, test } from 'node:test';
import { JSDOM } from 'jsdom';
import ts from 'typescript';
import {
  applyDiscreteMouseWheel,
  isTrackpadWheel,
} from '../../lib/json-table-mouse-wheel.ts';

const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost' });
for (const name of [
  'window',
  'document',
  'navigator',
  'Node',
  'Element',
  'HTMLElement',
  'HTMLInputElement',
  'DocumentFragment',
  'Event',
  'KeyboardEvent',
  'MouseEvent',
  'PointerEvent',
  'DOMRect',
  'getComputedStyle',
]) {
  Object.defineProperty(globalThis, name, {
    configurable: true,
    value: name === 'window' ? dom.window : dom.window[name],
  });
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
// 表格 DOM 测试只需要列宽估算的无 canvas 路径。
dom.window.HTMLCanvasElement.prototype.getContext = () => null;
// jsdom 未实现 PointerEvent，Base UI 的 Checkbox 会用 window.PointerEvent 派发带修饰键的 click。
if (typeof dom.window.PointerEvent !== 'function') {
  dom.window.PointerEvent = class PointerEvent extends dom.window.MouseEvent {};
}
Object.defineProperty(globalThis, 'PointerEvent', {
  configurable: true,
  value: dom.window.PointerEvent,
});
const requestFrame = (callback) => setTimeout(callback, 0);
const cancelFrame = (id) => clearTimeout(id);
globalThis.requestAnimationFrame = requestFrame;
globalThis.cancelAnimationFrame = cancelFrame;
// ScrollArea 默认 defer，OverlayScrollbars 通过 window.requestAnimationFrame 调度，jsdom 默认不提供。
dom.window.requestAnimationFrame = requestFrame;
dom.window.cancelAnimationFrame = cancelFrame;
globalThis.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
dom.window.matchMedia = () => ({
  matches: false,
  addEventListener() {},
  removeEventListener() {},
});
// jsdom 不计算布局，为 TanStack Virtual 提供测试中的实际行高。
const rowHeight = 36;
const viewportHeight = 400;
Object.defineProperty(dom.window.HTMLElement.prototype, 'offsetHeight', {
  configurable: true,
  get() {
    if (this.matches('tr[data-index]')) return rowHeight;
    return this.hasAttribute('data-overlayscrollbars-viewport') ? viewportHeight : 0;
  },
});
// 3.19 起视口高度为 0 时不渲染任何行，而视口高度读的是 clientHeight。
Object.defineProperty(dom.window.HTMLElement.prototype, 'clientHeight', {
  configurable: true,
  get() {
    return this.hasAttribute('data-overlayscrollbars-viewport') ? viewportHeight : 0;
  },
});
dom.window.HTMLElement.prototype.getBoundingClientRect = () => ({
  width: 800,
  height: 400,
  top: 0,
  left: 0,
  bottom: 400,
  right: 800,
  x: 0,
  y: 0,
  toJSON() {},
});

const require = createRequire(import.meta.url);
const React = require('react');
const { act, createElement, forwardRef } = React;
const { createRoot } = require('react-dom/client');
const componentDir = dirname(fileURLToPath(import.meta.url));
const srcDir = resolve(componentDir, '../..');
const modules = new Map();

function loadModule(file) {
  if (modules.has(file)) return modules.get(file).exports;
  const module = { exports: {} };
  modules.set(file, module);
  const code = ts.transpileModule(readFileSync(file, 'utf8'), {
    fileName: file,
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.ReactJSX,
      esModuleInterop: true,
    },
  }).outputText;
  const localRequire = (id) => {
    if (id.endsWith('.css')) return {};
    if (id === '@phosphor-icons/react') {
      return new Proxy(
        {},
        {
          get: () => forwardRef((props, ref) => createElement('svg', { ...props, ref })),
        },
      );
    }
    if (!id.startsWith('.') && !id.startsWith('@/')) return require(id);
    const base = id.startsWith('@/') ? resolve(srcDir, id.slice(2)) : resolve(dirname(file), id);
    if (id.endsWith('.json')) return require(base);
    const target = [base, ...['.tsx', '.ts', '.js'].map((ext) => base + ext)].find(existsSync);
    assert.ok(target, `无法解析 ${id}`);
    return loadModule(target);
  };
  new Function('require', 'module', 'exports', code)(localRequire, module, module.exports);
  return module.exports;
}

const { JsonTablePreview } = loadModule(resolve(componentDir, '../JsonTablePreview.tsx'));
const { JsonObjectArrayTable } = loadModule(resolve(componentDir, 'JsonObjectArrayTable.tsx'));
const { JsonTablePreviewContext } = loadModule(resolve(componentDir, 'json-table-context.tsx'));
const { createJsonTableLayerStore } = loadModule(
  resolve(componentDir, 'json-table-layer-store.ts'),
);
const { createJsonTableExpansion } = loadModule(resolve(srcDir, 'lib/json-table-expansion.ts'));

const labels = {
  'jsonTool.tableFilterTitle': '筛选「{{column}}」',
  'jsonTool.tableFilterSearch': '搜索值',
  'jsonTool.tableSortToggle': '切换「{{column}}」的排序',
};

function textOf(node) {
  return (node.textContent ?? '').replace(/\s+/g, ' ').trim();
}

async function click(selector, parent = document) {
  const element = parent.querySelector(selector);
  assert.ok(element, `找不到控件 ${selector}`);
  await act(async () => element.click());
  return element;
}

async function mountTable(layerStore, rows) {
  const scrollHost = document.createElement('div');
  scrollHost.setAttribute('data-overlayscrollbars', 'host');
  const viewport = document.createElement('div');
  Object.defineProperty(viewport, 'offsetWidth', { value: 800 });
  Object.defineProperty(viewport, 'offsetHeight', { value: viewportHeight });
  Object.defineProperty(viewport, 'clientHeight', { value: viewportHeight });
  scrollHost.append(viewport);
  document.body.append(scrollHost);
  const host = document.createElement('div');
  viewport.append(host);
  const root = createRoot(host);
  const context = {
    expansion: createJsonTableExpansion(),
    layerStore,
    search: {},
    viewport,
    registerTableScroller: () => () => {},
    searchHitRanges: () => [],
    t: (key, options) => (labels[key] ?? key).replace('{{column}}', options?.column ?? ''),
  };
  await act(async () => {
    root.render(
      createElement(
        JsonTablePreviewContext.Provider,
        { value: context },
        createElement(JsonObjectArrayTable, {
          rows,
          tablePath: '',
          stickyHeader: false,
        }),
      ),
    );
  });
  return {
    host,
    scrollHost,
    async unmount() {
      await act(async () => {
        root.unmount();
      });
      scrollHost.remove();
    },
  };
}

function visibleRowIndexes() {
  return [...document.querySelectorAll('[data-row-index]')].map((row) => Number(row.dataset.rowIndex));
}

function checkboxFor(dialog, value) {
  const checkbox = dialog.querySelector(`[role="checkbox"][aria-label="${value}"]`);
  assert.ok(checkbox, `弹层中应包含选项 ${value}`);
  return checkbox;
}

after(() => {
  dom.window.close();
});

test('顶层大表使用预览滚动区更新可视行，越过底部时保留末屏', async () => {
  const rows = JSON.parse(readFileSync(new URL('../../../../tests/big-json.json', import.meta.url)));
  const rowMeasurements = new WeakMap();
  dom.window.ResizeObserver = class extends globalThis.ResizeObserver {
    constructor(callback) {
      super();
      this.callback = callback;
    }
    observe(target) {
      if (target.matches('tr[data-index]')) rowMeasurements.set(target, this.callback);
    }
  };
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => {
      root.render(createElement(JsonTablePreview, { value: rows, t: (key) => key, active: true }));
    });
    // 等待 ScrollArea 的延迟初始化和 onViewport 更新。
    await act(async () => new Promise((resolve) => requestFrame(resolve)));
    const viewport = host.querySelector('.json-table-scroll-host [data-overlayscrollbars-viewport]');
    assert.ok(viewport);
    assert.ok(viewport.querySelector(':scope > [data-table-path=""]'));
    assert.ok(visibleRowIndexes().includes(0));

    let scrollHeight = rows.length * rowHeight;
    Object.defineProperty(viewport, 'clientHeight', { value: viewportHeight });
    Object.defineProperty(viewport, 'scrollHeight', { get: () => scrollHeight });
    const scrollWrites = [];
    viewport.scrollTo = (options) => scrollWrites.push(options.top);
    const scrollTo = (top) => act(async () => {
      viewport.scrollTop = top;
      viewport.dispatchEvent(new Event('scroll'));
    });
    const middle = Math.floor(rows.length / 2);
    await scrollTo(middle * rowHeight);
    const visibleRows = visibleRowIndexes();
    assert.ok(visibleRows.includes(middle));
    assert.ok(visibleRows.includes(middle + 10));
    assert.ok(visibleRows.length < rows.length);
    assert.ok(!visibleRows.includes(0));

    const bottom = () => scrollHeight - viewportHeight;
    await scrollTo(bottom());
    const lastScreen = visibleRowIndexes();
    assert.ok(lastScreen.includes(rows.length - Math.floor(viewportHeight / rowHeight)));
    assert.equal(lastScreen.at(-1), rows.length - 1);
    const lastRow = viewport.querySelector('tbody tr:last-child[data-row-index]');
    assert.ok(lastRow);
    const aboveRow = [...viewport.querySelectorAll('tr[data-index]')].find((row) => {
      const index = Number(row.dataset.index);
      return (index + 1) * rowHeight <= viewport.scrollTop;
    });
    const measureAbove = rowMeasurements.get(aboveRow);
    assert.ok(aboveRow && measureAbove);
    // 布局完成前的 0 行高不能把已经滚出去的行当成变矮，否则滚动位置会退回更早的行。
    await act(async () => {
      measureAbove([{ target: aboveRow, borderBoxSize: [{ blockSize: 0 }] }]);
    });
    assert.deepEqual(scrollWrites, []);
    assert.deepEqual(visibleRowIndexes(), lastScreen);

    // WKWebView 的弹性滚动会在手势中短暂报告超过实际底部的 scrollTop。
    await scrollTo(bottom() + viewportHeight);
    assert.deepEqual(visibleRowIndexes(), lastScreen);

    const measureLastRow = rowMeasurements.get(lastRow);
    assert.ok(measureLastRow);
    const heightIncrease = 8;
    await act(async () => {
      scrollHeight += heightIncrease;
      measureLastRow([{ target: lastRow, borderBoxSize: [{ blockSize: rowHeight + heightIncrease }] }]);
    });
    // 行高变化不再回写滚动位置；越过底部的偏移也被限幅，不会触发库自己的 scrollTop 写入。
    assert.deepEqual(scrollWrites, []);
    await scrollTo(bottom());
    const firstVisible = Math.floor(bottom() / rowHeight);
    const settledRows = visibleRowIndexes();
    assert.ok(settledRows.includes(firstVisible));
    assert.equal(settledRows.at(-1), rows.length - 1);
    await scrollTo(bottom() + viewportHeight);
    assert.deepEqual(visibleRowIndexes(), settledRows);
    await scrollTo(bottom());
    assert.deepEqual(visibleRowIndexes(), settledRows);
    assert.deepEqual(scrollWrites, []);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    delete dom.window.ResizeObserver;
  }
});

test('滚动容器内的内容也关闭滚动锚定', () => {
  const css = readFileSync(new URL('../../styles/tools/json.css', import.meta.url), 'utf8');
  assert.match(css, /\.json-table-scroll-host \[data-overlayscrollbars-viewport\] \*/);
  assert.match(
    css,
    /\.json-table-scroll-host \[data-overlayscrollbars-viewport\],\s*\.json-table-scroll-host \[data-overlayscrollbars-viewport\] \* \{\s*overflow-anchor:\s*none;/
  );
});

test('嵌套表格按自己在滚动内容里的起点计算可视行', async () => {
  const nested = Array.from({ length: 30 }, (_, index) => ({ n: index }));
  const rows = Array.from({ length: 80 }, (_, index) =>
    index === 70 ? { id: index, items: nested } : { id: index },
  );
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => {
      root.render(createElement(JsonTablePreview, { value: rows, t: (key) => key, active: true }));
    });
    await act(async () => new Promise((resolve) => requestFrame(resolve)));
    const viewport = host.querySelector('.json-table-scroll-host [data-overlayscrollbars-viewport]');
    assert.ok(viewport);
    Object.defineProperty(viewport, 'clientHeight', { value: viewportHeight });
    Object.defineProperty(viewport, 'scrollHeight', { value: rows.length * rowHeight });
    viewport.scrollTo = () => {};
    await act(async () => {
      viewport.scrollTop = rows.length * rowHeight - viewportHeight;
      viewport.dispatchEvent(new Event('scroll'));
    });
    const parentRow = viewport.querySelector('[data-table-path=""] [data-row-index="70"]');
    const expand = parentRow?.querySelector('button[aria-label="jsonTool.tablePreviewExpand"]');
    assert.ok(expand);
    await act(async () => {
      expand.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    const nestedRows = [
      ...viewport.querySelectorAll('.json-table-child [data-row-index]'),
    ].map((row) => Number(row.dataset.rowIndex));
    assert.ok(nestedRows.includes(0));
    assert.ok(Math.min(...nestedRows) < 5);
    const spacer = viewport.querySelector('.json-table-child tr[aria-hidden] td');
    if (spacer instanceof HTMLElement) {
      assert.ok(Number.parseFloat(spacer.style.height) < nested.length * rowHeight);
    }
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

test('列宽拖动取消指针按下的默认行为', async () => {
  const view = await mountTable(createJsonTableLayerStore(), [{ name: 'a' }]);
  try {
    const handle = view.host.querySelector('thead [role="separator"]');
    assert.ok(handle);
    handle.setPointerCapture = () => {};
    handle.hasPointerCapture = () => false;
    const event = new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0 });
    await act(async () => handle.dispatchEvent(event));
    assert.equal(event.defaultPrevented, true);
    assert.equal(view.scrollHost.classList.contains('json-table-column-resizing'), true);
    await act(async () =>
      handle.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0 })),
    );
    assert.equal(view.scrollHost.classList.contains('json-table-column-resizing'), false);
  } finally {
    await view.unmount();
  }
});

test('表头筛选立即应用多选，取消全部勾选后恢复行', async () => {
  const layerStore = createJsonTableLayerStore();
  const groupFilter = { kind: 'values', values: ['in'] };
  layerStore.updateLayer('', { columnFilters: { group: groupFilter } });
  const view = await mountTable(layerStore, [
    { name: 'keep', group: 'in' },
    { name: 'also', group: 'in' },
    { name: 'third', group: 'in' },
    { name: 'keep', group: 'out' },
    ...Array.from({ length: 13 }, (_, index) => ({ name: `other-${index}`, group: 'out' })),
  ]);
  try {
    const trigger = await click('thead button[aria-label="筛选「name」"]');
    assert.equal(trigger.getAttribute('aria-expanded'), 'true');
    const dialog = document.querySelector('[role="dialog"]');
    assert.ok(dialog);
    const search = dialog.querySelector('input[aria-label="搜索值"]');
    assert.ok(search);
    assert.equal(dialog.querySelectorAll('[role="checkbox"]').length, 16);
    assert.equal(textOf(checkboxFor(dialog, 'keep').closest('label').lastElementChild), '1');
    assert.equal(textOf(checkboxFor(dialog, 'other-12').closest('label').lastElementChild), '0');

    const setSearchValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    await act(async () => {
      setSearchValue.call(search, 'OTHER-12');
      search.dispatchEvent(new Event('input', { bubbles: true }));
    });
    assert.equal(dialog.querySelectorAll('[role="checkbox"]').length, 1);
    checkboxFor(dialog, 'other-12');
    assert.deepEqual(layerStore.getLayer('').columnFilters, { group: groupFilter });
    await act(async () => {
      setSearchValue.call(search, '');
      search.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await click('[role="checkbox"][aria-label="keep"]', dialog);
    assert.equal(checkboxFor(dialog, 'keep').getAttribute('aria-checked'), 'true');
    assert.equal(trigger.getAttribute('aria-expanded'), 'true');
    assert.deepEqual(visibleRowIndexes(), [0]);
    assert.equal(textOf(checkboxFor(dialog, 'also').closest('label').lastElementChild), '1');

    await click('[role="checkbox"][aria-label="also"]', dialog);
    assert.deepEqual(layerStore.getLayer('').columnFilters, {
      group: groupFilter,
      name: { kind: 'values', values: ['keep', 'also'] },
    });
    assert.deepEqual(visibleRowIndexes(), [0, 1]);

    await click('[role="checkbox"][aria-label="keep"]', dialog);
    await click('[role="checkbox"][aria-label="also"]', dialog);
    assert.equal(trigger.getAttribute('aria-expanded'), 'true');
    assert.deepEqual(layerStore.getLayer('').columnFilters, { group: groupFilter });
    assert.deepEqual(visibleRowIndexes(), [0, 1, 2]);
  } finally {
    await view.unmount();
  }
});

test('排序按钮依次切换升序、降序和无排序，并且只排一列', async () => {
  const layerStore = createJsonTableLayerStore();
  const view = await mountTable(layerStore, [
    { name: 'b', rank: 1 },
    { name: 'a', rank: 0 },
  ]);
  try {
    await click('thead button[aria-label="切换「rank」的排序"]');
    const nameSort = 'thead button[aria-label="切换「name」的排序"]';
    const trigger = await click(nameSort);
    const header = trigger.closest('th');
    assert.equal(header.getAttribute('aria-sort'), 'ascending');
    assert.deepEqual(layerStore.getLayer('').sorting, [{ id: 'name', desc: false }]);
    assert.deepEqual(visibleRowIndexes(), [1, 0]);

    await click(nameSort);
    assert.equal(header.getAttribute('aria-sort'), 'descending');
    assert.deepEqual(layerStore.getLayer('').sorting, [{ id: 'name', desc: true }]);
    assert.deepEqual(visibleRowIndexes(), [0, 1]);

    await click(nameSort);
    assert.equal(header.hasAttribute('aria-sort'), false);
    assert.deepEqual(layerStore.getLayer('').sorting, []);
    assert.deepEqual(visibleRowIndexes(), [0, 1]);
  } finally {
    await view.unmount();
  }
});

test('离散鼠标滚轮立刻滚动，触控板不拦截', () => {
  const viewport = document.createElement('div');
  viewport.setAttribute('data-overlayscrollbars-viewport', '');
  let scrollTop = 0;
  let scrollLeft = 0;
  Object.defineProperty(viewport, 'scrollTop', {
    configurable: true,
    get: () => scrollTop,
    set: (value) => {
      scrollTop = value;
    },
  });
  Object.defineProperty(viewport, 'scrollLeft', {
    configurable: true,
    get: () => scrollLeft,
    set: (value) => {
      scrollLeft = value;
    },
  });
  const mouse = new dom.window.WheelEvent('wheel', {
    deltaY: 120,
    deltaMode: 0,
    cancelable: true,
  });
  Object.defineProperty(mouse, 'wheelDeltaY', { value: -120 });
  assert.equal(isTrackpadWheel(mouse), false);
  assert.equal(applyDiscreteMouseWheel(viewport, mouse), true);
  assert.equal(mouse.defaultPrevented, true);
  assert.equal(scrollTop, 120);

  const line = new dom.window.WheelEvent('wheel', {
    deltaY: 3,
    deltaMode: 1,
    cancelable: true,
  });
  assert.equal(applyDiscreteMouseWheel(viewport, line), true);
  assert.equal(scrollTop, 168);

  const trackpad = new dom.window.WheelEvent('wheel', {
    deltaY: 4.5,
    deltaMode: 0,
    cancelable: true,
  });
  Object.defineProperty(trackpad, 'wheelDeltaY', { value: -13.5 });
  assert.equal(isTrackpadWheel(trackpad), true);
  assert.equal(applyDiscreteMouseWheel(viewport, trackpad), false);
  assert.equal(trackpad.defaultPrevented, false);
  assert.equal(scrollTop, 168);
});

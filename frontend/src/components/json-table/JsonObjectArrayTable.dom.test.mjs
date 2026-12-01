import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, test } from 'node:test';
import { JSDOM } from 'jsdom';
import ts from 'typescript';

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
  const viewport = document.createElement('div');
  Object.defineProperty(viewport, 'offsetWidth', { value: 800 });
  Object.defineProperty(viewport, 'offsetHeight', { value: 400 });
  document.body.append(viewport);
  const host = document.createElement('div');
  document.body.append(host);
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
          nested: true,
        }),
      ),
    );
  });
  return {
    async unmount() {
      await act(async () => {
        root.unmount();
      });
      host.remove();
      viewport.remove();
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

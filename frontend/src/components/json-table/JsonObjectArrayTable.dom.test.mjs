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
globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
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
  'jsonTool.tableFilter': '筛选',
  'jsonTool.tableFilterClear': '清除筛选',
  'jsonTool.tableSortAsc': '升序',
  'jsonTool.tableSortDesc': '降序',
  'jsonTool.tableSortClear': '清除排序',
  'jsonTool.tableHideColumn': '隐藏列',
};

function textOf(node) {
  return (node.textContent ?? '').replace(/\s+/g, ' ').trim();
}

function itemByLabel(label) {
  return [...document.querySelectorAll('[role="menuitem"]')].find((node) => textOf(node) === label);
}

async function openColumnMenu(header) {
  const trigger = header.querySelector('[role="button"]');
  assert.ok(trigger, '列头应可打开菜单');
  trigger.focus();
  await act(async () => {
    trigger.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
    );
  });
}

async function openFilterSubmenu() {
  const trigger = itemByLabel(labels['jsonTool.tableFilter']);
  assert.ok(trigger, '筛选子菜单应在列菜单里');
  await act(async () => {
    trigger.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    trigger.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
    trigger.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 200));
  });
  if (!itemByLabel(labels['jsonTool.tableFilterClear'])) {
    await act(async () => {
      trigger.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
      trigger.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true }));
      trigger.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    });
  }
}

async function mountFilteredTable(layerStore) {
  layerStore.updateLayer('', {
    columnFilters: { name: { kind: 'values', values: ['keep'] } },
  });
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
    t: (key) => labels[key] ?? key,
  };
  await act(async () => {
    root.render(
      createElement(
        JsonTablePreviewContext.Provider,
        { value: context },
        createElement(JsonObjectArrayTable, {
          rows: [{ name: 'keep' }, { name: 'drop' }],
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

function visibleNames() {
  return [...document.querySelectorAll('[data-row-index]')].map((row) => textOf(row));
}

after(() => {
  dom.window.close();
});

test('列筛选后点清除筛选会去掉筛选并恢复被藏起的行', async () => {
  const layerStore = createJsonTableLayerStore();
  const view = await mountFilteredTable(layerStore);
  try {
    assert.deepEqual(layerStore.getLayer('').columnFilters, {
      name: { kind: 'values', values: ['keep'] },
    });
    assert.deepEqual(visibleNames(), ['0keep']);

    const header = [...document.querySelectorAll('th')].find((cell) => textOf(cell) === 'name');
    assert.ok(header);
    await openColumnMenu(header);
    await openFilterSubmenu();
    const clear = itemByLabel(labels['jsonTool.tableFilterClear']);
    assert.ok(clear, '应能点到清除筛选');
    await act(async () => {
      clear.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
      clear.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true }));
      clear.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    });

    assert.deepEqual(layerStore.getLayer('').columnFilters, {});
    assert.deepEqual(visibleNames().sort(), ['0keep', '1drop']);
  } finally {
    await view.unmount();
  }
});

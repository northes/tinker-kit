import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { createElement } from 'react';
import { createJsonTableExpansion } from '../lib/json-table-expansion.ts';

// 直接执行组件的预览退出副作用，覆盖检测状态变化，不引入浏览器或另一套状态逻辑。
const sourceFiles = ['./JsonTool.tsx', './json-tool/JsonSchemaSplitPane.tsx'].map((rel) =>
  ts.createSourceFile(
    rel,
    readFileSync(new URL(rel, import.meta.url), 'utf8'),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  ),
);
const previewSetters = ['setInputTableMode', 'setInputSchemaPreviewMode', 'setResultTableMode'];
const effects = new Map();
const tablePreviews = [];
for (const file of sourceFiles) {
  function visit(node) {
    if (ts.isJsxSelfClosingElement(node) && node.tagName.getText(file) === 'JsonTablePreview') {
      let parent = node.parent;
      while (parent && !ts.isJsxExpression(parent)) parent = parent.parent;
      assert.ok(parent?.expression);
      tablePreviews.push(parent.expression.getText(file));
    }
    if (ts.isCallExpression(node) && node.expression.getText(file) === 'useEffect') {
      const callback = node.arguments[0];
      const setters = new Set();
      function findSetters(child) {
        if (ts.isCallExpression(child) && previewSetters.includes(child.expression.getText(file))) {
          setters.add(child.expression.getText(file));
        }
        ts.forEachChild(child, findSetters);
      }
      findSetters(callback);
      for (const setter of setters) effects.set(setter, callback.getText(file));
    }
    ts.forEachChild(node, visit);
  }
  visit(file);
}
assert.equal(effects.size, previewSetters.length);

function previewModes(status, overrides = {}) {
  const modes = { inputTable: true, inputSchema: true, resultTable: true };
  const context = {
    input: '{"type":"object"}',
    result: '[{"id":1}]',
    inputTableMode: true,
    inputSchemaPreviewMode: true,
    resultTableMode: true,
    inputInspection: { status },
    resultInspection: { status },
    inputPreview: { valid: status === 'ok' },
    inputIsSchema: status === 'ok',
    ...overrides,
    setInputTableMode: (value) => {
      modes.inputTable = value;
    },
    setInputSchemaPreviewMode: (value) => {
      modes.inputSchema = value;
    },
    setResultTableMode: (value) => {
      modes.resultTable = value;
    },
  };
  for (const callback of effects.values()) runInNewContext(`(${callback})()`, context);
  return modes;
}

const enabled = { inputTable: true, inputSchema: true, resultTable: true };
const disabled = { inputTable: false, inputSchema: false, resultTable: false };

test('切换工具的 idle 和恢复检测的 pending 不关闭预览', () => {
  for (const status of ['ok', 'idle', 'pending', 'ok']) {
    assert.deepEqual(previewModes(status), enabled, status);
  }
});

test('空内容和确定无效的检测结果仍关闭预览', () => {
  for (const status of ['empty', 'invalid']) {
    assert.deepEqual(previewModes(status), disabled, status);
  }
});

test('检测完成后，不再是 schema 的输入只关闭 schema 预览', () => {
  assert.deepEqual(previewModes('ok', { inputIsSchema: false }), {
    ...enabled,
    inputSchema: false,
  });
});

test('解析失败仍关闭输入表格，清空结果立即关闭结果表格', () => {
  assert.equal(previewModes('ok', { inputPreview: { valid: false } }).inputTable, false);
  assert.equal(previewModes('pending', { result: '' }).resultTable, false);
});

function tablePreviewElement(expression, active, status) {
  function JsonTablePreview() {}
  const context = {
    React: { createElement },
    JsonTablePreview,
    inputTableMode: true,
    resultTableMode: true,
    active,
    visible: true,
    schema: true,
    pipelineMode: false,
    pathError: '',
    inputPreview: { value: { nested: { id: 1 } }, valid: status === 'ok' },
    resultPreview: { value: { nested: { id: 1 } }, valid: status === 'ok' },
    inputInspection: { status },
    resultInspection: { status },
    resultInspectionOk: status === 'ok',
    inputTableMenuSlot: { current: null },
    t: (key) => key,
  };
  const code = ts.transpileModule(`globalThis.element = (${expression});`, {
    compilerOptions: { jsx: ts.JsxEmit.React, target: ts.ScriptTarget.ESNext },
    fileName: 'preview.tsx',
  }).outputText;
  runInNewContext(code, context);
  function find(element) {
    if (!element || typeof element !== 'object') return null;
    if (element.type === JsonTablePreview) return element;
    return [element.props?.children].flat().map(find).find(Boolean) ?? null;
  }
  return find(context.element);
}

test('切走和等待重新检测时，输入及结果表格的展开状态宿主不卸载', () => {
  assert.equal(tablePreviews.length, 2);
  for (const expression of tablePreviews) {
    for (const [active, status] of [
      [false, 'idle'],
      [true, 'pending'],
      [true, 'ok'],
    ]) {
      const element = tablePreviewElement(expression, active, status);
      assert.ok(element, `active=${active}, status=${status}`);
      assert.equal(element.props.active, active && status === 'ok');
    }
  }
});

test('预览组件在 active 为 false 时不渲染', () => {
  const tableSource = ts.createSourceFile(
    'JsonTablePreview.tsx',
    readFileSync(new URL('./JsonTablePreview.tsx', import.meta.url), 'utf8'),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const fn = tableSource.statements.find(
    (node) => ts.isFunctionDeclaration(node) && node.name?.text === 'JsonTablePreview',
  );
  assert.ok(fn);
  const code = ts.transpileModule(
    `${fn.getText(tableSource).replace(/^export /, '')}\nglobalThis.JsonTablePreview = JsonTablePreview;`,
    {
      compilerOptions: { jsx: ts.JsxEmit.React, target: ts.ScriptTarget.ESNext },
      fileName: 'preview.tsx',
    },
  ).outputText;
  const context = {
    React: { createElement },
    useState: (init) => [typeof init === 'function' ? init() : init, () => {}],
    useEffect: () => {},
    useLayoutEffect: () => {},
    createPortal: (node) => node,
    useCallback: (cb) => cb,
    useMemo: (factory) => factory(),
    useRef: (init) => ({ current: init }),
    useSyncExternalStore: () => null,
    createJsonTableExpansion,
    createJsonTableLayerStore: () => ({
      getLayer: () => ({
        sorting: [],
        columnFilters: {},
        columnVisibility: {},
        flattenedFields: new Set(),
        columnTimeFormats: {},
      }),
      subscribeTable: () => () => {},
      updateLayer: () => {},
      timeFormatForColumn: () => 'none',
      flattenedFieldsForTable: () => new Set(),
    }),
    searchJsonTablePreview: () => ({ hits: [], capped: false }),
    JsonTablePreviewContext: { Provider: 'provider' },
    JsonTableSearchBar: () => null,
    JsonObjectArrayTable: () => null,
    JsonKeyValueTable: () => null,
    ScrollArea: 'scroll',
    Button: 'button',
    DropdownMenu: 'menu',
    DropdownMenuTrigger: 'trigger',
    DropdownMenuContent: 'content',
    DropdownMenuCheckboxItem: 'item',
    Columns: () => null,
    planJsonTableColumns: () => [],
    useJsonTablePreviewContext: () => {
      throw new Error('unused');
    },
  };
  runInNewContext(code, context);
  const JsonTablePreview = context.JsonTablePreview;
  assert.equal(
    JsonTablePreview({ value: { a: 1 }, t: (k) => k, active: false }),
    null,
  );
});

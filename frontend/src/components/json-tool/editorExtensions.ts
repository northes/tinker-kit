import type { TFunction } from 'i18next';
import { json5 } from 'codemirror-json5';
import { codeFolding, syntaxTree } from '@codemirror/language';
import { RangeSetBuilder } from '@codemirror/state';
import {
  Decoration,
  EditorView,
  ViewPlugin,
  WidgetType,
  type DecorationSet,
  type ViewUpdate,
} from '@codemirror/view';
import type { JsonConvertFormat } from '../../lib/json-converter';

export const MAX_OPEN_BYTES = 10 * 1024 * 1024;

export const CONVERT_EXTENSIONS: Record<JsonConvertFormat, string> = {
  yaml: 'yaml',
  xml: 'xml',
  toml: 'toml',
  csv: 'csv',
};

export type JsonPageMode = 'plain' | 'schema' | 'pipeline' | 'convert';

export function modeHostHidden(visible: boolean) {
  return visible ? '' : ' is-hidden absolute inset-0 invisible pointer-events-none';
}

export const json5Language = json5();

class NewlineMarker extends WidgetType {
  toDOM() {
    const marker = document.createElement('span');
    marker.className = 'json-newline-marker';
    marker.textContent = '↵';
    marker.setAttribute('aria-hidden', 'true');
    marker.style.color = 'var(--muted-foreground)';
    marker.style.opacity = '0.65';
    marker.style.userSelect = 'none';
    marker.style.pointerEvents = 'none';
    marker.style.paddingInline = '2px';
    return marker;
  }
}

const newlineMarker = new NewlineMarker();

export const invisibleCharTheme = EditorView.theme({
  '.cm-highlightSpace': {
    backgroundImage:
      'radial-gradient(circle at 50% 55%, var(--muted-foreground) 1px, transparent 1.1px)',
    opacity: '0.65',
  },
  '.cm-highlightTab': {
    position: 'relative',
    backgroundImage: 'none',
    opacity: '0.65',
    '&::after': {
      content: '"→"',
      position: 'absolute',
      top: '0',
      right: '0',
      color: 'var(--muted-foreground)',
      fontFamily: 'monospace',
      fontSize: '1em',
      lineHeight: 'inherit',
      whiteSpace: 'pre',
    },
  },
});

export const showNewlinesExtension = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = this.build(view);
    }
    update(update: ViewUpdate) {
      if (update.docChanged || update.viewportChanged) this.decorations = this.build(update.view);
    }
    build(view: EditorView) {
      const builder = new RangeSetBuilder<Decoration>();
      for (const { from, to } of view.visibleRanges) {
        let line = view.state.doc.lineAt(from);
        while (line.to <= to && line.to < view.state.doc.length) {
          builder.add(line.to, line.to, Decoration.widget({ widget: newlineMarker, side: -1 }));
          if (line.number === view.state.doc.lines) break;
          line = view.state.doc.line(line.number + 1);
        }
      }
      return builder.finish();
    }
  },
  { decorations: (plugin) => plugin.decorations },
);

export function createJsonFoldExtension(t: TFunction) {
  return codeFolding({
    preparePlaceholder: (state: any, range: { from: number; to: number }) => {
      let node = syntaxTree(state).resolveInner(range.from, 1);
      while (node && node.name !== 'Object' && node.name !== 'Array' && node.parent)
        node = node.parent;
      if (!node) return '…';
      if (node.name === 'Object')
        return t('jsonTool.foldObject', { count: node.getChildren('Property').length });
      let n = 0;
      const c = node.cursor();
      if (c.firstChild())
        do {
          if (!['[', ']', ','].includes(c.name)) n++;
        } while (c.nextSibling());
      return t('jsonTool.foldArray', { count: n });
    },
    placeholderDOM: (_view: unknown, onclick: (e: Event) => void, prepared?: string) => {
      const el = document.createElement('span');
      el.textContent = prepared ?? '…';
      el.className = 'cm-foldPlaceholder';
      el.onclick = onclick;
      return el;
    },
  });
}

export function summarizeJsonText(v: string, t: TFunction) {
  return `${v.split(/\r?\n/).length} ${t('jsonTool.lines')} · ${[...v].length} ${t('jsonTool.characters')}`;
}

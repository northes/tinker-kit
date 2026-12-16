import {
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import { Trans, useTranslation } from 'react-i18next';
import CodeMirror from '@uiw/react-codemirror';
import type { Extension } from '@codemirror/state';
import { codeFolding } from '@codemirror/language';
import {
  EditorView,
  highlightSpecialChars,
  highlightWhitespace,
} from '@codemirror/view';
import { Table as TableIcon, TreeStructure } from '@phosphor-icons/react';
import { Button } from '../ui/button';
import { jsonFoldParseActive, jsonFoldParseWarmup } from '../codeMirrorTheme';
import {
  invisibleCharTheme,
  json5Language,
  showNewlinesExtension,
} from './editorExtensions';

export function JsonEditorPane({
  label,
  value,
  onChange,
  foldExt,
  onCreate,
  theme,
  readOnly = false,
  emptyHint = false,
  cmClassName,
  formatOnPaste,
  tableMode = false,
  tableDisabled = false,
  active = true,
  onToggleTable,
  tablePreview,
  tableMenuSlot,
  tableHint,
  schemaMode = false,
  showInvisibleChars = false,
  onToggleSchema,
  schemaPreview,
  onOpenFile,
}: {
  label: string;
  value: string;
  onChange?: (v: string) => void;
  foldExt: ReturnType<typeof codeFolding>;
  onCreate?: (v: EditorView) => void;
  theme: Extension;
  readOnly?: boolean;
  emptyHint?: boolean;
  cmClassName?: string;
  formatOnPaste?: (next: string) => Promise<string | null> | string | null;
  tableMode?: boolean;
  tableDisabled?: boolean;
  active?: boolean;
  onToggleTable?: () => void;
  tablePreview?: ReactNode;
  // 列菜单挂到标题行按钮组里、表格切换按钮之前。
  tableMenuSlot?: RefObject<HTMLElement | null>;
  tableHint?: string;
  schemaMode?: boolean;
  showInvisibleChars?: boolean;
  onToggleSchema?: () => void;
  schemaPreview?: ReactNode;
  onOpenFile?: () => void;
}) {
  const { t } = useTranslation();
  const paneRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const [hintPos, setHintPos] = useState<{ left: number; top: number } | null>(null);
  const showHint = emptyHint && !readOnly && value.length === 0;
  const formatOnPasteRef = useRef(formatOnPaste);
  formatOnPasteRef.current = formatOnPaste;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  // 浮层需要避开行号槽，直接取位置 0 的实际坐标作为提示起点。
  const measureHint = useCallback(() => {
    const pane = paneRef.current;
    const view = viewRef.current;
    if (!pane || !view) return;
    const coords = view.coordsAtPos(0);
    if (!coords) return;
    const box = pane.getBoundingClientRect();
    setHintPos({ left: coords.left - box.left, top: coords.top - box.top });
  }, []);

  useLayoutEffect(() => {
    if (!showHint) {
      setHintPos(null);
      return;
    }
    const frame = requestAnimationFrame(measureHint);
    const pane = paneRef.current;
    const ro = new ResizeObserver(measureHint);
    if (pane) ro.observe(pane);
    return () => {
      cancelAnimationFrame(frame);
      ro.disconnect();
    };
  }, [showHint, value, measureHint]);

  const pasteExt = useMemo(
    () =>
      EditorView.domEventHandlers({
        paste(event, view) {
          const format = formatOnPasteRef.current;
          if (!format) return false;
          const pasted = event.clipboardData?.getData('text/plain');
          if (pasted == null) return false;
          event.preventDefault();
          const sel = view.state.selection.main;
          const next =
            view.state.doc.sliceString(0, sel.from) + pasted + view.state.doc.sliceString(sel.to);
          onChangeRef.current?.(next);
          void Promise.resolve(format(next)).then((formatted) => {
            if (formatted !== null && formatted !== next && view.state.doc.toString() === next)
              onChangeRef.current?.(formatted);
          });
          return true;
        },
      }),
    [],
  );
  const extensions = useMemo(
    () => [
      json5Language,
      foldExt,
      jsonFoldParseWarmup,
      jsonFoldParseActive.of(active),
      pasteExt,
      ...(showInvisibleChars
        ? [
            showNewlinesExtension,
            invisibleCharTheme,
            highlightWhitespace(),
            highlightSpecialChars(),
          ]
        : []),
    ],
    [active, foldExt, pasteExt, showInvisibleChars],
  );
  return (
    <div className="json-pane flex min-h-0 min-w-0 flex-1 flex-col gap-2">
      <div className="flex flex-none items-center justify-between gap-2">
        <span className="json-pane-label font-mono text-[10px] font-medium leading-none tracking-[.04em] text-muted-foreground uppercase">
          {label}
        </span>
        {(onToggleTable || onToggleSchema) && (
          <div className="flex gap-1">
            {onToggleSchema && (
              <Button
                type="button"
                variant={schemaMode ? 'secondary' : 'ghost'}
                size="icon-sm"
                aria-label={t('jsonTool.schemaPreview')}
                title={t(schemaMode ? 'jsonTool.schemaPreviewOn' : 'jsonTool.schemaPreview')}
                onClick={onToggleSchema}
              >
                <TreeStructure weight="regular" />
              </Button>
            )}
            {tableMenuSlot ? <span ref={tableMenuSlot} className="contents" /> : null}
            {onToggleTable && (
              <Button
                type="button"
                variant={tableMode ? 'secondary' : 'ghost'}
                size="icon-sm"
                disabled={tableDisabled}
                aria-label={t('jsonTool.tablePreview')}
                title={
                  tableDisabled
                    ? tableHint
                    : t(tableMode ? 'jsonTool.tablePreviewOn' : 'jsonTool.tablePreview')
                }
                onClick={onToggleTable}
              >
                <TableIcon weight="regular" />
              </Button>
            )}
          </div>
        )}
      </div>
      <div ref={paneRef} className="json-pane-editor relative flex min-h-0 min-w-0 flex-1">
        <CodeMirror
          className={`json-cm${cmClassName ? ' ' + cmClassName : ''}`}
          height="100%"
          value={value}
          onChange={onChange}
          onCreateEditor={(v) => {
            v.contentDOM.setAttribute('aria-label', label);
            viewRef.current = v;
            requestAnimationFrame(measureHint);
            onCreate?.(v);
          }}
          theme={theme}
          editable={!readOnly}
          extensions={extensions}
        />
        {showHint && hintPos ? (
          <div
            className="pointer-events-none absolute z-[1] font-[monospace] text-[length:var(--code-editor-font-size)] leading-[1.4] text-muted-foreground"
            style={{ left: hintPos.left, top: hintPos.top }}
          >
            <Trans
              i18nKey="jsonTool.placeholder"
              components={{
                open: (
                  <button
                    type="button"
                    className="pointer-events-auto cursor-pointer border-0 bg-transparent p-0 font-[inherit] text-primary underline underline-offset-2 outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                    onClick={(event) => {
                      event.preventDefault();
                      onOpenFile?.();
                    }}
                  />
                ),
              }}
            />
          </div>
        ) : null}
        {tablePreview && (
          <div
            className={`json-table-layer${tableMode && active ? ' is-visible' : ''}`}
            aria-hidden={!tableMode || !active}
            {...(!tableMode || !active ? { inert: true } : {})}
          >
            {tablePreview}
          </div>
        )}
        {schemaPreview && (
          <div
            className={`json-schema-layer${schemaMode && active ? ' is-visible' : ''}`}
            aria-hidden={!schemaMode || !active}
            {...(!schemaMode || !active ? { inert: true } : {})}
          >
            {schemaPreview}
          </div>
        )}
      </div>
    </div>
  );
}

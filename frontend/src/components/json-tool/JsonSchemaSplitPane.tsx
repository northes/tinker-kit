import { useTranslation } from 'react-i18next';
import CodeMirror from '@uiw/react-codemirror';
import type { Extension } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import { Table as TableIcon } from '@phosphor-icons/react';
import { Button } from '../ui/button';
import { Spinner } from '../ui/spinner';
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '../ui/resizable';
import { JsonErrorPanel } from '../JsonErrorPanel';
import { JsonTablePreview } from '../JsonTablePreview';
import { modeHostHidden } from './editorExtensions';

export function JsonSchemaSplitPane({
  visible,
  active,
  path,
  onPathChange,
  pathExt,
  result,
  schemaResultExt,
  cmTheme,
  pending,
  pathError,
  resultTableMode,
  onToggleResultTable,
  resultPreview,
  resultInspectionOk,
  onCreatePathEditor,
  onCreateResultEditor,
}: {
  visible: boolean;
  active: boolean;
  path: string;
  onPathChange: (value: string) => void;
  pathExt: Extension[];
  result: string;
  schemaResultExt: Extension[];
  cmTheme: Extension;
  pending: boolean;
  pathError: string;
  resultTableMode: boolean;
  onToggleResultTable: () => void;
  resultPreview: { valid: boolean; value: unknown };
  resultInspectionOk: boolean;
  onCreatePathEditor: (view: EditorView) => void;
  onCreateResultEditor: (view: EditorView) => void;
}) {
  const { t } = useTranslation();

  return (
    <ResizablePanelGroup
      id="json-schema-split"
      orientation="vertical"
      className={`json-schema-right min-h-0 min-w-0${visible ? '' : modeHostHidden(false)}`}
      aria-hidden={!visible}
      {...(!visible ? { inert: true } : {})}
    >
      <ResizablePanel
        id="json-path"
        defaultSize="14.2857%"
        minSize={60}
        className="min-h-0 min-w-0"
      >
        <div className="json-path flex h-full min-w-0 flex-col gap-2 min-h-0">
          <span className="flex-none font-mono text-[10px] font-medium leading-none tracking-[.04em] text-muted-foreground uppercase">
            {t('jsonTool.schema')}
          </span>
          <div className="json-path-field flex min-h-0 min-w-0 flex-1">
            <CodeMirror
              className="json-cm json-path-cm"
              height="100%"
              value={path}
              onChange={onPathChange}
              theme={cmTheme}
              indentWithTab={false}
              onCreateEditor={(v) => {
                v.contentDOM.setAttribute('aria-label', t('jsonTool.schema'));
                onCreatePathEditor(v);
              }}
              basicSetup={{
                lineNumbers: false,
                foldGutter: false,
                autocompletion: false,
                closeBrackets: false,
              }}
              extensions={pathExt}
              placeholder={t('jsonTool.schemaPathPlaceholder')}
            />
          </div>
        </div>
      </ResizablePanel>
      <ResizableHandle
        variant="handle"
        className="my-1"
        aria-label={t('jsonTool.resizePanels')}
      />
      <ResizablePanel
        id="json-result"
        defaultSize="85.7143%"
        minSize={120}
        className="min-h-0 min-w-0"
      >
        <div className="json-pane flex h-full min-h-0 min-w-0 flex-col gap-2">
          <span className="json-pane-label flex-none font-mono text-[10px] font-medium leading-none tracking-[.04em] text-muted-foreground uppercase">
            {t('jsonTool.result')}
          </span>
          <div className="json-pane-editor relative flex min-h-0 min-w-0 flex-1">
            <CodeMirror
              className="json-cm"
              height="100%"
              value={result}
              editable={false}
              theme={cmTheme}
              onCreateEditor={(v) => {
                v.contentDOM.setAttribute('aria-label', t('jsonTool.result'));
                onCreateResultEditor(v);
              }}
              extensions={schemaResultExt}
            />
            {pending ? (
              <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center bg-card/70">
                <Spinner className="size-5" />
              </div>
            ) : null}
            {pathError ? (
              <div className="absolute inset-0 z-10 flex min-h-0">
                <JsonErrorPanel
                  title={t('jsonTool.pipeline.errorTitle')}
                  description={pathError}
                />
              </div>
            ) : null}
            {!pathError && resultTableMode && (
              <div className="json-table-layer is-visible">
                <JsonTablePreview
                  value={resultPreview.value}
                  t={t}
                  active={active && visible && resultInspectionOk}
                />
              </div>
            )}
            {!pathError && (
              <Button
                type="button"
                variant={resultTableMode ? 'secondary' : 'ghost'}
                size="icon-sm"
                className="json-table-toggle absolute top-2 right-2 z-20"
                disabled={!result.trim() || !resultPreview.valid}
                aria-label={t('jsonTool.tablePreview')}
                title={
                  !result.trim() || !resultPreview.valid
                    ? t('jsonTool.tablePreviewInvalid')
                    : t(resultTableMode ? 'jsonTool.tablePreviewOn' : 'jsonTool.tablePreview')
                }
                onClick={onToggleResultTable}
              >
                <TableIcon weight="regular" />
              </Button>
            )}
          </div>
        </div>
      </ResizablePanel>
    </ResizablePanelGroup>
  );
}

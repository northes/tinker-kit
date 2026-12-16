import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import CodeMirror from '@uiw/react-codemirror';
import { json5 } from 'codemirror-json5';
import type { Extension } from '@codemirror/state';
import { Table as TableIcon } from '@phosphor-icons/react';
import { Button } from '../ui/button';
import { Spinner } from '../ui/spinner';
import { toast } from '../ui/toast';
import { JsonErrorPanel } from '../JsonErrorPanel';
import { JsonTablePreview } from '../JsonTablePreview';
import { parseJsonLoose } from '../shared';
import type { PipelineEvaluation } from '../useBackendPipelineEvaluation';
import { ReadPipelineTablePage } from '../../../bindings/tinkerkit/jsonpipelineservice';
import type { PipelineTablePage } from '../../../bindings/tinkerkit/models';
import '../../styles/tools/editor.css';
import '../../styles/tools/json.css';

/**
 * 流水线输出预览面板，支持 JSON/文本只读展示、错误提示以及表格分页预览。
 */
export function PipelineOutputPane({
  evaluation,
  theme,
  foldExt,
  active,
}: {
  evaluation: PipelineEvaluation;
  theme: Extension;
  foldExt: Extension;
  active: boolean;
}) {
  const { t } = useTranslation();
  const [outputTableMode, setOutputTableMode] = useState(false);
  const [tablePage, setTablePage] = useState<PipelineTablePage | null>(null);
  const [tableRows, setTableRows] = useState<unknown[]>([]);
  const [tableLoading, setTableLoading] = useState(false);
  const output = evaluation.previewText;
  const error = evaluation.status === 'error' ? evaluation.error : null;
  const loading = evaluation.status === 'loading';
  const canTable =
    evaluation.status === 'ok' && evaluation.format === 'json' && !!evaluation.resultID;
  const smallOutput = evaluation.previewComplete && canTable;
  const smallPreview = useMemo(() => {
    if (!smallOutput) return { valid: false, value: null };
    try {
      return { valid: true, value: parseJsonLoose(output) };
    } catch {
      return { valid: false, value: null };
    }
  }, [output, smallOutput]);
  useEffect(() => {
    if (outputTableMode && !canTable) setOutputTableMode(false);
  }, [canTable, outputTableMode]);
  useEffect(() => {
    if (outputTableMode) {
      setTablePage(null);
      setTableRows([]);
    }
  }, [evaluation.resultID, outputTableMode]);
  const loadTablePage = async (offset: number) => {
    if (!evaluation.resultID) return;
    setTableLoading(true);
    try {
      const page = await ReadPipelineTablePage({
        resultID: evaluation.resultID,
        offset,
        limit: 200,
      });
      if (page.expired || page.invalid) return;
      const parsed = JSON.parse(page.rowsJSON || '[]') as unknown[];
      setTablePage(page);
      setTableRows((current) => (offset === 0 ? parsed : [...current, ...parsed]));
    } catch {
      // 结果过期或后端不可用时保持当前表格。
    } finally {
      setTableLoading(false);
    }
  };
  useEffect(() => {
    if (outputTableMode && evaluation.resultID && !smallOutput && tablePage === null)
      void loadTablePage(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [outputTableMode, evaluation.resultID, smallOutput, tablePage]);
  return (
    <section className="json-pipeline-output json-pane flex h-full min-h-0 min-w-0 flex-col gap-2">
      <span className="json-pane-label flex-none font-mono text-[10px] font-medium leading-none tracking-[.04em] text-muted-foreground uppercase">
        {t('jsonTool.pipeline.output')}
      </span>
      <div className="json-pipeline-output-field json-pane-editor relative flex min-h-0 min-w-0 flex-1">
        <Button
          type="button"
          variant={outputTableMode ? 'secondary' : 'ghost'}
          size="icon-sm"
          className="json-table-toggle absolute top-2 right-2 z-20"
          aria-label={t('jsonTool.tablePreview')}
          title={t(outputTableMode ? 'jsonTool.tablePreviewOn' : 'jsonTool.tablePreview')}
          onClick={() => {
            if (!canTable) {
              toast.add({ title: t('jsonTool.tablePreviewNotJson'), type: 'warning' });
              return;
            }
            setOutputTableMode((current) => !current);
          }}
        >
          <TableIcon weight="regular" />
        </Button>
        {error ? (
          <JsonErrorPanel
            title={t('jsonTool.pipeline.errorTitle')}
            description={t(`jsonTool.pipeline.errors.${error.code}`)}
            item={
              error.item !== undefined
                ? t('jsonTool.pipeline.errorItem', {
                    item: String(error.item + 1).padStart(2, '0'),
                  })
                : undefined
            }
            path={
              error.path
                ? { label: t('jsonTool.pipeline.errorPath'), value: error.path }
                : undefined
            }
          />
        ) : (
          <CodeMirror
            className="json-cm json-pipeline-cm"
            height="100%"
            value={output}
            editable={false}
            theme={theme}
            extensions={evaluation.previewComplete ? [json5(), foldExt] : [foldExt]}
            onCreateEditor={(view) =>
              view.contentDOM.setAttribute('aria-label', t('jsonTool.pipeline.output'))
            }
          />
        )}
        {!error && (
          <div
            className={`json-table-layer${outputTableMode ? ' is-visible' : ''}`}
            aria-hidden={!outputTableMode}
            {...(!outputTableMode ? { inert: true } : {})}
          >
            {smallOutput && smallPreview.valid ? (
              <JsonTablePreview
                value={smallPreview.value}
                t={t}
                active={active && outputTableMode}
              />
            ) : (
              <div className="json-table-scroll">
                <table className="json-table-data">
                  <thead>
                    <tr>
                      {(tablePage?.columns ?? []).map((column) => (
                        <th key={column} className="json-table-key">
                          {column}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {tableRows.map((row, rowIndex) => (
                      <tr key={rowIndex}>
                        {(tablePage?.columns ?? []).map((column) => {
                          const value = (row as Record<string, unknown>)?.[column];
                          return (
                            <td key={column}>
                              {typeof value === 'string'
                                ? value
                                : JSON.stringify(value, null, 0)}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
                {tablePage && !tablePage.complete ? (
                  <div className="flex justify-center p-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      disabled={tableLoading}
                      onClick={() => void loadTablePage(tablePage.nextOffset)}
                    >
                      {t('jsonTool.pipeline.loadMore')}
                    </Button>
                  </div>
                ) : null}
              </div>
            )}
          </div>
        )}
        {loading ? (
          <div className="json-pipeline-loading absolute inset-0 z-30 flex items-center justify-center bg-background/60">
            <Spinner />
          </div>
        ) : null}
        {!evaluation.previewComplete && !error ? (
          <span className="absolute right-2 bottom-1 z-20 text-[10px] text-muted-foreground">
            {t('jsonTool.pipeline.truncated', {
              bytes: evaluation.totalBytes,
              lines: evaluation.totalLines,
            })}
          </span>
        ) : null}
      </div>
    </section>
  );
}

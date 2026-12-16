import { useTranslation } from 'react-i18next';
import {
  ArrowsDownUp,
  ArrowsInLineVertical,
  ArrowsOutLineVertical,
  Copy,
  DownloadSimple,
  Plus,
  Trash,
  Wrench,
} from '@phosphor-icons/react';
import {
  ToolActionBar,
  ToolLayoutFooter,
  type ToolBarAction,
} from '../shared';
import type { JsonPageMode } from './editorExtensions';

export function JsonToolFooter({
  mode,
  splitStacked,
  primarySize,
  input,
  result,
  repairing,
  convertReady,
  pipelineReady,
  hasPipelineError,
  onClearPane,
  onCopyPane,
  onRequestTransform,
  onRepairInput,
  onCopyConvert,
  onExportConvert,
  onCopyPipeline,
  onImportPipeline,
  onExportPipeline,
  onAddPipelineItem,
}: {
  mode: JsonPageMode;
  splitStacked: boolean;
  primarySize: number;
  input: string;
  result: string;
  repairing: boolean;
  convertReady: boolean;
  pipelineReady: boolean;
  hasPipelineError: boolean;
  onClearPane: (pane: 'input' | 'result') => void;
  onCopyPane: (pane: 'input' | 'result') => void;
  onRequestTransform: (pane: 'input' | 'result', minify: boolean) => void;
  onRepairInput: () => void;
  onCopyConvert: () => void;
  onExportConvert: () => void;
  onCopyPipeline: () => void;
  onImportPipeline: () => void;
  onExportPipeline: () => void;
  onAddPipelineItem: () => void;
}) {
  const { t } = useTranslation();
  const schema = mode === 'schema';
  const pipelineMode = mode === 'pipeline';
  const convertMode = mode === 'convert';

  const editorActions = (pane: 'input' | 'result') => {
    const value = pane === 'input' ? input : result;
    const actions: ToolBarAction[] = [
      {
        key: 'clear',
        label: t('jsonTool.clear'),
        icon: Trash,
        variant: 'tertiary',
        disabled: !value,
        onPress: () => onClearPane(pane),
      },
    ];
    actions.push(
      {
        key: 'copy',
        label: t('jsonTool.copy'),
        icon: Copy,
        variant: 'secondary',
        disabled: !value,
        onPress: () => onCopyPane(pane),
      },
      {
        key: 'minify',
        label: t('jsonTool.minify'),
        icon: ArrowsInLineVertical,
        variant: 'secondary',
        disabled: !value,
        onPress: () => onRequestTransform(pane, true),
      },
    );
    if (pane === 'input')
      actions.push(
        {
          key: 'repair',
          label: t('jsonTool.repair'),
          icon: Wrench,
          variant: 'secondary',
          disabled: !value || repairing,
          onPress: onRepairInput,
        },
        {
          key: 'format',
          label: t('jsonTool.format'),
          icon: ArrowsOutLineVertical,
          variant: 'primary',
          disabled: !value,
          onPress: () => onRequestTransform(pane, false),
        },
      );
    else
      actions.push({
        key: 'format',
        label: t('jsonTool.format'),
        icon: ArrowsOutLineVertical,
        variant: 'primary',
        disabled: !value,
        onPress: () => onRequestTransform(pane, false),
      });
    return (
      <ToolActionBar
        className="min-w-0"
        label={t(pane === 'input' ? 'jsonTool.inputActions' : 'jsonTool.resultActions')}
        actions={actions}
      />
    );
  };

  const pipelineRuleActions = (
    <ToolActionBar
      className="min-w-0"
      label={t('jsonTool.pipeline.ruleActions')}
      actions={[
        {
          key: 'importExport',
          label: t('jsonTool.pipeline.importExport'),
          icon: ArrowsDownUp,
          type: 'menu',
          options: [
            { key: 'import', label: t('jsonTool.pipeline.importConfig') },
            { key: 'export', label: t('jsonTool.pipeline.exportConfig') },
          ],
          onSelect: (value) => {
            if (value === 'import') onImportPipeline();
            else if (value === 'export') onExportPipeline();
          },
        },
        {
          key: 'add',
          label: t('jsonTool.pipeline.addItem'),
          icon: Plus,
          variant: 'primary',
          onPress: onAddPipelineItem,
        },
      ]}
    />
  );

  const pipelineActions = (
    <ToolActionBar
      className="min-w-0"
      label={t('jsonTool.pipeline.actions')}
      actions={[
        {
          key: 'copy',
          label: t('jsonTool.copy'),
          icon: Copy,
          variant: 'primary',
          disabled: hasPipelineError || !pipelineReady,
          onPress: onCopyPipeline,
        },
      ]}
    />
  );

  const convertActions = (
    <ToolActionBar
      className="min-w-0"
      label={t('jsonTool.convert.actions')}
      actions={[
        {
          key: 'copy',
          label: t('jsonTool.copy'),
          icon: Copy,
          variant: 'secondary',
          disabled: !convertReady,
          onPress: onCopyConvert,
        },
        {
          key: 'export',
          label: t('jsonTool.convert.export'),
          icon: DownloadSimple,
          variant: 'primary',
          disabled: !convertReady,
          onPress: onExportConvert,
        },
      ]}
    />
  );

  return (
    <ToolLayoutFooter>
      <div
        className={`json-footer-actions min-w-0 items-center gap-y-2 pt-3 ${pipelineMode && !splitStacked ? 'grid gap-x-[9px]' : 'flex flex-wrap justify-end gap-x-1.5'}`}
        style={
          pipelineMode && !splitStacked
            ? {
                gridTemplateColumns: `minmax(0, ${primarySize}fr) minmax(0, ${100 - primarySize}fr)`,
              }
            : undefined
        }
      >
        {convertMode ? (
          convertActions
        ) : (
          <>
            {mode === 'plain' ? (
              editorActions('input')
            ) : pipelineMode ? (
              <div className="json-pipeline-footer-actions min-w-0">{pipelineActions}</div>
            ) : null}
            {schema && editorActions('result')}
            {pipelineMode && (
              <div className="json-pipeline-rules-footer-actions min-w-0">
                {pipelineRuleActions}
              </div>
            )}
          </>
        )}
      </div>
    </ToolLayoutFooter>
  );
}

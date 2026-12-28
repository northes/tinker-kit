import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Label } from './ui/label';
import { Switch } from './ui/switch';
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from './ui/resizable';
import { Trans, useTranslation } from 'react-i18next';
import { Clipboard } from '@wailsio/runtime';
import type { Extension } from '@codemirror/state';
import { xml } from '@codemirror/lang-xml';
import { yaml } from '@codemirror/lang-yaml';
import { EditorView } from '@codemirror/view';
import { SaveText } from '../../bindings/tinkerkit/fileservice';
import type { DiffCompareSourceReporter } from '../lib/diff-compare-source';
import { JSON_CONVERT_FORMATS, type JsonConvertFormat } from '../lib/json-converter';
import { useDebouncedJsonConversion } from '../hooks/useDebouncedJsonConversion';
import { useJsonInspection } from '../hooks/useJsonInspection';
import { useJsonSchemaEvaluation } from '../hooks/useJsonSchemaEvaluation';
import { jsonFoldParseActive, jsonFoldParseWarmup, quietEditorTheme } from './codeMirrorTheme';
import { SlidersHorizontal, UploadSimple } from '@phosphor-icons/react';
import {
  Reveal,
  ToolActionButton,
  ToolLayoutContent,
  ToolLayoutToolbar,
  ToolLayoutToolbarGroup,
  ToolLayout,
  useFocusOnActivate,
  type PendingAction,
} from './shared';
import { toast } from './ui/toast';
import { JsonSchemaPreview } from './JsonSchemaPreview';
import { JsonTablePreview } from './JsonTablePreview';
import '../styles/tools/editor.css';
import '../styles/tools/json.css';
import {
  newPipelineItem,
  parsePipelineConfig,
  serializePipeline,
  PipelineOutputPane,
  PipelinePanel,
} from './JsonPipeline';
import type { PipelineItem } from './JsonPipelineEngine';
import { useBackendPipelineEvaluation } from './useBackendPipelineEvaluation';
import { GetPipelineResultText } from '../../bindings/tinkerkit/jsonpipelineservice';
import { backendJSONPathCompletions } from './JsonPathCompletion';
import { dataUrlToText, readLocalFile, useFileDrop } from './fileDrop';
import {
  CONVERT_EXTENSIONS,
  createJsonFoldExtension,
  json5Language,
  MAX_OPEN_BYTES,
  modeHostHidden,
  summarizeJsonText,
  type JsonPageMode,
} from './json-tool/editorExtensions';
import { JsonEditorPane } from './json-tool/JsonEditorPane';
import { useJsonTransformActions } from './json-tool/useJsonTransformActions';
import { JsonConvertPane } from './json-tool/JsonConvertPane';
import { JsonSchemaSplitPane } from './json-tool/JsonSchemaSplitPane';
import { JsonToolFooter } from './json-tool/JsonToolFooter';
import { JsonToolDialogs } from './json-tool/JsonToolDialogs';

export default function JsonTool({
  active,
  theme: _theme,
  autoFormatOnFill,
  onAutoFormatOnFillChange,
  onCompareSourceChange,
  pending,
  clearPending,
}: {
  active: boolean;
  theme: string;
  autoFormatOnFill: boolean;
  onAutoFormatOnFillChange: (value: boolean) => void;
  onCompareSourceChange: DiffCompareSourceReporter;
  pending: PendingAction | null;
  clearPending: () => void;
}) {
  const { t } = useTranslation();
  const fmtPathError = (code: string, params?: Record<string, string | undefined>) =>
    t(`jsonTool.errors.${code}`, params);
  const [mode, setMode] = useState<JsonPageMode>('plain');
  const [primaryCollapsed, setPrimaryCollapsed] = useState(false);
  const [primarySize, setPrimarySize] = useState(50);
  const [inputCollapsed, setInputCollapsed] = useState(false);
  const [secondaryCollapsed, setSecondaryCollapsed] = useState(false);
  const schema = mode === 'schema';
  const pipelineMode = mode === 'pipeline';
  const convertMode = mode === 'convert';
  const [convertFormat, setConvertFormat] = useState<JsonConvertFormat>('yaml');
  const [input, setInput] = useState('');
  useLayoutEffect(() => {
    onCompareSourceChange({ toolId: 'json', text: input });
  }, [input, onCompareSourceChange]);
  const [showInvisibleChars, setShowInvisibleChars] = useState(false);
  const [displaySettingsOpen, setDisplaySettingsOpen] = useState(false);
  const [path, setPath] = useState('$');
  const [result, setResult] = useState('');
  const [pathError, setPathError] = useState('');
  const [pipelineRules, setPipelineRules] = useState<PipelineItem[]>([]);
  const [pipelineFocusId, setPipelineFocusId] = useState<string | null>(null);
  const [inputTableMode, setInputTableMode] = useState(false);
  const inputTableMenuSlot = useRef<HTMLElement | null>(null);
  const [inputSchemaPreviewMode, setInputSchemaPreviewMode] = useState(false);
  const [resultTableMode, setResultTableMode] = useState(false);
  const consumed = useRef<PendingAction | null>(null);
  useEffect(
    () => () => {
      consumed.current = null;
    },
    [],
  );
  const views = useRef(new Map<string, EditorView>());
  const inputRef = useRef(input);
  inputRef.current = input;
  const resultRef = useRef(result);
  resultRef.current = result;
  const autoFormatRef = useRef(autoFormatOnFill);
  autoFormatRef.current = autoFormatOnFill;

  const {
    commentDialog,
    setCommentDialog,
    repairPrompt,
    setRepairPrompt,
    repairing,
    requestAutoFormat,
    runTransform,
    requestTransform,
    repairInput,
  } = useJsonTransformActions({
    input,
    result,
    setInput,
    setResult,
    inputRef,
    resultRef,
    t,
  });

  const schemaEvaluation = useJsonSchemaEvaluation(schema && active, input, path);
  const inputInspection = useJsonInspection(active && !pipelineMode, input);

  useFocusOnActivate(active, () => {
    const view = views.current.get('input');
    if (!view) return false;
    if (typeof view.dom.checkVisibility === 'function' && !view.dom.checkVisibility()) return true;
    view.focus();
    return true;
  });
  const splitMode = schema || pipelineMode || convertMode;
  const splitRootRef = useRef<HTMLDivElement>(null);
  const [splitStacked, setSplitStacked] = useState(false);
  // schema 固定左右分栏，不随宽窄屏切换方向；其余模式窄屏上下分栏。
  const splitOrientation = schema ? 'horizontal' : splitStacked ? 'vertical' : 'horizontal';
  // 分栏库按面板 ID 保存布局；各模式使用独立标识，React key 不变以保留编辑器实例。
  const mainLayoutKey = !splitMode
    ? 'plain'
    : schema
      ? 'schema'
      : `${mode}-${splitStacked ? 'v' : 'h'}`;
  const pipelineLayoutKey = pipelineMode ? 'split' : 'single';
  // 分栏方向跟随实际可用宽度：窄屏上下分栏，宽屏左右分栏。
  useLayoutEffect(() => {
    const el = splitRootRef.current;
    if (!el) return;
    const update = () => setSplitStacked(el.clientWidth < 960);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const cmTheme = quietEditorTheme;
  const inputPreview = useMemo(() => {
    if (inputInspection.status !== 'ok' || (!inputTableMode && !inputSchemaPreviewMode)) {
      return { valid: inputInspection.status === 'ok', value: null };
    }
    try {
      return { valid: true, value: JSON.parse(inputInspection.text) as unknown };
    } catch {
      return { valid: false, value: null };
    }
  }, [inputInspection, inputSchemaPreviewMode, inputTableMode]);
  const jsonValue = inputInspection.status === 'ok';
  const inputIsSchema = inputInspection.status === 'ok' && inputInspection.isSchema;
  const resultInspection = useJsonInspection(active && schema, result);
  const resultPreview = useMemo(() => {
    if (resultInspection.status !== 'ok') {
      return { valid: resultInspection.status === 'pending', value: null };
    }
    try {
      return { valid: true, value: JSON.parse(resultInspection.text) as unknown };
    } catch {
      return { valid: false, value: null };
    }
  }, [resultInspection]);
  // idle / pending 只表示检测暂停或尚未完成，不能据此清除用户选择的预览模式。
  useEffect(() => {
    if (
      inputTableMode &&
      (inputInspection.status === 'empty' ||
        inputInspection.status === 'invalid' ||
        (inputInspection.status === 'ok' && !inputPreview.valid))
    ) {
      setInputTableMode(false);
    }
  }, [inputInspection.status, inputPreview.valid, inputTableMode]);
  useEffect(() => {
    if (
      inputSchemaPreviewMode &&
      (inputInspection.status === 'empty' ||
        inputInspection.status === 'invalid' ||
        (inputInspection.status === 'ok' && !inputIsSchema))
    ) {
      setInputSchemaPreviewMode(false);
    }
  }, [inputInspection.status, inputIsSchema, inputSchemaPreviewMode]);
  useEffect(() => {
    if (
      resultTableMode &&
      (!result.trim() ||
        resultInspection.status === 'empty' ||
        resultInspection.status === 'invalid')
    ) {
      setResultTableMode(false);
    }
  }, [result, resultInspection.status, resultTableMode]);
  const pathExt = useMemo(
    () => [EditorView.lineWrapping, backendJSONPathCompletions(() => inputRef.current)],
    [],
  );
  const foldExt = useMemo(() => createJsonFoldExtension(t), [t]);
  const changeInput = setInput;
  const loadPath = useCallback(
    async (path: string) => {
      try {
        const data = await readLocalFile(path, MAX_OPEN_BYTES);
        setInput(dataUrlToText(data.dataURL));
        toast.add({ title: t('jsonTool.fileLoaded', { name: data.name }) });
      } catch {
        toast.add({ title: t('jsonTool.openFileFailed'), type: 'error' });
      }
    },
    [t],
  );
  const fileDrop = useFileDrop({
    id: 'json-drop-zone',
    enabled: active,
    pick: {
      Title: t('jsonTool.openFileTitle'),
      ButtonText: t('jsonTool.openFile'),
      Filters: [{ DisplayName: t('jsonTool.filterJson'), Pattern: '*.json;*.json5' }],
      AllowsOtherFiletypes: true,
    },
    onPaths: (paths) => {
      const path = paths[0];
      if (path) void loadPath(path);
    },
    onError: () => toast.add({ title: t('jsonTool.openFileFailed'), type: 'error' }),
  });
  const toggleSchema = () => setMode((current) => (current === 'schema' ? 'plain' : 'schema'));
  const toggleInputTable = () => {
    setInputTableMode((current) => !current);
    setInputSchemaPreviewMode(false);
  };
  const toggleInputSchemaPreview = () => {
    setInputSchemaPreviewMode((current) => !current);
    setInputTableMode(false);
  };
  const togglePipeline = () =>
    setMode((current) => (current === 'pipeline' ? 'plain' : 'pipeline'));
  const toggleConvert = () => setMode((current) => (current === 'convert' ? 'plain' : 'convert'));
  const convertFormats = useMemo(
    () =>
      JSON_CONVERT_FORMATS.map((key) => ({
        value: key,
        label: t(`jsonTool.convert.formats.${key}`),
      })),
    [t],
  );
  const conversion = useDebouncedJsonConversion(convertMode, input, convertFormat);
  const [displayedConvert, setDisplayedConvert] = useState({
    text: '',
    format: convertFormat,
  });
  const convertReady =
    conversion.status === 'ok' && conversion.input === input && conversion.format === convertFormat;
  useEffect(() => {
    if (conversion.status !== 'ok') return;
    if (conversion.input !== input || conversion.format !== convertFormat) return;
    const next = { text: conversion.output, format: conversion.format };
    setDisplayedConvert((current) =>
      current.text === next.text && current.format === next.format ? current : next,
    );
  }, [conversion, convertFormat, input]);
  const convertLang = useMemo((): Extension[] => {
    if (displayedConvert.format === 'xml') return [xml(), EditorView.lineWrapping];
    if (displayedConvert.format === 'yaml') return [yaml(), EditorView.lineWrapping];
    return [EditorView.lineWrapping];
  }, [displayedConvert.format]);
  const schemaResultExt = useMemo(
    () => [json5Language, foldExt, jsonFoldParseWarmup, jsonFoldParseActive.of(active)],
    [active, foldExt],
  );
  const convertErrorMessage =
    conversion.status === 'error'
      ? t(
          `jsonTool.convert.errors.${conversion.error.code === 'backendError' ? 'failed' : conversion.error.code}`,
          conversion.error.params,
        )
      : '';
  const copyConvert = async () => {
    if (
      conversion.status !== 'ok' ||
      conversion.input !== input ||
      conversion.format !== convertFormat
    )
      return;
    const text = conversion.output;
    try {
      if (!navigator.clipboard) throw new Error('clipboard');
      await navigator.clipboard.writeText(text);
    } catch {
      toast.add({ title: t('jsonTool.pipeline.clipboardWriteFailed'), type: 'error' });
      return;
    }
    const bytes = new TextEncoder().encode(text).length;
    toast.add({ title: t('toast.copied', { value: `${bytes} ${t('jsonTool.bytes')}` }) });
  };
  const exportConvert = async () => {
    if (
      conversion.status !== 'ok' ||
      conversion.input !== input ||
      conversion.format !== convertFormat
    )
      return;
    const text = conversion.output;
    const filename = `converted.${CONVERT_EXTENSIONS[convertFormat]}`;
    try {
      const path = await SaveText(text, filename);
      if (!path) return;
      toast.add({ title: t('jsonTool.convert.exported', { name: filename }) });
    } catch {
      toast.add({ title: t('jsonTool.convert.exportFailed'), type: 'error' });
    }
  };
  useEffect(() => {
    // 同一工具可以有多份标签。只有当前这份把面板状态报给命令面板，避免互相覆盖。
    if (!active) return;
    window.dispatchEvent(new CustomEvent('tinkerkit:json-schema', { detail: schema }));
  }, [active, schema]);
  useEffect(() => {
    if (!active) return;
    window.dispatchEvent(new CustomEvent('tinkerkit:json-pipeline', { detail: pipelineMode }));
  }, [active, pipelineMode]);
  useEffect(() => {
    if (!schema) return;
    setPath((current) => {
      const normalized = current.trim();
      return normalized === '' || normalized === '$.' ? '$' : current;
    });
  }, [schema]);
  const pipeline = useBackendPipelineEvaluation(pipelineMode, input, pipelineRules);
  const pipelineError = pipeline.evaluation.status === 'error' ? pipeline.evaluation.error : null;
  const pipelineReady = pipeline.evaluation.status === 'ok' && !!pipeline.evaluation.resultID;
  const addPipelineItem = () => {
    const next = newPipelineItem();
    const hasTemplate = pipelineRules.some((item) => item.type === 'template');
    setPipelineFocusId(next.id);
    if (hasTemplate) toast.add({ title: t('jsonTool.pipeline.templateNotice'), type: 'warning' });
    setPipelineRules((r) => {
      const template = r.find((item) => item.type === 'template');
      if (!template) return [...r, next];
      return [...r.filter((item) => item.id !== template.id), next, template];
    });
  };
  const removePipelineItem = (id: string) =>
    setPipelineRules((r) => r.filter((item) => item.id !== id));
  const movePipelineItem = (from: number, to: number) =>
    setPipelineRules((r) => {
      if (from === to || to < 0 || to >= r.length) return r;
      const next = [...r];
      const [moved] = next.splice(from, 1);
      if (!moved || moved.type === 'template') return r;
      const templateIndex = next.findIndex((item) => item.type === 'template');
      next.splice(
        templateIndex < 0 ? Math.min(to, next.length) : Math.min(to, templateIndex),
        0,
        moved,
      );
      return next;
    });
  const exportPipeline = async () => {
    try {
      await Clipboard.SetText(serializePipeline(pipelineRules));
      toast.add({ title: t('jsonTool.pipeline.exported') });
    } catch {
      toast.add({
        title: t('jsonTool.pipeline.exportFailed'),
        description: t('jsonTool.pipeline.clipboardWriteFailed'),
        type: 'error',
      });
    }
  };
  const importPipeline = async () => {
    try {
      const source = (await Clipboard.Text().catch(() => '')) || '';
      if (!source.trim()) {
        toast.add({ title: t('jsonTool.pipeline.importEmpty'), type: 'warning' });
        return;
      }
      setPipelineRules(parsePipelineConfig(source));
      toast.add({ title: t('jsonTool.pipeline.imported') });
    } catch (error) {
      if (error instanceof Error && error.message === 'invalidConfig') {
        toast.add({
          title: t('jsonTool.pipeline.importFailed'),
          description: t('jsonTool.pipeline.invalidConfig'),
          type: 'error',
        });
        return;
      }
      toast.add({
        title: t('jsonTool.pipeline.importFailed'),
        description: t('jsonTool.pipeline.clipboardReadFailed'),
        type: 'error',
      });
    }
  };
  const copyPipeline = async () => {
    if (pipelineError || !pipeline.evaluation.resultID) return;
    let text = '';
    try {
      text = await GetPipelineResultText(pipeline.evaluation.resultID);
    } catch {
      toast.add({ title: t('jsonTool.pipeline.copyFailed'), type: 'error' });
      return;
    }
    try {
      // 后端取值是异步的，await 之后再调 navigator.clipboard 会丢失用户激活导致写入被拒；
      // 用 Wails 原生剪贴板，失败也能显式提示。
      await Clipboard.SetText(text);
    } catch {
      toast.add({ title: t('jsonTool.pipeline.clipboardWriteFailed'), type: 'error' });
      return;
    }
    const bytes = new TextEncoder().encode(text).length;
    toast.add({ title: t('toast.copied', { value: `${bytes} ${t('jsonTool.bytes')}` }) });
  };
  const copyPane = async (pane: 'input' | 'result') => {
    const value = pane === 'input' ? input : result;
    try {
      await Clipboard.SetText(value);
    } catch {
      toast.add({ title: t('toast.copyFailed'), type: 'error' });
      return;
    }
    const bytes = new TextEncoder().encode(value).length;
    toast.add({ title: t('toast.copied', { value: `${bytes} ${t('jsonTool.bytes')}` }) });
  };

  useEffect(() => {
    if (!pending || pending.tool !== 'json' || consumed.current === pending) return;
    consumed.current = pending;
    const releasePending = () => queueMicrotask(() => clearPending());
    const pane = pending.pane ?? 'input';
    if (pending.action === 'autoFormatOnFill') {
      onAutoFormatOnFillChange(!autoFormatRef.current);
      releasePending();
      return;
    }
    if (pending.action === 'schema') {
      toggleSchema();
      releasePending();
      return;
    }
    if (pending.action === 'pipeline') {
      togglePipeline();
      releasePending();
      return;
    }
    if (pending.action === 'convert') {
      toggleConvert();
      releasePending();
      return;
    }
    if (pending.action === 'convertCopy') {
      void copyConvert();
      releasePending();
      return;
    }
    if (pending.action === 'convertExport') {
      void exportConvert();
      releasePending();
      return;
    }
    if (pending.action === 'pipelineAddItem') {
      addPipelineItem();
      releasePending();
      return;
    }
    if (pending.action === 'pipelineCopy') {
      copyPipeline();
      releasePending();
      return;
    }
    if (pending.action === 'pipelineImport') {
      void importPipeline();
      releasePending();
      return;
    }
    if (pending.action === 'pipelineExport') {
      void exportPipeline();
      releasePending();
      return;
    }
    if (pending.action === 'clear') {
      pane === 'input' ? changeInput('') : setResult('');
      releasePending();
      return;
    }
    if (pending.action === 'repair') {
      repairInput();
      releasePending();
      return;
    }
    if (pending.action === 'format' || pending.action === 'minify') {
      requestTransform(pane, pending.action === 'minify');
      releasePending();
      return;
    }
    if (pending.action === 'copy') {
      const toCopy = (pane === 'input' ? input : result).trim() || pending.input;
      if (!toCopy.trim()) {
        toast.add({
          title: t('toast.clipboardEmpty'),
          description: t('toast.clipboardEmptyDesc'),
          type: 'warning',
        });
        releasePending();
        return;
      }
      void (async () => {
        try {
          await Clipboard.SetText(toCopy);
          const bytes = new TextEncoder().encode(toCopy).length;
          toast.add({ title: t('toast.copied', { value: `${bytes} ${t('jsonTool.bytes')}` }) });
        } catch {
          toast.add({ title: t('toast.copyFailed'), type: 'error' });
        }
      })();
      releasePending();
      return;
    }
    changeInput(pending.input);
    if (autoFormatRef.current) {
      // 自动格式化要等后端返回；先同步展示原文，避免填入期间编辑器空白或被取消后无内容。
      const baseline = pending.input;
      void requestAutoFormat(pending.input).then((next) => {
        if (next === null || inputRef.current !== baseline) return;
        changeInput(next);
      });
    }
    releasePending();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending, requestAutoFormat]);

  useEffect(() => {
    if (!schema) return;
    if (schemaEvaluation.status === 'idle' || schemaEvaluation.status === 'pending') {
      setPathError('');
      return;
    }
    if (schemaEvaluation.status === 'empty') {
      setResult('');
      setPathError('');
      return;
    }
    if (schemaEvaluation.status === 'error') {
      setResult('');
      setPathError(
        fmtPathError(
          schemaEvaluation.code === 'backendError' ? 'pathNotFound' : schemaEvaluation.code,
          schemaEvaluation.params,
        ),
      );
      return;
    }
    setResult(schemaEvaluation.text);
    setPathError('');
  }, [schema, schemaEvaluation]);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      const keys =
        mode === 'schema'
          ? ['input', 'path', 'result']
          : mode === 'convert'
            ? ['input', 'convert']
            : ['input'];
      for (const key of keys) views.current.get(key)?.requestMeasure();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [mode]);

  return (
    <Reveal index={0} fill active={active}>
      <ToolLayout className="json-page [container-name:json-page] [container-type:inline-size]">
        <ToolLayoutToolbar
          className="json-toolbar @max-[700px]/json-page:flex-col @max-[700px]/json-page:items-stretch"
          rightClassName="@max-[700px]/json-page:ml-0"
          left={
            <>
              <ToolActionButton
                variant="secondary"
                icon={UploadSimple}
                label={t('jsonTool.openFile')}
                onPress={() => void fileDrop.pick()}
              />
              <ToolActionButton
                variant="secondary"
                icon={SlidersHorizontal}
                label={t('jsonTool.displaySettings')}
                onPress={() => setDisplaySettingsOpen(true)}
              />
            </>
          }
          right={
            <ToolLayoutToolbarGroup>
              <Label className="flex h-8 flex-none items-center gap-2 border border-transparent bg-transparent py-0 pr-1.5 text-[11px] text-muted-foreground">
                <span>{t('jsonTool.schema')}</span>
                <Switch checked={schema} onCheckedChange={toggleSchema} size="sm" />
              </Label>
              <Label className="flex h-8 flex-none items-center gap-2 border border-transparent bg-transparent py-0 pr-1.5 text-[11px] text-muted-foreground">
                <span>{t('jsonTool.pipeline.title')}</span>
                <Switch checked={pipelineMode} onCheckedChange={togglePipeline} size="sm" />
              </Label>
              <Label className="flex h-8 flex-none items-center gap-2 border border-transparent bg-transparent py-0 pr-1.5 text-[11px] text-muted-foreground">
                <span>{t('jsonTool.convert.title')}</span>
                <Switch checked={convertMode} onCheckedChange={toggleConvert} size="sm" />
              </Label>
            </ToolLayoutToolbarGroup>
          }
        />
        <ToolLayoutContent>
          <div
            className="json-content relative h-full min-h-0 overflow-hidden"
            {...fileDrop.dropProps}
          >
            {fileDrop.over ? (
              <div className="pointer-events-none absolute inset-2 z-30 flex items-center justify-center rounded-lg border border-dashed border-primary bg-primary/10 text-primary">
                <span className="flex items-center gap-2 text-xs font-medium">
                  <UploadSimple size={16} weight="regular" />
                  {t('fileDrop.release')}
                </span>
              </div>
            ) : null}
            <div ref={splitRootRef} className="json-schema-layout h-full min-h-0 min-w-0">
              <ResizablePanelGroup
                id="json-main-split"
                orientation={splitOrientation}
                className="min-h-0 min-w-0"
              >
                <ResizablePanel
                  key="primary"
                  id={`json-primary-${mainLayoutKey}`}
                  defaultSize={splitMode ? '50%' : '100%'}
                  minSize={splitOrientation === 'vertical' ? '25%' : 220}
                  collapsible={schema || convertMode}
                  collapsedSize={0}
                  onResize={(size) => {
                    setPrimaryCollapsed(size.asPercentage === 0);
                    setPrimarySize(size.asPercentage);
                  }}
                  className={`min-h-0 min-w-0 overflow-hidden${primaryCollapsed ? ' invisible pointer-events-none' : ''}`}
                  aria-hidden={primaryCollapsed}
                  inert={primaryCollapsed}
                >
                  <ResizablePanelGroup
                    id="json-pipeline-split"
                    orientation="vertical"
                    className="json-pipeline-source min-h-0 min-w-0"
                  >
                    <ResizablePanel
                      id={`json-pipeline-input-${pipelineLayoutKey}`}
                      defaultSize={pipelineMode ? '50%' : '100%'}
                      minSize="20%"
                      collapsible={pipelineMode}
                      collapsedSize={0}
                      onResize={(size) => setInputCollapsed(size.asPercentage === 0)}
                      className={`min-h-0 min-w-0 overflow-hidden${inputCollapsed ? ' invisible pointer-events-none' : ''}`}
                      aria-hidden={inputCollapsed}
                      inert={inputCollapsed}
                    >
                      <div className="flex h-full min-h-0 min-w-0 flex-col">
                        <JsonEditorPane
                          label={t('jsonTool.input')}
                          value={input}
                          onChange={changeInput}
                          foldExt={foldExt}
                          onCreate={(v) => views.current.set('input', v)}
                          theme={cmTheme}
                          showInvisibleChars={showInvisibleChars}
                          emptyHint
                          cmClassName="json-input-cm"
                          formatOnPaste={autoFormatOnFill ? requestAutoFormat : undefined}
                          tableMode={inputTableMode}
                          active={active}
                          tableDisabled={!input.trim() || inputInspection.status !== 'ok'}
                          tableHint={t('jsonTool.tablePreviewInvalid')}
                          onToggleTable={toggleInputTable}
                          tableMenuSlot={inputTableMenuSlot}
                          tablePreview={
                            inputTableMode ? (
                              <JsonTablePreview
                                value={inputPreview.value}
                                t={t}
                                active={active && inputInspection.status === 'ok'}
                                columnMenuHost={inputTableMenuSlot}
                              />
                            ) : null
                          }
                          schemaMode={inputSchemaPreviewMode}
                          onToggleSchema={inputIsSchema ? toggleInputSchemaPreview : undefined}
                          schemaPreview={
                            inputSchemaPreviewMode && active && inputIsSchema ? (
                              <JsonSchemaPreview value={inputPreview.value} />
                            ) : null
                          }
                          onOpenFile={() => void fileDrop.pick()}
                        />
                      </div>
                    </ResizablePanel>
                    {pipelineMode ? (
                      <ResizableHandle
                        key="pipeline-handle"
                        variant="handle"
                        className="my-1"
                        aria-label={t('jsonTool.resizePanels')}
                      />
                    ) : null}
                    <ResizablePanel
                      id={`json-pipeline-output-${pipelineLayoutKey}`}
                      defaultSize={pipelineMode ? '50%' : 0}
                      minSize={pipelineMode ? '20%' : 0}
                      maxSize={pipelineMode ? '100%' : 0}
                      className="min-h-0 min-w-0"
                    >
                      <div
                        className={`json-pipeline-output-slot h-full min-h-0 min-w-0${pipelineMode ? '' : ' invisible pointer-events-none'}`}
                        aria-hidden={!pipelineMode}
                        {...(!pipelineMode ? { inert: true } : {})}
                      >
                        <PipelineOutputPane
                          evaluation={pipeline.evaluation}
                          theme={cmTheme}
                          foldExt={foldExt}
                          active={active && pipelineMode}
                        />
                      </div>
                    </ResizablePanel>
                  </ResizablePanelGroup>
                </ResizablePanel>
                {splitMode ? (
                  <ResizableHandle
                    key="main-handle"
                    variant="handle"
                    className={splitOrientation === 'vertical' ? 'my-1' : 'mx-1'}
                    aria-label={t('jsonTool.resizePanels')}
                  />
                ) : null}
                <ResizablePanel
                  key="secondary"
                  id={`json-secondary-${mainLayoutKey}`}
                  defaultSize={splitMode ? '50%' : 0}
                  minSize={splitMode ? (splitOrientation === 'vertical' ? '25%' : 220) : 0}
                  maxSize={splitMode ? '100%' : 0}
                  collapsible={pipelineMode}
                  collapsedSize={0}
                  onResize={(size) => setSecondaryCollapsed(size.asPercentage === 0)}
                  className={`min-h-0 min-w-0 overflow-hidden${secondaryCollapsed ? ' invisible pointer-events-none' : ''}`}
                  aria-hidden={secondaryCollapsed}
                  inert={secondaryCollapsed}
                >
                  <div className="relative h-full min-h-0 min-w-0">
                    <JsonConvertPane
                      visible={convertMode}
                      convertFormat={convertFormat}
                      convertFormats={convertFormats}
                      onConvertFormatChange={setConvertFormat}
                      displayedText={displayedConvert.text}
                      cmTheme={cmTheme}
                      convertLang={convertLang}
                      hasError={conversion.status === 'error'}
                      errorMessage={convertErrorMessage}
                      onCreateEditor={(v) => views.current.set('convert', v)}
                    />
                    <JsonSchemaSplitPane
                      visible={schema}
                      active={active}
                      path={path}
                      onPathChange={setPath}
                      pathExt={pathExt}
                      result={result}
                      schemaResultExt={schemaResultExt}
                      cmTheme={cmTheme}
                      pending={schemaEvaluation.status === 'pending'}
                      pathError={pathError}
                      resultTableMode={resultTableMode}
                      onToggleResultTable={() => setResultTableMode((current) => !current)}
                      resultPreview={resultPreview}
                      resultInspectionOk={resultInspection.status === 'ok'}
                      onCreatePathEditor={(v) => views.current.set('path', v)}
                      onCreateResultEditor={(v) => views.current.set('result', v)}
                    />
                    <div
                      className={`json-pipeline-slot min-h-0 min-w-0${
                        pipelineMode ? ' h-full overflow-hidden' : modeHostHidden(false)
                      }`}
                      aria-hidden={!pipelineMode}
                      {...(!pipelineMode ? { inert: true } : {})}
                    >
                      <PipelinePanel
                        context={pipeline.context}
                        rules={pipelineRules}
                        theme={cmTheme}
                        focusItemId={pipelineFocusId}
                        onFocusHandled={() => setPipelineFocusId(null)}
                        onChange={setPipelineRules}
                        onRemove={removePipelineItem}
                        onMove={movePipelineItem}
                      />
                    </div>
                  </div>
                </ResizablePanel>
              </ResizablePanelGroup>
            </div>
            <div className={`detected hidden${input && !jsonValue ? ' invalid' : ''}`}>
              <span>{t('jsonTool.detected')}</span>
              {input ? (
                <strong className={jsonValue ? undefined : 'empty'}>
                  {jsonValue
                    ? `${t('jsonTool.valid')} · ${summarizeJsonText(input, t)}`
                    : t('jsonTool.invalid')}
                </strong>
              ) : (
                <strong className="empty">
                  <Trans i18nKey="jsonTool.placeholder" components={{ open: <span /> }} />
                </strong>
              )}
            </div>
          </div>
        </ToolLayoutContent>
        <JsonToolFooter
          mode={mode}
          splitStacked={splitStacked}
          primarySize={primarySize}
          input={input}
          result={result}
          repairing={repairing}
          convertReady={convertReady}
          pipelineReady={pipelineReady}
          hasPipelineError={!!pipelineError}
          onClearPane={(pane) => (pane === 'input' ? changeInput('') : setResult(''))}
          onCopyPane={(pane) => void copyPane(pane)}
          onRequestTransform={requestTransform}
          onRepairInput={repairInput}
          onCopyConvert={() => void copyConvert()}
          onExportConvert={() => void exportConvert()}
          onCopyPipeline={() => void copyPipeline()}
          onImportPipeline={() => void importPipeline()}
          onExportPipeline={() => void exportPipeline()}
          onAddPipelineItem={addPipelineItem}
        />
      </ToolLayout>
      <JsonToolDialogs
        displaySettingsOpen={displaySettingsOpen}
        onDisplaySettingsOpenChange={setDisplaySettingsOpen}
        autoFormatOnFill={autoFormatOnFill}
        onAutoFormatOnFillChange={onAutoFormatOnFillChange}
        showInvisibleChars={showInvisibleChars}
        onShowInvisibleCharsChange={setShowInvisibleChars}
        commentDialog={commentDialog}
        onCommentDialogChange={setCommentDialog}
        onRunTransform={runTransform}
        repairPrompt={repairPrompt}
        onRepairPromptChange={setRepairPrompt}
        onRepairInput={repairInput}
      />
    </Reveal>
  );
}

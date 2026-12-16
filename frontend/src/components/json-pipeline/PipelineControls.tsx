import { useMemo, useState, type MutableRefObject } from 'react';
import { useTranslation } from 'react-i18next';
import CodeMirror from '@uiw/react-codemirror';
import { EditorView } from '@codemirror/view';
import type { Extension } from '@codemirror/state';
import { ArrowsOut } from '@phosphor-icons/react';
import { Button } from '../ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '../ui/dialog';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../ui/select';
import { backendPathCompletions, backendValueCompletions } from '../JsonPathCompletion';
import type { PipelineCompletionContext } from '../useBackendPipelineEvaluation';
import '../../styles/tools/editor.css';
import '../../styles/tools/json.css';

/**
 * 流水线通用下拉选择器，显式传入 items 以确保 Base UI 显示本地化文案。
 */
export function PipelineSelect({
  label,
  value,
  options,
  onSelect,
  className = '',
}: {
  label: string;
  value: string;
  options: Array<{ key: string; label: string }>;
  onSelect: (value: string) => void;
  className?: string;
}) {
  return (
    <Select
      items={options.map((option) => ({ value: option.key, label: option.label }))}
      value={value}
      onValueChange={(next) => {
        if (next !== null) onSelect(next);
      }}
    >
      <SelectTrigger
        className={`json-pipeline-select h-[30px] min-h-[30px] w-full min-w-0 flex-1 justify-self-stretch px-[9px] text-[11px] ${className}`.trim()}
        aria-label={label}
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectGroup>
          {options.map((option) => (
            <SelectItem key={option.key} value={option.key}>
              {option.label}
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  );
}

const pathFieldBasicSetup = {
  lineNumbers: false,
  foldGutter: false,
  highlightActiveLine: false,
  highlightActiveLineGutter: false,
  autocompletion: false,
  closeBrackets: false,
};

// 单行路径输入框支持鼠标滚轮横向滚动，避免长路径难以查看。
const pathFieldWheelToHorizontal = EditorView.domEventHandlers({
  wheel: (event, view) => {
    const { deltaX, deltaY, deltaMode } = event;
    if (event.ctrlKey || (deltaX === 0 && deltaY === 0)) return false;
    const scroller = view.scrollDOM;
    if (scroller.scrollWidth <= scroller.clientWidth) return false;
    const scale = deltaMode === 1 ? 16 : deltaMode === 2 ? scroller.clientWidth : 1;
    const delta = Math.abs(deltaX) > Math.abs(deltaY) ? deltaX : deltaY;
    scroller.scrollLeft += delta * scale;
    event.preventDefault();
    return true;
  },
});

/**
 * 流水线路径/模板/过滤值输入字段，集成后端补全与弹窗放大编辑。
 */
export function PathField({
  label,
  value,
  placeholder,
  onChange,
  theme,
  itemId,
  field,
  completionRef,
  template = false,
  className = '',
  onCreate,
}: {
  label: string;
  value: string;
  placeholder?: string;
  onChange: (value: string) => void;
  theme: Extension;
  itemId: string;
  field: string;
  completionRef: MutableRefObject<PipelineCompletionContext>;
  template?: boolean;
  className?: string;
  onCreate?: (view: EditorView) => void;
}) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const [draft, setDraft] = useState(value);
  const completionExtensions = useMemo(() => {
    const getContext = () => completionRef.current;
    return [
      ...(field === 'filterValue'
        ? backendValueCompletions(getContext, itemId)
        : backendPathCompletions(getContext, itemId, field, template)),
    ];
  }, [completionRef, field, itemId, template]);
  const smallExtensions = useMemo(
    () => [pathFieldWheelToHorizontal, ...completionExtensions],
    [completionExtensions],
  );
  const expandedExtensions = useMemo(
    () => [...completionExtensions, EditorView.lineWrapping],
    [completionExtensions],
  );
  const openExpanded = () => {
    setDraft(value);
    setExpanded(true);
  };
  return (
    <>
      <div
        className={`json-pipeline-field flex min-w-0 items-center gap-2 @max-[520px]/pipeline-rules:items-stretch @max-[520px]/pipeline-rules:flex-col @max-[520px]/pipeline-rules:gap-[5px] ${className}`.trim()}
      >
        <span className="w-[86px] min-w-[86px] whitespace-nowrap font-mono text-[10px] font-medium leading-none tracking-[.02em] text-muted-foreground @max-[520px]/pipeline-rules:w-auto @max-[520px]/pipeline-rules:min-w-0">
          {label}
        </span>
        <div className="relative min-w-0 flex-1">
          <CodeMirror
            className="json-cm json-pipeline-path-cm w-full overflow-visible rounded-lg border border-input bg-card"
            height="30px"
            value={value}
            placeholder={placeholder}
            onChange={onChange}
            spellCheck={false}
            theme={theme}
            indentWithTab={false}
            basicSetup={pathFieldBasicSetup}
            extensions={smallExtensions}
            onCreateEditor={(view) => {
              view.contentDOM.setAttribute('aria-label', label);
              onCreate?.(view);
            }}
          />
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            className="json-pipeline-expand absolute top-0 right-1 bottom-0 my-auto text-muted-foreground"
            aria-label={t('jsonTool.pipeline.expandField')}
            title={t('jsonTool.pipeline.expandField')}
            onClick={openExpanded}
          >
            <ArrowsOut size={12} weight="regular" />
          </Button>
        </div>
      </div>
      <Dialog
        open={expanded}
        onOpenChange={(next) => {
          if (!next) setExpanded(false);
        }}
      >
        <DialogContent className="flex max-h-[calc(100dvh-2rem)] min-h-0 flex-col sm:max-w-2xl">
          <DialogHeader className="flex-none">
            <DialogTitle>{label}</DialogTitle>
          </DialogHeader>
          <CodeMirror
            className="json-cm json-pipeline-expanded-cm w-full"
            height="100%"
            value={draft}
            placeholder={placeholder}
            onChange={setDraft}
            spellCheck={false}
            theme={theme}
            indentWithTab={false}
            autoFocus
            basicSetup={pathFieldBasicSetup}
            extensions={expandedExtensions}
            onCreateEditor={(view) => view.contentDOM.setAttribute('aria-label', label)}
          />
          <DialogFooter className="flex-none">
            <Button type="button" variant="outline" onClick={() => setExpanded(false)}>
              {t('common.cancel')}
            </Button>
            <Button
              type="button"
              onClick={() => {
                onChange(draft);
                setExpanded(false);
              }}
            >
              {t('common.save')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

/**
 * 带左侧标签的流水线下拉选择字段。
 */
export function SelectField({
  label,
  value,
  options,
  onSelect,
  className = '',
}: {
  label: string;
  value: string;
  options: Array<{ key: string; label: string }>;
  onSelect: (value: string) => void;
  className?: string;
}) {
  return (
    <label
      className={`json-pipeline-field json-pipeline-select-field flex min-w-0 items-center gap-2 @max-[520px]/pipeline-rules:items-stretch @max-[520px]/pipeline-rules:flex-col @max-[520px]/pipeline-rules:gap-[5px] ${className}`.trim()}
    >
      <span className="w-[86px] min-w-[86px] whitespace-nowrap font-mono text-[10px] font-medium leading-none tracking-[.02em] text-muted-foreground @max-[520px]/pipeline-rules:w-auto @max-[520px]/pipeline-rules:min-w-0">
        {label}
      </span>
      <PipelineSelect label={label} value={value} options={options} onSelect={onSelect} />
    </label>
  );
}

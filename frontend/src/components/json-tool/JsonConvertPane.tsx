import { useTranslation } from 'react-i18next';
import CodeMirror from '@uiw/react-codemirror';
import type { Extension } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import type { JsonConvertFormat } from '../../lib/json-converter';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../ui/select';
import { JsonErrorPanel } from '../JsonErrorPanel';
import { modeHostHidden } from './editorExtensions';

export function JsonConvertPane({
  visible,
  convertFormat,
  convertFormats,
  onConvertFormatChange,
  displayedText,
  cmTheme,
  convertLang,
  hasError,
  errorMessage,
  onCreateEditor,
}: {
  visible: boolean;
  convertFormat: JsonConvertFormat;
  convertFormats: Array<{ value: JsonConvertFormat; label: string }>;
  onConvertFormatChange: (format: JsonConvertFormat) => void;
  displayedText: string;
  cmTheme: Extension;
  convertLang: Extension[];
  hasError: boolean;
  errorMessage: string;
  onCreateEditor: (view: EditorView) => void;
}) {
  const { t } = useTranslation();

  return (
    <div
      className={`json-convert-pane flex h-full min-h-0 min-w-0 flex-col gap-2${modeHostHidden(visible)}`}
      aria-hidden={!visible}
      {...(!visible ? { inert: true } : {})}
    >
      <span className="json-pane-label flex-none font-mono text-[10px] font-medium leading-none tracking-[.04em] text-muted-foreground uppercase">
        {t('jsonTool.convert.format')}
      </span>
      <Select
        items={convertFormats}
        value={convertFormat}
        onValueChange={(value) => {
          if (value === 'xml' || value === 'toml' || value === 'yaml' || value === 'csv')
            onConvertFormatChange(value);
        }}
      >
        <SelectTrigger
          size="sm"
          className="h-7 w-full min-w-0 text-[11px]"
          aria-label={t('jsonTool.convert.format')}
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            {convertFormats.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
      <div className="json-pane-editor relative flex min-h-0 min-w-0 flex-1">
        <CodeMirror
          className="json-cm"
          height="100%"
          value={displayedText}
          editable={false}
          theme={cmTheme}
          onCreateEditor={(v) => {
            v.contentDOM.setAttribute('aria-label', t('jsonTool.convert.output'));
            onCreateEditor(v);
          }}
          extensions={convertLang}
        />
        {hasError ? (
          <div className="absolute inset-0 z-10 flex min-h-0">
            <JsonErrorPanel
              title={t('jsonTool.convert.errorTitle')}
              description={errorMessage}
            />
          </div>
        ) : null}
      </div>
    </div>
  );
}

import { useState } from 'react';
import { CaretDown, CaretUp, MagnifyingGlass } from '@phosphor-icons/react';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import type { Translate } from './types';

/** 渲染 Schema 预览搜索输入框与上下匹配项导航按钮 */
export function SchemaSearchBar({
  t,
  count,
  current,
  onApply,
  onPrev,
  onNext,
}: {
  t: Translate;
  count: number;
  current: number;
  onApply: (value: string) => void;
  onPrev: () => void;
  onNext: () => void;
}) {
  const [draft, setDraft] = useState('');

  return (
    <>
      <div className="relative flex w-full min-w-0 flex-1 items-center">
        <MagnifyingGlass
          className="pointer-events-none absolute left-2 size-3.5 text-muted-foreground"
          weight="regular"
          aria-hidden="true"
        />
        <Input
          className="h-7 pl-7 text-xs"
          value={draft}
          placeholder={t('jsonTool.schemaPreviewSearchPlaceholder')}
          aria-label={t('jsonTool.schemaPreviewSearch')}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter') return;
            event.preventDefault();
            onApply(draft.trim());
          }}
        />
      </div>
      {count > 0 || current > 0 ? (
        <span className="flex-none font-mono text-[10px] leading-none text-muted-foreground tabular-nums">
          {t('jsonTool.schemaPreviewMatchPosition', { current, total: count })}
        </span>
      ) : null}
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        disabled={count === 0}
        aria-label={t('jsonTool.schemaPreviewPrevMatch')}
        title={t('jsonTool.schemaPreviewPrevMatch')}
        onClick={onPrev}
      >
        <CaretUp weight="regular" />
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        disabled={count === 0}
        aria-label={t('jsonTool.schemaPreviewNextMatch')}
        title={t('jsonTool.schemaPreviewNextMatch')}
        onClick={onNext}
      >
        <CaretDown weight="regular" />
      </Button>
    </>
  );
}

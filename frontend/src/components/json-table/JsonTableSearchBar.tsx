import { CaretLeft, CaretRight, X } from '@phosphor-icons/react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { JsonTableSearchHit, JsonTableSearchOptions } from '../../lib/json-table-search';
import { Button } from '../ui/button';

export type JsonTableSearchController = {
  options: JsonTableSearchOptions;
  setOptions: (patch: Partial<JsonTableSearchOptions>) => void;
  hits: JsonTableSearchHit[];
  capped: boolean;
  currentIndex: number;
  goNext: () => void;
  goPrevious: () => void;
  /** 提交查找后跳转。查询变了就等新结果，没变则沿当前命中移动。 */
  prepareNavigation: (
    direction: 'next' | 'prev',
    patch?: Partial<JsonTableSearchOptions>,
  ) => void;
};

type TFunc = (key: string, opts?: Record<string, unknown>) => string;

export function JsonTableSearchBar({
  t,
  controller,
  onClose,
}: {
  t: TFunc;
  controller: JsonTableSearchController;
  onClose?: () => void;
}) {
  const { options, setOptions, hits, capped, currentIndex, goNext, goPrevious, prepareNavigation } =
    controller;
  const [draft, setDraft] = useState(options.search);
  useEffect(() => {
    setDraft(options.search);
  }, [options.search]);

  const countLabel = useMemo(() => {
    if (!draft.trim()) return '';
    if (hits.length === 0) return t('searchPanel.noResults');
    const suffix = capped ? '+' : '';
    if (currentIndex < 0) return t('searchPanel.hitTotal', { total: hits.length, suffix });
    return t('searchPanel.matches', {
      current: currentIndex + 1,
      total: hits.length,
      suffix,
    });
  }, [capped, currentIndex, draft, hits.length, t]);
  const navigationDisabled = !draft.trim() || hits.length === 0;

  const commitSearch = useCallback(() => {
    setOptions({ search: draft });
  }, [draft, setOptions]);

  return (
    <div className="json-table-search-bar flex min-w-0 flex-nowrap items-center gap-1 px-2 py-1.5">
      <input
        className="json-table-search-input min-w-0 flex-1 rounded-md border border-input bg-background px-2 py-1 font-mono text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            prepareNavigation(event.shiftKey ? 'prev' : 'next', { search: draft });
          }
        }}
        onBlur={commitSearch}
        placeholder={t('searchPanel.find')}
        aria-label={t('searchPanel.find')}
      />
      <span className="json-table-search-count min-w-[4.5rem] shrink-0 text-center font-mono text-xs text-muted-foreground" aria-live="polite">
        {countLabel}
      </span>
      <Button type="button" variant="ghost" size="icon-sm" title={t('searchPanel.previous')} aria-label={t('searchPanel.previous')} disabled={navigationDisabled} onClick={goPrevious}>
        <CaretLeft weight="regular" />
      </Button>
      <Button type="button" variant="ghost" size="icon-sm" title={t('searchPanel.next')} aria-label={t('searchPanel.next')} disabled={navigationDisabled} onClick={goNext}>
        <CaretRight weight="regular" />
      </Button>
      <Button
        type="button"
        variant={options.caseSensitive ? 'secondary' : 'ghost'}
        size="icon-sm"
        className="font-mono text-xs"
        title={t('searchPanel.matchCase')}
        aria-label={t('searchPanel.matchCase')}
        aria-pressed={options.caseSensitive}
        onClick={() => setOptions({ caseSensitive: !options.caseSensitive })}
      >
        Aa
      </Button>
      <Button
        type="button"
        variant={options.regexp ? 'secondary' : 'ghost'}
        size="icon-sm"
        className="font-mono text-xs"
        title={t('searchPanel.regexp')}
        aria-label={t('searchPanel.regexp')}
        aria-pressed={options.regexp}
        onClick={() => setOptions({ regexp: !options.regexp })}
      >
        .*
      </Button>
      <Button
        type="button"
        variant={options.wholeWord ? 'secondary' : 'ghost'}
        size="icon-sm"
        className="font-mono text-xs"
        title={t('searchPanel.wholeWord')}
        aria-label={t('searchPanel.wholeWord')}
        aria-pressed={options.wholeWord}
        onClick={() => setOptions({ wholeWord: !options.wholeWord })}
      >
        \b
      </Button>
      {onClose ? (
        <Button type="button" variant="ghost" size="icon-sm" title={t('searchPanel.close')} aria-label={t('searchPanel.close')} onClick={onClose}>
          <X weight="regular" />
        </Button>
      ) : null}
    </div>
  );
}

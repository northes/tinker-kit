import { Funnel, UploadSimple } from '@phosphor-icons/react';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ToolActionButton,
  ToolHeaderField,
  ToolLayoutToolbar,
  ToolSearchField,
  toolHeaderControlClassName,
} from '../shared';
import { SourceCombobox } from '../SourceCombobox';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../ui/dropdown-menu';
import { Switch } from '../ui/switch';
import type { ManagedFileSource } from './model';

type SshFilesToolbarProps = {
  sources: ManagedFileSource[];
  source: ManagedFileSource | null | undefined;
  sourceID: string;
  sourceUsable: boolean;
  isLoading: boolean;
  showHidden: boolean;
  searchActive: boolean;
  searchInput: string;
  searchMode: 'name' | 'content';
  searchScope: 'current' | 'recursive';
  onSelectSource: (sourceID: string) => void;
  onOpenManage: () => void;
  onToggleShowHidden: (checked: boolean) => void;
  onSearchInputChange: (value: string) => void;
  onSubmitSearch: () => void;
  onSearchModeChange: (mode: 'name' | 'content') => void;
  onSearchScopeChange: (scope: 'current' | 'recursive') => void;
  onUploadClick: () => void;
};

/**
 * SSH 文件浏览器顶部工具栏，包含来源选择、隐藏文件开关、搜索栏与上传入口。
 */
export function SshFilesToolbar({
  sources,
  source,
  sourceID,
  sourceUsable,
  isLoading,
  showHidden,
  searchInput,
  searchMode,
  searchScope,
  onSelectSource,
  onOpenManage,
  onToggleShowHidden,
  onSearchInputChange,
  onSubmitSearch,
  onSearchModeChange,
  onSearchScopeChange,
  onUploadClick,
}: SshFilesToolbarProps) {
  const { t } = useTranslation();
  const sourceLabelId = useId();
  const searchModeLabel = t(
    searchMode === 'name' ? 'sshFilesTool.searchByName' : 'sshFilesTool.searchByContent',
  );
  const searchScopeLabel = t(
    searchScope === 'current'
      ? 'sshFilesTool.searchCurrentDirectory'
      : 'sshFilesTool.searchFromCurrentDirectory',
  );

  return (
    <ToolLayoutToolbar
      left={
        <div className="flex min-w-0 flex-wrap items-end gap-3 max-[700px]:w-full">
          <ToolHeaderField
            label={t('sshFilesTool.source')}
            labelId={sourceLabelId}
            className="max-[700px]:w-full"
          >
            <SourceCombobox
              label={t('sshFilesTool.source')}
              labelId={sourceLabelId}
              className={toolHeaderControlClassName}
              placeholder={t('sshFilesTool.noSource')}
              disabled={isLoading}
              items={sources.map((item) => ({ value: item.id, label: item.name }))}
              value={sourceID || null}
              onValueChange={onSelectSource}
              manage={{ label: t('sshFilesTool.manage'), onClick: onOpenManage }}
            />
            {source && !sourceUsable ? (
              <Badge variant="destructive">{t('sshFilesTool.sshProfileMissing')}</Badge>
            ) : null}
          </ToolHeaderField>
          <label className="flex items-center gap-2 pb-1.5 text-xs text-muted-foreground">
            <Switch
              size="sm"
              checked={showHidden}
              disabled={isLoading}
              onCheckedChange={onToggleShowHidden}
            />
            {t('sshFilesTool.showHidden')}
          </label>
        </div>
      }
      right={
        <div className="flex min-w-0 flex-wrap items-center gap-2 max-[700px]:w-full max-[700px]:justify-end">
          <ToolSearchField
            className={`${toolHeaderControlClassName} max-[700px]:order-last`}
            value={searchInput}
            onValueChange={onSearchInputChange}
            onSubmit={onSubmitSearch}
            disabled={!sourceUsable || isLoading}
            placeholder={t('sshFilesTool.searchPlaceholder')}
            ariaLabel={t('sshFilesTool.search')}
            trailingAddon={
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      className="text-muted-foreground"
                      disabled={!sourceUsable || isLoading}
                      aria-label={t('sshFilesTool.searchOptions')}
                      title={t('sshFilesTool.searchOptionsSummary', {
                        mode: searchModeLabel,
                        scope: searchScopeLabel,
                      })}
                    />
                  }
                >
                  <Funnel weight="regular" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-64">
                  <DropdownMenuGroup>
                    <DropdownMenuLabel>{t('sshFilesTool.searchMode')}</DropdownMenuLabel>
                    <DropdownMenuRadioGroup
                      value={searchMode}
                      onValueChange={(value) => onSearchModeChange(value as 'name' | 'content')}
                    >
                      <DropdownMenuRadioItem value="name">
                        {t('sshFilesTool.searchByName')}
                      </DropdownMenuRadioItem>
                      <DropdownMenuRadioItem value="content">
                        {t('sshFilesTool.searchByContent')}
                      </DropdownMenuRadioItem>
                    </DropdownMenuRadioGroup>
                  </DropdownMenuGroup>
                  <DropdownMenuSeparator />
                  <DropdownMenuGroup>
                    <DropdownMenuLabel>{t('sshFilesTool.searchScope')}</DropdownMenuLabel>
                    <DropdownMenuRadioGroup
                      value={searchScope}
                      onValueChange={(value) =>
                        onSearchScopeChange(value as 'current' | 'recursive')
                      }
                    >
                      <DropdownMenuRadioItem value="current">
                        {t('sshFilesTool.searchCurrentDirectory')}
                      </DropdownMenuRadioItem>
                      <DropdownMenuRadioItem value="recursive">
                        {t('sshFilesTool.searchFromCurrentDirectory')}
                      </DropdownMenuRadioItem>
                    </DropdownMenuRadioGroup>
                  </DropdownMenuGroup>
                </DropdownMenuContent>
              </DropdownMenu>
            }
          />
          <ToolActionButton
            variant="primary"
            icon={UploadSimple}
            label={t('sshFilesTool.upload')}
            disabled={!sourceUsable || isLoading}
            onPress={onUploadClick}
          />
        </div>
      }
    />
  );
}

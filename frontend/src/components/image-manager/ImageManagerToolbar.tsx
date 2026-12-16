import { ArrowsClockwise, CloudArrowDown, Package, X } from '@phosphor-icons/react';
import { type RefObject, useId } from 'react';
import { useTranslation } from 'react-i18next';
import type { ImageSource, SSHProfile } from '../../../bindings/tinkerkit/models';
import { SourceCombobox } from '../SourceCombobox';
import {
  ToolActionButton,
  ToolHeaderField,
  ToolLayoutToolbar,
  toolHeaderControlClassName,
} from '../shared';
import { Badge } from '../ui/badge';
import { Spinner } from '../ui/spinner';
import { ImageSearchField } from './ImageSearchField';
import { sourceDisplayName } from './model';

type ImageManagerToolbarProps = {
  sources: ImageSource[];
  source: ImageSource;
  profiles: SSHProfile[];
  sourceProfileMissing: boolean;
  onSourceChange: (value: string) => void;
  onManageSources: () => void;
  search: string;
  searchRef: RefObject<HTMLInputElement | null>;
  onSearchChange: (value: string) => void;
  actionBlocked: boolean;
  pullStarting: boolean;
  importStarting: boolean;
  busy: 'push' | 'tag' | 'delete' | null;
  isConnecting: boolean;
  onOpenPullDialog: () => void;
  onRunImport: () => void;
  onCancelWatch: () => void;
  onRefresh: () => void;
};

// 镜像管理工具顶部工具栏：来源选择、搜索框与拉取/导入/刷新操作。
export function ImageManagerToolbar({
  sources,
  source,
  profiles,
  sourceProfileMissing,
  onSourceChange,
  onManageSources,
  search,
  searchRef,
  onSearchChange,
  actionBlocked,
  pullStarting,
  importStarting,
  busy,
  isConnecting,
  onOpenPullDialog,
  onRunImport,
  onCancelWatch,
  onRefresh,
}: ImageManagerToolbarProps) {
  const { t } = useTranslation();
  const sourceLabelId = useId();

  return (
    <ToolLayoutToolbar
      left={
        <div className="flex min-w-0 flex-wrap items-end gap-4 max-[700px]:w-full">
          <ToolHeaderField
            label={t('imageManagerTool.source')}
            labelId={sourceLabelId}
            className="max-[700px]:w-full"
          >
            <SourceCombobox
              label={t('imageManagerTool.source')}
              labelId={sourceLabelId}
              className={toolHeaderControlClassName}
              items={sources.map((item) => ({
                value: item.id,
                label: sourceDisplayName(item, t, profiles),
              }))}
              value={source.id}
              onValueChange={(value) => {
                if (value) onSourceChange(value);
              }}
              manage={{ label: t('imageManagerTool.manageSources'), onClick: onManageSources }}
            />
            {sourceProfileMissing ? (
              <Badge variant="destructive">{t('imageManagerTool.sshProfileMissing')}</Badge>
            ) : null}
          </ToolHeaderField>
          <ImageSearchField
            id="image-manager-search"
            inputRef={searchRef}
            label={t('imageManagerTool.search')}
            value={search}
            onSearch={onSearchChange}
            placeholder={t('imageManagerTool.searchPlaceholder')}
          />
        </div>
      }
      right={
        <div className="flex min-w-0 flex-wrap items-center gap-2 max-[700px]:w-full max-[700px]:justify-end">
          <ToolActionButton
            variant="secondary"
            icon={CloudArrowDown}
            label={t('imageManagerTool.pull')}
            disabled={actionBlocked || pullStarting}
            onPress={onOpenPullDialog}
          />
          <ToolActionButton
            variant="secondary"
            label={t('imageManagerTool.importTar')}
            leading={
              importStarting ? (
                <Spinner className="size-3.5" />
              ) : (
                <Package className="size-3.5" weight="regular" aria-hidden />
              )
            }
            disabled={actionBlocked || importStarting}
            onPress={onRunImport}
          />
          {isConnecting ? (
            <ToolActionButton
              variant="secondary"
              solid
              icon={X}
              label={t('common.cancel')}
              onPress={onCancelWatch}
            />
          ) : (
            <ToolActionButton
              variant="secondary"
              solid
              label={t('imageManagerTool.refresh')}
              leading={<ArrowsClockwise className="size-3.5" weight="regular" aria-hidden />}
              disabled={busy !== null || sourceProfileMissing}
              onPress={onRefresh}
            />
          )}
        </div>
      }
    />
  );
}

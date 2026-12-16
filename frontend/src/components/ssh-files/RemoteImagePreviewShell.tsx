import { useContext } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { ToolSlotOverlayContext } from '../../app/tool-slot';
import { Spinner } from '../ui/spinner';

// 懒加载分块拉取期间的占位壳层：与真实预览保持同一固定高度、模糊遮罩与 portal，避免弹窗区域突然空一块。
export function RemoteImagePreviewShell({
  path,
  name,
  onClose,
}: {
  path: string;
  name: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const overlayRoot = useContext(ToolSlotOverlayContext);
  const shell = (
    <section className="pointer-events-auto absolute inset-0 z-20 flex min-h-0 items-center justify-center overflow-hidden p-4">
      <div
        aria-hidden="true"
        className="absolute inset-0 cursor-default bg-black/10 supports-backdrop-filter:backdrop-blur-xs"
        onClick={onClose}
      />
      <div
        role="dialog"
        aria-label={t('sshFilesTool.imagePreviewTitle', { name })}
        className="relative grid h-[min(72vh,720px)] min-h-0 max-h-full w-[min(960px,calc(100%-2rem))] grid-rows-[minmax(0,1fr)_auto] gap-y-2 overflow-hidden rounded-xl border border-border bg-popover pb-4 shadow-md ring-1 ring-foreground/10 animate-in fade-in-0 zoom-in-95 duration-100"
      >
        <div className="min-h-0 min-w-0 p-0.5">
          <div className="flex h-full min-h-0 items-center justify-center overflow-hidden rounded-[calc(var(--radius-xl)-2px)] border border-border bg-card">
            <Spinner />
          </div>
        </div>
        <p className="min-w-0 truncate px-4 font-mono text-xs text-muted-foreground" title={path}>
          {path}
        </p>
      </div>
    </section>
  );
  return overlayRoot ? createPortal(shell, overlayRoot) : shell;
}

import { ArrowClockwise, CaretDown, CaretRight, Check, Star, Trash, X } from '@phosphor-icons/react';
import { useCallback, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollableText } from '../ScrollableText';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '../ui/dropdown-menu';
import { Input } from '../ui/input';
import { ScrollArea } from '../ui/scroll-area';
import { Spinner } from '../ui/spinner';

type BreadcrumbItem = {
  label: string;
  path: string;
};

type SshFilesPathBarProps = {
  sourceID: string;
  sourceUsable: boolean;
  isLoading: boolean;
  searchActive: boolean;
  currentPath: string;
  pathEditing: boolean;
  pathInput: string;
  breadcrumbs: BreadcrumbItem[];
  favoritePaths: string[];
  isCurrentPathFavorite: boolean;
  favoritesSaving: boolean;
  setPathEditing: (editing: boolean) => void;
  setPathInput: (value: string) => void;
  onNavigate: (path: string) => void;
  onOpenFavorite: (path: string) => void;
  onRequestRemoveFavorite: (target: { sourceID: string; path: string }) => void;
  onReload: () => void;
};

/**
 * 远程路径导航栏，包含面包屑、点击进入路径编辑、收藏夹下拉菜单与刷新按钮。
 */
export function SshFilesPathBar({
  sourceID,
  sourceUsable,
  isLoading,
  searchActive,
  currentPath,
  pathEditing,
  pathInput,
  breadcrumbs,
  favoritePaths,
  isCurrentPathFavorite,
  favoritesSaving,
  setPathEditing,
  setPathInput,
  onNavigate,
  onOpenFavorite,
  onRequestRemoveFavorite,
  onReload,
}: SshFilesPathBarProps) {
  const { t } = useTranslation();
  const pathEditInputWrapRef = useRef<HTMLDivElement>(null);
  const pathEditInputRef = useRef<HTMLInputElement>(null);

  const beginPathEditing = useCallback(() => {
    if (!sourceUsable || isLoading) return;
    setPathInput(currentPath);
    setPathEditing(true);
  }, [sourceUsable, isLoading, currentPath, setPathInput, setPathEditing]);

  useEffect(() => {
    if (!pathEditing) return;
    // 监听 pointerdown 而不是 click：打开编辑的是 click，所以这里不会把自己那一下当成点外部。
    const handlePointerDown = (event: PointerEvent) => {
      const wrap = pathEditInputWrapRef.current;
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (wrap?.contains(target)) return;
      setPathInput(currentPath);
      setPathEditing(false);
    };
    document.addEventListener('pointerdown', handlePointerDown);
    return () => document.removeEventListener('pointerdown', handlePointerDown);
  }, [pathEditing, currentPath, setPathInput, setPathEditing]);

  useEffect(() => {
    if (!pathEditing) return;
    // 编辑在 click 之后才打开，此时鼠标的聚焦默认动作已经过去，这里聚焦不会被抹掉。
    const input = pathEditInputRef.current;
    if (!input) return;
    input.focus();
    const end = input.value.length;
    input.setSelectionRange(end, end);
  }, [pathEditing]);

  const handlePathBarClick = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      if (pathEditing) return;
      if (!sourceUsable || isLoading) return;
      const target = event.target;
      if (!(target instanceof Element)) return;
      // 面包屑、工具栏按钮和浮层滚动态的滚动条都有自己的行为。
      if (target.closest('button, a, [role="menuitem"], [role="menu"], .os-scrollbar')) return;
      beginPathEditing();
    },
    [pathEditing, sourceUsable, isLoading, beginPathEditing],
  );

  return (
    <div
      className={`flex min-h-10 min-w-0 shrink-0 items-center gap-1 rounded-md bg-muted/20 px-2 text-xs ${!pathEditing && sourceUsable && !isLoading ? 'cursor-text' : ''}`}
      aria-label={t('sshFilesTool.path')}
      onClick={handlePathBarClick}
    >
      {searchActive ? (
        <Badge variant="secondary" className="flex-none">
          {t('sshFilesTool.searchResults')}
        </Badge>
      ) : null}
      {pathEditing ? (
        <form
          className="flex min-w-0 flex-1 items-center"
          onSubmit={(event) => {
            event.preventDefault();
            onNavigate(pathInput);
          }}
        >
          <div ref={pathEditInputWrapRef} className="relative min-w-0 flex-1">
            <Input
              ref={pathEditInputRef}
              value={pathInput}
              onChange={(event) => setPathInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== 'Escape') return;
                event.preventDefault();
                setPathInput(currentPath);
                setPathEditing(false);
              }}
              disabled={!sourceUsable || isLoading}
              aria-label={t('sshFilesTool.pathInput')}
              className="h-7 w-full min-w-0 border-0 bg-transparent px-1 pr-14 font-mono text-xs shadow-none focus-visible:ring-0"
            />
            <div className="absolute right-1 top-1/2 flex -translate-y-1/2 items-center gap-0.5">
              <Button
                type="submit"
                variant="ghost"
                size="icon-sm"
                className="h-6 w-6 rounded"
                disabled={!sourceUsable || isLoading}
                aria-label={t('sshFilesTool.navigatePath')}
              >
                <Check weight="regular" size={14} />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className="h-6 w-6 rounded"
                disabled={isLoading}
                aria-label={t('common.cancel')}
                onClick={() => {
                  setPathInput(currentPath);
                  setPathEditing(false);
                }}
              >
                <X weight="regular" size={14} />
              </Button>
            </div>
          </div>
        </form>
      ) : (
        <ScrollArea
          className="min-w-0 flex-1 py-1"
          options={{ overflow: { x: 'scroll', y: 'hidden' } }}
        >
          <div className="flex min-h-7 w-full items-center gap-0.5">
            {breadcrumbs.map((crumb, index) => (
              <span key={crumb.path} className="flex items-center whitespace-nowrap">
                <button
                  type="button"
                  className={`cursor-pointer rounded px-1.5 py-1 hover:bg-accent hover:text-foreground ${index === breadcrumbs.length - 1 ? 'font-medium text-foreground' : 'text-muted-foreground'} outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50`}
                  disabled={!sourceUsable || isLoading}
                  aria-current={index === breadcrumbs.length - 1 ? 'page' : undefined}
                  onClick={() => onNavigate(crumb.path)}
                >
                  {crumb.label}
                </button>
                {index < breadcrumbs.length - 1 ? (
                  <CaretRight
                    size={12}
                    className="mx-0.5 shrink-0 text-muted-foreground/50"
                  />
                ) : null}
              </span>
            ))}
          </div>
        </ScrollArea>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              variant={isCurrentPathFavorite ? 'secondary' : 'ghost'}
              size="sm"
              className="h-7 flex-none cursor-pointer px-2 text-[11px]"
              disabled={!sourceUsable || isLoading || favoritesSaving}
              aria-label={t('sshFilesTool.favorites')}
            />
          }
        >
          {favoritesSaving ? (
            <Spinner className="size-3" />
          ) : (
            <Star
              size={14}
              weight={isCurrentPathFavorite ? 'fill' : 'regular'}
              aria-hidden="true"
            />
          )}
          <span>{t('sshFilesTool.favorites')}</span>
          <CaretDown weight="regular" data-icon="inline-end" aria-hidden="true" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-72 max-w-[calc(100vw-32px)]">
          <DropdownMenuGroup>
            <DropdownMenuLabel>{t('sshFilesTool.favorites')}</DropdownMenuLabel>
            {favoritePaths.length ? (
              favoritePaths.map((favoritePath) => (
                <div
                  key={favoritePath}
                  className="group/favorite relative rounded-md hover:bg-accent hover:text-accent-foreground focus-within:bg-accent focus-within:text-accent-foreground"
                >
                  <DropdownMenuItem
                    className="pr-8"
                    onClick={() => onOpenFavorite(favoritePath)}
                  >
                    <Star size={14} weight="regular" aria-hidden="true" />
                    <ScrollableText text={favoritePath} />
                  </DropdownMenuItem>
                  <div className="pointer-events-none absolute inset-y-0 right-0 flex items-center rounded-r-md bg-linear-to-r from-transparent via-popover to-popover pl-6 pr-1 opacity-0 group-hover/favorite:via-accent group-hover/favorite:to-accent group-hover/favorite:opacity-100 group-focus-within/favorite:via-accent group-focus-within/favorite:to-accent group-focus-within/favorite:opacity-100 [@media(pointer:coarse)]:opacity-100">
                    <DropdownMenuItem
                      render={<Button variant="ghost" size="icon-xs" />}
                      className="group/favorite-remove pointer-events-auto"
                      closeOnClick={false}
                      disabled={favoritesSaving}
                      aria-label={`${t('sshFilesTool.removeFavoritePath')} ${favoritePath}`}
                      title={t('sshFilesTool.removeFavoritePath')}
                      onClick={() =>
                        onRequestRemoveFavorite({ sourceID, path: favoritePath })
                      }
                    >
                      <Trash
                        weight="regular"
                        size={14}
                        className="opacity-60 group-hover/favorite-remove:opacity-80 group-focus-visible/favorite-remove:opacity-80"
                        aria-hidden="true"
                      />
                    </DropdownMenuItem>
                  </div>
                </div>
              ))
            ) : (
              <DropdownMenuItem disabled>{t('sshFilesTool.noFavorites')}</DropdownMenuItem>
            )}
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      <Button
        variant="ghost"
        size="icon-sm"
        className="h-7 w-7 flex-none cursor-pointer"
        disabled={!sourceUsable || isLoading}
        onClick={onReload}
        aria-label={t('sshFilesTool.refresh')}
      >
        <ArrowClockwise weight="regular" size={14} />
      </Button>
    </div>
  );
}

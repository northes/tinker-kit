import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { GetRemoteFileEntry, SaveFileSources } from '../../../bindings/tinkerkit/fileservice';
import type { RemoteFileEntry } from '../../../bindings/tinkerkit/models';
import { toast } from '../ui/toast';
import {
  errorMessage,
  isPreviewableImageFile,
  isRemotePathNotFound,
  normalizeRemotePath,
  type ManagedFileSource,
  type MissingFavoritePath,
} from './model';

type UseSshFileFavoritesOptions = {
  sourceID: string;
  activeSourceProfileID: string;
  profileListingKey: string;
  sourceUsable: boolean;
  source: ManagedFileSource | null | undefined;
  sources: ManagedFileSource[];
  setSources: (sources: ManagedFileSource[]) => void;
  currentPath: string;
  favoritePaths: string[];
  navigate: (path: string, mode?: 'normal' | 'favorite') => void;
  setMissingFavoritePath: (value: MissingFavoritePath | null) => void;
  onOpenImagePreview: (entry: Pick<RemoteFileEntry, 'path' | 'name' | 'size'>) => void;
  onOpenTextEditor: (entry: RemoteFileEntry, fallback?: 'download' | 'favorite') => void;
};

/**
 * 管理收藏路径的打开、增删与失效提示确认状态。
 */
export function useSshFileFavorites({
  sourceID,
  activeSourceProfileID,
  profileListingKey,
  sourceUsable,
  source,
  sources,
  setSources,
  currentPath,
  favoritePaths,
  navigate,
  setMissingFavoritePath,
  onOpenImagePreview,
  onOpenTextEditor,
}: UseSshFileFavoritesOptions) {
  const { t } = useTranslation();
  const [favoritesSaving, setFavoritesSaving] = useState(false);
  const [pendingFavoriteRemoval, setPendingFavoriteRemoval] = useState<{
    sourceID: string;
    path: string;
  } | null>(null);
  const favoriteRequestRef = useRef<ReturnType<typeof GetRemoteFileEntry> | null>(null);

  const cancelFavoriteRequest = useCallback(() => {
    favoriteRequestRef.current?.cancel();
    favoriteRequestRef.current = null;
  }, []);

  useEffect(
    () => () => {
      cancelFavoriteRequest();
    },
    [sourceID, activeSourceProfileID, profileListingKey, cancelFavoriteRequest],
  );

  const openFavorite = async (path: string) => {
    if (!sourceUsable) return;
    cancelFavoriteRequest();
    const request = GetRemoteFileEntry(sourceID, path);
    favoriteRequestRef.current = request;
    try {
      const entry = await request;
      if (favoriteRequestRef.current !== request) return;
      if (entry.isDir) navigate(path, 'favorite');
      else if (!entry.isSymlink && isPreviewableImageFile(entry.path)) onOpenImagePreview(entry);
      else if (!entry.isSymlink) onOpenTextEditor(entry, 'favorite');
      else toast.add({ title: t('sshFilesTool.favoriteFileNotEditable'), type: 'error' });
    } catch (reason) {
      if (favoriteRequestRef.current !== request) return;
      if (isRemotePathNotFound(reason)) {
        setMissingFavoritePath({ sourceID, path, previousPath: currentPath });
      } else {
        toast.add({
          title: t('sshFilesTool.favoriteOpenFailed'),
          description: errorMessage(reason),
          type: 'error',
        });
      }
    } finally {
      if (favoriteRequestRef.current === request) favoriteRequestRef.current = null;
    }
  };

  const toggleFavorite = async (pathValue = currentPath, isFile = false) => {
    if (!sourceUsable || !source || favoritesSaving) return;
    const normalizedPath = normalizeRemotePath(pathValue);
    const isFavorite = favoritePaths.includes(normalizedPath);
    const isCurrentPath = normalizedPath === currentPath;
    const nextFavoritePaths = isFavorite
      ? favoritePaths.filter((favoritePath) => favoritePath !== normalizedPath)
      : [...favoritePaths, normalizedPath];
    const nextSources = sources.map((item) =>
      item.id === sourceID ? { ...item, favoritePaths: nextFavoritePaths } : item,
    );
    setFavoritesSaving(true);
    try {
      await SaveFileSources(nextSources);
      setSources(nextSources);
      toast.add({
        title: t(
          isFile
            ? isFavorite
              ? 'sshFilesTool.favoriteFileRemoved'
              : 'sshFilesTool.favoriteFileAdded'
            : isCurrentPath
              ? isFavorite
                ? 'sshFilesTool.favoriteRemoved'
                : 'sshFilesTool.favoriteAdded'
              : isFavorite
                ? 'sshFilesTool.favoritePathRemoved'
                : 'sshFilesTool.favoritePathAdded',
        ),
        type: 'success',
      });
    } catch (reason) {
      toast.add({
        title: t('sshFilesTool.favoriteSaveFailed'),
        description: errorMessage(reason),
        type: 'error',
      });
    } finally {
      setFavoritesSaving(false);
    }
  };

  const removeFavoritePath = async (
    pending: { sourceID: string; path: string; previousPath?: string } | null,
  ) => {
    if (!pending || favoritesSaving) return;
    const targetSource = sources.find((item) => item.id === pending.sourceID);
    if (!targetSource) {
      setMissingFavoritePath(null);
      setPendingFavoriteRemoval(null);
      return;
    }
    const currentFavoritePaths = targetSource.favoritePaths ?? [];
    const nextFavoritePaths = currentFavoritePaths.filter(
      (pathValue) => pathValue !== pending.path,
    );
    if (nextFavoritePaths.length === currentFavoritePaths.length) {
      setMissingFavoritePath(null);
      setPendingFavoriteRemoval(null);
      return;
    }
    const nextSources = sources.map((item) =>
      item.id === pending.sourceID ? { ...item, favoritePaths: nextFavoritePaths } : item,
    );
    setFavoritesSaving(true);
    try {
      await SaveFileSources(nextSources);
      setSources(nextSources);
      setMissingFavoritePath(null);
      setPendingFavoriteRemoval(null);
      if (
        sourceID === pending.sourceID &&
        pending.previousPath !== undefined &&
        pending.previousPath !== pending.path
      ) {
        navigate(pending.previousPath);
      }
      toast.add({ title: t('sshFilesTool.favoritePathRemoved'), type: 'success' });
    } catch (reason) {
      toast.add({
        title: t('sshFilesTool.favoritePathRemoveFailed'),
        description: errorMessage(reason),
        type: 'error',
      });
    } finally {
      setFavoritesSaving(false);
    }
  };

  return {
    favoritesSaving,
    pendingFavoriteRemoval,
    setPendingFavoriteRemoval,
    cancelFavoriteRequest,
    openFavorite,
    toggleFavorite,
    removeFavoritePath,
  };
}

import { Suspense, useMemo, useRef } from 'react';
import type { Config as Settings } from '../bindings/tinkerkit/models';
import { CommandPalette } from './app/CommandPalette';
import { RenameWorkspaceTabDialog, SSHHostKeyDialog } from './app/ShellDialogs';
import { ToolSlot } from './app/tool-slot';
import { useAppSettings } from './app/useAppSettings';
import { useAppShellEvents } from './app/useAppShellEvents';
import { useCommandPalette } from './app/useCommandPalette';
import { useWorkspaceTabs } from './app/useWorkspaceTabs';
import { WorkspaceContentBoundaryProvider } from './app/workspace-content-boundary';
import { WorkspaceTabBar } from './app/WorkspaceTabBar';
import { WorkspaceTabBody } from './app/WorkspaceTabBody';
import { WorkspaceTabTitleContext } from './app/workspace-tab-title';
import { parseTabCloseButton, tabOrdinalLabel } from './app/workspace-tabs';
import { ToolFreshFocusContext } from './components/shared';
import { TaskCenter } from './components/TaskCenter';
import { Toaster } from './components/ui/toast';
import UpdatePill from './components/UpdatePill';

function toolSlotClass(active: boolean) {
  return active
    ? 'tool-slot workspace-tool-slot-active relative isolate z-10 h-full min-h-0 overflow-hidden'
    : 'tool-slot is-hidden absolute inset-0 isolate z-0 h-full min-h-0 overflow-hidden pointer-events-none';
}

function AppShell() {
  const onTabsClosedRef = useRef<(ids: readonly string[]) => void>(() => {});
  const checkForUpdatesRef = useRef<() => void>(() => {});

  const {
    settings,
    setSettings,
    settingsRef,
    theme,
    setSettingsWithThemeTransition,
    flushSettingsSave,
    saveImageManagerSettings,
    enabledToolIds,
    enabledToolSet,
    enabledTools,
    onJsonAutoFormatChange,
    onTimeSaveResults,
    onTimeWeekStartChange,
    onNtpServersChange,
    onTextAlwaysShowSearchChange,
    onTextGeneratorSourcesChange,
    onServiceLogHighlightChange,
    onServiceLogCollapseLinesChange,
    onSettingsConfigReplaced,
  } = useAppSettings();

  const {
    workspaceElRef,
    workspace,
    workspaceStateRef,
    currentTab,
    routePage,
    tabHostNames,
    reporterForTab,
    diffSourceReporterForTab,
    diffCandidates,
    diffSourceIds,
    fillActiveDiffFromTab,
    freshToolTabIdsRef,
    sshLocate,
    locateSshUploadTarget,
    toolTabCounts,
    setRenameTabId,
    renamingTab,
    renamingBaseName,
    openBlankTabSession,
    openTool,
    openSettingsTab,
    focusTab,
    closeWorkspaceTab,
    closeOtherWorkspaceTabs,
    toggleWorkspaceTabPin,
    reorderWorkspaceTab,
    requestRenameWorkspaceTab,
    submitRenameWorkspaceTab,
    closeCurrentTab,
    closeToolTabs,
    cycleWorkspaceTabs,
    deliver,
    clearDelivered,
    pendingFor,
  } = useWorkspaceTabs({
    getTabCloseActivation: () => settingsRef.current.tabCloseActivation,
    onTabsClosedRef,
  });

  const {
    paletteOpen,
    togglePalette,
    closePalette,
    romanize,
    indexed,
    settingsCommandRequest,
    onSettingsCommandRequestHandled,
    run,
  } = useCommandPalette({
    currentTab,
    workspaceStateRef,
    enabledToolIds,
    enabledToolSet,
    settings,
    setSettings,
    setSettingsWithThemeTransition,
    openBlankTabSession,
    openSettingsTab,
    openTool,
    deliver,
    clearDelivered,
    checkForUpdates: () => checkForUpdatesRef.current(),
  });

  const { sshHostKeyPrompt, respondSSHHostKeyPrompt, checkForUpdates } = useAppShellEvents({
    settingsRef,
    workspaceStateRef,
    onTabsClosedRef,
    openBlankTabSession,
    openTool,
    openSettingsTab,
    closeCurrentTab,
    cycleWorkspaceTabs,
    deliver,
    paletteOpen,
    togglePalette,
    closePalette,
  });
  checkForUpdatesRef.current = checkForUpdates;

  const emptyDiffCandidates = useMemo<{ id: string; label: string }[]>(() => [], []);
  const emptyTimeList = useMemo<string[]>(() => [], []);
  const emptyTextGenSources = useMemo<NonNullable<Settings['textGeneratorSources']>>(() => [], []);

  const tabBar = (
    <WorkspaceTabBar
      tabs={workspace.tabs}
      tabHostNames={tabHostNames}
      activeId={workspace.activeId}
      showIcons={settings.showTabIcons === true}
      fitToContent={settings.tabWidthMode === 'auto'}
      closeButton={parseTabCloseButton(settings.tabCloseButton)}
      diffSourceIds={diffSourceIds}
      onCompareContent={fillActiveDiffFromTab}
      onActivate={focusTab}
      onClose={closeWorkspaceTab}
      onCloseOthers={closeOtherWorkspaceTabs}
      onTogglePin={toggleWorkspaceTabPin}
      onReorder={reorderWorkspaceTab}
      onRename={requestRenameWorkspaceTab}
      onNewTab={openBlankTabSession}
    />
  );

  return (
    <>
      <Toaster timeout={2000} />
      <TaskCenter
        settings={settings}
        onSettingsChange={(patch) => setSettings((current) => ({ ...current, ...patch }))}
        onLocateFileTarget={locateSshUploadTarget}
      />
      <div
        className="app-shell relative grid h-dvh grid-rows-[var(--app-titlebar-height)_minmax(0,1fr)] [--wails-draggable:drag]"
        data-wails-drag
      >
        <header
          className="app-titlebar relative z-[2] flex h-full min-w-0 cursor-default items-center pl-(--workspace-traffic-inset) [--wails-draggable:drag]"
          data-wails-drag
        >
          {tabBar}
          <div className="flex min-w-0 items-center pr-3 [&>*]:max-w-full">
            <UpdatePill />
          </div>
        </header>
        {/* 左、右、底 8px 缝在边框上，不设 no-drag，才能拖窗口。 */}
        <div className="window-frame relative z-[1] min-h-0 min-w-0">
          <main
            className="workspace relative h-full min-h-0 w-full overflow-hidden rounded-xl [--wails-draggable:no-drag]"
            ref={workspaceElRef}
          >
            <WorkspaceContentBoundaryProvider boundaryRef={workspaceElRef}>
              {workspace.tabs.map((tab) => {
                const needsFullSettings =
                  tab.kind === 'settings' || tab.toolId === 'image-manager';
                const compareReporter =
                  tab.toolId === 'json' || tab.toolId === 'text' || tab.toolId === 'ssh-files'
                    ? diffSourceReporterForTab(tab.id)
                    : undefined;
                return (
                  <ToolSlot key={tab.id} className={toolSlotClass(tab.id === workspace.activeId)}>
                    <WorkspaceTabTitleContext.Provider value={reporterForTab(tab.id)}>
                      <ToolFreshFocusContext.Provider
                        value={freshToolTabIdsRef.current.has(tab.id)}
                      >
                        <Suspense fallback={null}>
                          <WorkspaceTabBody
                            tab={tab}
                            active={tab.id === workspace.activeId}
                            pending={pendingFor(tab.id)}
                            theme={theme}
                            enabledTools={enabledTools}
                            romanize={romanize}
                            diffCandidates={
                              tab.toolId === 'diff' ? diffCandidates : emptyDiffCandidates
                            }
                            sshLocate={
                              tab.toolId === 'ssh-files' && sshLocate?.tabId === tab.id
                                ? sshLocate.locate
                                : null
                            }
                            compareSourceReporter={compareReporter}
                            jsonAutoFormatOnFill={settings.jsonAutoFormatOnFill !== false}
                            timeResultOrder={settings.timeResultOrder ?? emptyTimeList}
                            timeHiddenResults={settings.hiddenTimeResults ?? emptyTimeList}
                            timeWeekStart={
                              settings.timeWeekStart === 'sunday' ? 'sunday' : 'monday'
                            }
                            ntpServers={settings.ntpServers ?? emptyTimeList}
                            textAlwaysShowSearch={settings.textAlwaysShowSearch === true}
                            textGeneratorSources={
                              settings.textGeneratorSources ?? emptyTextGenSources
                            }
                            serviceLogHighlightLevels={settings.serviceLogHighlightLevels}
                            serviceLogCollapseLines={settings.serviceLogCollapseLines}
                            taskNotificationMode={settings.taskNotificationMode}
                            fullSettings={needsFullSettings ? settings : undefined}
                            toolTabCounts={tab.kind === 'settings' ? toolTabCounts : undefined}
                            settingsCommandRequest={
                              tab.kind === 'settings' ? settingsCommandRequest : undefined
                            }
                            onSelectTool={openTool}
                            onOpenSettings={openSettingsTab}
                            onClearPending={clearDelivered}
                            onCompareContent={fillActiveDiffFromTab}
                            onJsonAutoFormatChange={onJsonAutoFormatChange}
                            onTimeSaveResults={onTimeSaveResults}
                            onTimeWeekStartChange={onTimeWeekStartChange}
                            onNtpServersChange={onNtpServersChange}
                            onTextAlwaysShowSearchChange={onTextAlwaysShowSearchChange}
                            onTextGeneratorSourcesChange={onTextGeneratorSourcesChange}
                            onImageManagerSettingsChange={saveImageManagerSettings}
                            onServiceLogHighlightChange={onServiceLogHighlightChange}
                            onServiceLogCollapseLinesChange={onServiceLogCollapseLinesChange}
                            onSettingsChange={setSettings}
                            onThemeModeChange={setSettingsWithThemeTransition}
                            onConfigReplaced={onSettingsConfigReplaced}
                            onCloseToolTabs={closeToolTabs}
                            onSettingsCommandRequestHandled={onSettingsCommandRequestHandled}
                            flushSettingsSave={flushSettingsSave}
                          />
                        </Suspense>
                      </ToolFreshFocusContext.Provider>
                    </WorkspaceTabTitleContext.Provider>
                  </ToolSlot>
                );
              })}
            </WorkspaceContentBoundaryProvider>
          </main>
        </div>
      </div>
      <CommandPalette
        open={paletteOpen}
        onClose={closePalette}
        indexed={indexed}
        run={run}
        page={routePage ?? 'settings'}
      />
      {renamingTab ? (
        <RenameWorkspaceTabDialog
          key={renamingTab.id}
          initialTitle={renamingTab.customTitle ?? ''}
          placeholder={tabOrdinalLabel(renamingBaseName, renamingTab.ordinal)}
          onSubmit={submitRenameWorkspaceTab}
          onClose={() => setRenameTabId(null)}
        />
      ) : null}
      <SSHHostKeyDialog prompt={sshHostKeyPrompt} onRespond={respondSSHHostKeyPrompt} />
    </>
  );
}

export default AppShell;

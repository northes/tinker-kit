package main

import (
	"context"
	"embed"
	"encoding/json"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/events"
	"github.com/wailsapp/wails/v3/pkg/services/dock"
	"github.com/wailsapp/wails/v3/pkg/services/notifications"
	"github.com/wailsapp/wails/v3/pkg/updater"
	githubprovider "github.com/wailsapp/wails/v3/pkg/updater/providers/github"
)

//go:embed all:frontend/dist
var assets embed.FS

//go:embed assets/tray/*.png
var trayAssets embed.FS

type windowState struct {
	X int `json:"x"`
	Y int `json:"y"`
	W int `json:"w"`
	H int `json:"h"`
}

func windowStatePath() string {
	return filepath.Join(appDataDir(), "window-state.json")
}

func loadWindowState() *windowState {
	b, err := os.ReadFile(windowStatePath())
	if err != nil {
		return nil
	}
	var s windowState
	if err := json.Unmarshal(b, &s); err != nil || s.W <= 0 || s.H <= 0 {
		return nil
	}
	return &s
}

func saveWindowState(s *windowState) {
	b, err := json.Marshal(s)
	if err != nil {
		return
	}
	p := windowStatePath()
	if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
		return
	}
	_ = os.WriteFile(p, b, 0o600)
}

const appName = "TinkerKit"

var currentVersion = "0.0.0"

func matchGitHubUpdateAsset(req updater.CheckRequest, assets []githubprovider.ReleaseAsset) int {
	if !strings.EqualFold(req.Platform, "darwin") {
		return -1
	}
	for i, asset := range assets {
		if strings.HasSuffix(strings.ToLower(asset.Name), "-darwin-universal.zip") {
			return i
		}
	}
	return -1
}

func main() {
	log.SetFlags(log.LstdFlags | log.Lmicroseconds)
	log.Printf("[startup] TinkerKit starting on %s/%s", runtime.GOOS, runtime.GOARCH)
	saved := loadWindowState()
	width, height := 1100, 700
	x, y := 0, 0
	if saved != nil {
		width, height = saved.W, saved.H
		x, y = saved.X, saved.Y
	}

	cfgService := NewConfigService()
	sshProfileService := NewSSHProfileService(cfgService)
	logService := NewLogService()
	systemInfoService := NewSystemInfoService()
	updateService := NewUpdateService(currentVersion)
	fileService := NewFileService(cfgService)
	imageService := NewImageService(cfgService)
	audioConvertService := NewAudioConvertService()
	taskScheduler := newTaskScheduler(cfgService.Get().TaskConcurrency)
	fileService.setTaskScheduler(taskScheduler)
	imageService.setTaskScheduler(taskScheduler)
	cfgService.setOnChange(func(cfg Config) { taskScheduler.SetLimit(cfg.TaskConcurrency) })
	notificationService := notifications.New()
	taskNotificationService := &taskNotificationService{service: notificationService}
	serviceManagerService := NewServiceManagerService(cfgService)
	portService := NewPortService(cfgService)
	jsonPipelineService := NewJSONPipelineService()
	realTimeService := NewRealTimeService()
	networkTestService := NewNetworkTestService(cfgService)
	dockService := dock.New()
	var isQuitting atomic.Bool
	// 静态资源路由：/audio-preview/ 由试听服务输出，其余路径落回内嵌前端产物。
	assetHandler := application.AssetFileServerFS(assets)
	assetMux := http.NewServeMux()
	assetMux.HandleFunc(audioPreviewURLPrefix, audioConvertService.serveAudioPreview)
	assetMux.Handle("/", assetHandler)
	app := application.New(application.Options{
		Name:        appName,
		Description: "Local-first developer utility launcher",
		Assets: application.AssetOptions{
			Handler: assetMux,
		},
		Services: []application.Service{
			application.NewService(cfgService),
			application.NewService(sshProfileService),
			application.NewService(logService),
			application.NewService(systemInfoService),
			application.NewService(updateService),
			application.NewService(fileService),
			application.NewService(imageService),
			application.NewService(audioConvertService),
			application.NewService(serviceManagerService),
			application.NewService(portService),
			application.NewService(jsonPipelineService),
			application.NewService(realTimeService),
			application.NewService(networkTestService),
			application.NewService(dockService),
			application.NewService(taskNotificationService),
			application.NewService(NewWindowAppearanceService()),
		},
		Mac: application.MacOptions{
			ActivationPolicy: application.ActivationPolicyRegular,
		},
	})
	imageService.setEventEmitter(func(name string, data any) {
		_ = app.Event.Emit(name, data)
	})
	serviceManagerService.setEventEmitter(func(name string, data any) {
		_ = app.Event.Emit(name, data)
	})
	jsonPipelineService.setEventEmitter(func(name string, data any) {
		_ = app.Event.Emit(name, data)
	})
	networkTestService.setEventEmitter(func(name string, data any) {
		_ = app.Event.Emit(name, data)
	})
	serviceManagerService.start()
	fileService.setEventEmitter(func(name string, data any) {
		_ = app.Event.Emit(name, data)
	})

	gh, err := githubprovider.New(githubprovider.Config{
		Repository:    "northes/tinker-kit",
		ChecksumAsset: "SHA256SUMS",
		AssetMatcher:  matchGitHubUpdateAsset,
	})
	if err != nil {
		log.Fatal(err)
	}
	if err := app.Updater.Init(updater.Config{
		CurrentVersion: currentVersion,
		Providers:      []updater.Provider{gh},
		// 无窗口 headless 模式：更新流程完全由主窗口前端药丸驱动，
		// 事件经 app.Event 广播到主窗口，不再创建独立的更新窗口。
		Window: updater.WindowNone,
	}); err != nil {
		log.Fatal(err)
	}
	updateService.start(app.Updater, cfgService.Get().AutoCheckUpdates)
	app.OnShutdown(updateService.stopScheduler)
	app.OnShutdown(fileService.shutdown)
	app.OnShutdown(imageService.shutdown)
	app.OnShutdown(serviceManagerService.shutdown)
	app.OnShutdown(portService.shutdown)
	app.OnShutdown(jsonPipelineService.shutdown)
	app.OnShutdown(networkTestService.shutdown)
	// 试听临时文件随应用退出清理，避免在系统临时目录残留。
	app.OnShutdown(func() { _ = audioConvertService.ReleasePreviews(context.Background()) })

	startupCfg := cfgService.Get()
	startupDark := windowChromeDark(startupCfg)
	appearance := application.NSAppearanceNameDarkAqua
	if !startupDark {
		appearance = application.NSAppearanceNameAqua
	}
	window := app.Window.NewWithOptions(application.WebviewWindowOptions{
		Name:            appName,
		Title:           appName,
		Width:           width,
		Height:          height,
		X:               x,
		Y:               y,
		InitialPosition: application.WindowXY,
		MinWidth:        640,
		MinHeight:       440,
		DisableResize:   false,
		EnableFileDrop:  true,
		DevToolsEnabled: devToolsEnabled,
		// 27,27,27 与 235,235,235 必须和 globals.css 的 --chrome 一致：深色 oklch(0.22 0 0)，浅色 oklch(0.94 0 0)。
		// 创建时保持不透明，盖住 webview 首帧之前的空窗。透明度由 CSS 承担。
		BackgroundColour: initialBackgroundColour(startupCfg),
		URL:              "/",
		Mac: application.MacWindow{
			Appearance: appearance,
			Backdrop:   application.MacBackdropTranslucent,
			// TitleBar: application.MacTitleBar{
			// 	AppearsTransparent: true,
			// 	Hide:               false,
			// 	HideTitle:          true,
			// 	FullSizeContent:    false,
			// },
			TitleBar: application.MacTitleBarHiddenInset,
			WebviewPreferences: application.MacWebviewPreferences{
				AllowsBackForwardNavigationGestures: application.Disabled,
			},
		},
	})
	window.OnWindowEvent(events.Common.WindowFilesDropped, func(event *application.WindowEvent) {
		_ = app.Event.Emit("files-dropped", map[string]any{
			"files":   event.Context().DroppedFiles(),
			"details": event.Context().DropTargetDetails(),
		})
	})
	log.Printf("[startup] window created; WebKit back-forward gestures disabled")
	window.OnWindowEvent(events.Common.WindowRuntimeReady, func(_ *application.WindowEvent) {
		configureLocalInspector(window)
	})
	// 钩子在显示窗口的监听器之前同步执行，模糊开关关着时不会先闪一帧毛玻璃。
	window.RegisterHook(events.Mac.WebViewDidFinishNavigation, func(*application.WindowEvent) {
		if runtime.GOOS != "darwin" {
			return
		}
		cfg := cfgService.Get()
		applyWindowEffect(window.NativeWindow(), windowChromeDark(cfg), cfg.WindowBlur, cfg.WindowOpacity)
		alignWindowButtons(window.NativeWindow())
	})
	window.Show()
	alignWindowButtons(window.NativeWindow())
	alignCtx, cancelAlign := context.WithCancel(context.Background())
	app.OnShutdown(cancelAlign)
	go func() {
		select {
		case <-alignCtx.Done():
			return
		case <-time.After(300 * time.Millisecond):
			alignWindowButtons(window.NativeWindow())
		}
	}()
	updateService.setBeforeRestart(func() {
		// 更新重启走真实退出，避免 WindowClosing 钩子把它当成隐藏到托盘。
		isQuitting.Store(true)
	})

	var boundsMu sync.Mutex
	var saveTimer *time.Timer
	persistBounds := func() {
		x, y := window.Position()
		w, h := window.Size()
		boundsMu.Lock()
		saved = &windowState{X: x, Y: y, W: w, H: h}
		if saveTimer != nil {
			saveTimer.Stop()
		}
		saveTimer = time.AfterFunc(400*time.Millisecond, func() {
			boundsMu.Lock()
			state := saved
			boundsMu.Unlock()
			if state != nil {
				saveWindowState(state)
			}
		})
		boundsMu.Unlock()
	}
	flushBounds := func() {
		boundsMu.Lock()
		if saveTimer != nil {
			saveTimer.Stop()
			saveTimer = nil
		}
		state := saved
		boundsMu.Unlock()
		if state != nil {
			saveWindowState(state)
		}
	}
	window.RegisterHook(events.Common.WindowDidMove, func(*application.WindowEvent) { persistBounds() })
	window.RegisterHook(events.Common.WindowDidResize, func(*application.WindowEvent) {
		persistBounds()
		// 系统会在拉伸窗口时把红绿灯放回标题栏视图的默认位置。
		alignWindowButtons(window.NativeWindow())
	})
	app.OnShutdown(flushBounds)

	en := cfgService.Get().Language == "en-US"
	tray := app.SystemTray.New()
	if en {
		tray.SetTooltip("TinkerKit — local dev tools")
	} else {
		tray.SetTooltip("TinkerKit — 本地开发工具")
	}
	macTrayIcon, err := trayAssets.ReadFile("assets/tray/tray-mac-template.png")
	if err != nil {
		log.Fatal(err)
	}
	trayLight, err := trayAssets.ReadFile("assets/tray/tray-light.png")
	if err != nil {
		log.Fatal(err)
	}
	if runtime.GOOS == "darwin" {
		tray.SetTemplateIcon(macTrayIcon)
	} else {
		tray.SetIcon(trayLight)
	}
	showFromTray := func() {
		if runtime.GOOS == "darwin" {
			go dockService.ShowAppIcon()
		}
		// 临时提升窗口层级，确保从托盘菜单唤回时能越过当前前台窗口；
		// 聚焦后恢复普通层级，避免 TinkerKit 变成永久置顶窗口。
		window.SetAlwaysOnTop(true)
		window.Show()
		window.Focus()
		window.SetAlwaysOnTop(false)
	}
	quit := func() {
		isQuitting.Store(true)
		app.Quit()
	}
	analyzeClipboard := func() {
		text, _ := app.Clipboard.Text()
		app.Event.Emit("tray:analyze", text)
		showFromTray()
	}

	menu := app.Menu.New()
	if en {
		menu.Add("Open TinkerKit").OnClick(func(_ *application.Context) { showFromTray() })
		menu.Add("Settings").OnClick(func(_ *application.Context) {
			showFromTray()
			app.Event.Emit("navigate", "settings")
		})
		menu.AddSeparator()
		menu.Add("Quit").OnClick(func(_ *application.Context) { quit() })
	} else {
		menu.Add("打开 TinkerKit").OnClick(func(_ *application.Context) { showFromTray() })
		menu.Add("设置").OnClick(func(_ *application.Context) {
			showFromTray()
			app.Event.Emit("navigate", "settings")
		})
		menu.AddSeparator()
		menu.Add("退出").OnClick(func(_ *application.Context) { quit() })
	}
	tray.SetMenu(menu)
	trayLanguage := cfgService.Get().Language
	var trayLanguageMu sync.Mutex
	cfgService.setOnChange(func(cfg Config) {
		trayLanguageMu.Lock()
		if cfg.Language == trayLanguage {
			trayLanguageMu.Unlock()
			return
		}
		trayLanguage = cfg.Language
		trayLanguageMu.Unlock()
		languageMenu := app.Menu.New()
		if cfg.Language == "en-US" {
			tray.SetTooltip("TinkerKit — local dev tools")
			languageMenu.Add("Open TinkerKit").OnClick(func(_ *application.Context) { showFromTray() })
			languageMenu.Add("Settings").OnClick(func(_ *application.Context) {
				showFromTray()
				app.Event.Emit("navigate", "settings")
			})
			languageMenu.AddSeparator()
			languageMenu.Add("Quit").OnClick(func(_ *application.Context) { quit() })
		} else {
			tray.SetTooltip("TinkerKit — 本地开发工具")
			languageMenu.Add("打开 TinkerKit").OnClick(func(_ *application.Context) { showFromTray() })
			languageMenu.Add("设置").OnClick(func(_ *application.Context) {
				showFromTray()
				app.Event.Emit("navigate", "settings")
			})
			languageMenu.AddSeparator()
			languageMenu.Add("退出").OnClick(func(_ *application.Context) { quit() })
		}
		tray.SetMenu(languageMenu)
	})
	// 左键唤回窗口；右键在开启托盘识别时分析剪贴板，关闭识别时展开菜单。
	tray.OnClick(func() { showFromTray() })
	tray.OnRightClick(func() {
		if cfgService.Get().TrayMatchEnabled {
			analyzeClipboard()
			return
		}
		tray.OpenMenu()
	})

	// 默认应用菜单把 Cmd+R 绑定为 Reload，会在 WebView 之前拦截按键；
	// 重建 View 菜单去掉 Reload，让快捷键交给前端（编辑器搜索），Cmd+Shift+R 仍可强制重载。
	appMenu := app.Menu.New()
	if runtime.GOOS == "darwin" {
		tinkerKitMenu := appMenu.AddSubmenu(appName)
		var localizedItems []struct {
			item *application.MenuItem
			zh   string
			en   string
		}
		addLocalized := func(item *application.MenuItem, zh, en string) {
			tinkerKitMenu.Append(application.NewMenuFromItems(item))
			localizedItems = append(localizedItems, struct {
				item *application.MenuItem
				zh   string
				en   string
			}{item, zh, en})
		}
		addLocalized(application.NewRole(application.About), "关于 TinkerKit", "About TinkerKit")
		tinkerKitMenu.AddSeparator()
		addLocalized(application.NewMenuItem("设置").OnClick(func(_ *application.Context) {
			showFromTray()
			app.Event.Emit("navigate", "settings")
		}), "设置", "Settings")
		addLocalized(application.NewMenuItem("检查更新").OnClick(func(_ *application.Context) {
			showFromTray()
			app.Event.Emit("check-updates")
		}), "检查更新", "Check for Updates")
		tinkerKitMenu.AddSeparator()
		addLocalized(application.NewRole(application.ServicesMenu), "服务", "Services")
		tinkerKitMenu.AddSeparator()
		addLocalized(application.NewRole(application.Hide), "隐藏 TinkerKit", "Hide TinkerKit")
		addLocalized(application.NewRole(application.HideOthers), "隐藏其他", "Hide Others")
		addLocalized(application.NewRole(application.ShowAll), "显示全部", "Show All")
		tinkerKitMenu.AddSeparator()
		addLocalized(application.NewRole(application.Quit).OnClick(func(_ *application.Context) {
			quit()
		}), "退出 TinkerKit", "Quit TinkerKit")
		updateMenuLanguage := func(cfg Config) {
			for _, entry := range localizedItems {
				label := entry.zh
				if cfg.Language == "en-US" {
					label = entry.en
				}
				entry.item.SetLabel(label)
			}
		}
		updateMenuLanguage(cfgService.Get())
		cfgService.setOnChange(updateMenuLanguage)
	}
	appMenu.AddRole(application.FileMenu)
	appMenu.AddRole(application.EditMenu)
	viewMenu := appMenu.AddSubmenu("View")
	viewMenu.AddRole(application.ForceReload)
	addDevToolsMenuItem(viewMenu, func() {
		showFromTray()
		window.OpenDevTools()
	})
	viewMenu.AddSeparator()
	viewMenu.AddRole(application.ResetZoom)
	viewMenu.AddRole(application.ZoomIn)
	viewMenu.AddRole(application.ZoomOut)
	viewMenu.AddSeparator()
	viewMenu.AddRole(application.ToggleFullscreen)
	appMenu.AddRole(application.WindowMenu)
	appMenu.AddRole(application.HelpMenu)
	// Cmd/Ctrl+W 交给前端关闭当前标签。系统「关闭窗口」会抢在 WebView 之前把窗口隐藏。
	for _, role := range []application.Role{application.FileMenu, application.WindowMenu} {
		menuItem := appMenu.FindByRole(role)
		if menuItem == nil || menuItem.GetSubmenu() == nil {
			continue
		}
		if closeItem := menuItem.GetSubmenu().FindByRole(application.CloseWindow); closeItem != nil {
			menuItem.GetSubmenu().RemoveMenuItem(closeItem)
		}
	}
	helpMenu := appMenu.FindByRole(application.HelpMenu).GetSubmenu()
	helpMenu.Clear()
	helpMenu.Add("Project Homepage").OnClick(func(_ *application.Context) {
		if err := app.Browser.OpenURL("https://github.com/northes/tinker-kit"); err != nil {
			log.Printf("打开项目主页失败: %v", err)
		}
	})
	updateApplicationMenuLanguage := applicationMenuLanguageUpdater(appMenu)
	updateApplicationMenuLanguage(cfgService.Get())
	cfgService.setOnChange(updateApplicationMenuLanguage)
	app.Menu.SetApplicationMenu(appMenu)

	window.RegisterHook(events.Common.WindowClosing, func(event *application.WindowEvent) {
		x, y := window.Position()
		w, h := window.Size()
		saveWindowState(&windowState{X: x, Y: y, W: w, H: h})
		if isQuitting.Load() {
			return
		}
		if runtime.GOOS == "darwin" {
			go dockService.HideAppIcon()
		}
		window.Hide()
		event.Cancel()
	})

	if err := app.Run(); err != nil {
		log.Fatal(err)
	}
}

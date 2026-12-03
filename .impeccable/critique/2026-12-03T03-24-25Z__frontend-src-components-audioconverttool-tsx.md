---
target: audio volume popover (commit 665e31f)
total_score: 35
max_score: 40
na_heuristics: 
p0_count: 0
p1_count: 1
target_identity: "file:/Users/northes/.local/share/herdr-agents/worktrees/d94b701a94d91f63/aeee0d49-5455-4993-92c6-21d760efa13d/frontend/src/components/AudioConvertTool.tsx"
target_fingerprint: "sha256:be4f10e9dbc89c06ce8b9672794b70c9e8b338d457fe8081341d99644302bf10"
target_path: /Users/northes/.local/share/herdr-agents/worktrees/d94b701a94d91f63/aeee0d49-5455-4993-92c6-21d760efa13d/frontend/src/components/AudioConvertTool.tsx
timestamp: 2026-12-03T03-24-25Z
slug: frontend-src-components-audioconverttool-tsx
---
⚠️ DEGRADED: single-context (检查代理只有一个上下文，不能派隔离子代理；Assessment A 设计评审先完成，之后才跑检测器扫描，未做双盲)

# 音量控件改为 popover 拖拽条（commit 665e31f）

Target: `frontend/src/components/AudioConvertTool.tsx` + `frontend/src/components/AudioTrackRow.tsx`（`AudioVolumeField`），基于已合回提交 `665e31f`（父 `9e47fd1`），检查范围只限音量控件。

## Design Health Score

| # | Heuristic | Score | Key Issue |
|---|-----------|-------|-----------|
| 1 | Visibility of System Status | 3 | 触发器显示百分比，但按钮可访问名不含数值；继承/覆盖靠弱化色 + 圆点 |
| 2 | Match System / Real World | 4 | 百分比相对音量、0–200 步进 5，与后续 ffmpeg `volume=` 心智一致 |
| 3 | User Control and Freedom | 4 | 外部点击 / Esc 关闭、弹层内可跟随全局；拖动与松手不误关 |
| 4 | Consistency and Standards | 3 | 圆点语言与四个下拉一致，但左内边距差 2px，圆点出现时数值右移 12px；触发器外观像下拉，打开的是滑块弹层 |
| 5 | Error Prevention | 4 | 上下限与步进固定，导出中触发器与滑块同时禁用 |
| 6 | Recognition Rather Than Recall | 3 | 生效值就在触发器上；继承提示只在 `title` 悬停时可见 |
| 7 | Flexibility and Efficiency | 4 | Tab → Enter/Space → 方向键 → Esc 全键盘可达，一次点击即调 |
| 8 | Aesthetic and Minimalist Design | 4 | 行内从「滑块 + 数值 + 复位按钮」压成一个 64px 触发器，行宽由 678px 收到 582px |
| 9 | Error Recovery | 3 | 可「跟随全局」回到默认；误拖后没有撤销，只能越界重设 |
| 10 | Help and Documentation | 3 | 弹层标题 + 覆盖时的跟随全局按钮；没有解释 200% 是相对增益 |
| **Total** | | **35/40** | **Good** |

## Design Specificity Verdict

**LLM assessment**: 把滑块收进 popover 是为「一行五个控件、四个是下拉、只有音量是滑块」这个具体结构让步：滑块宽 112–132px 挤在同一行会让行宽随窗口变化而换行，而音量在多数场景只需读、少数场景才要调。触发器沿用四个下拉已经建立的继承语言（弱化色 = 跟随全局，常规色 + 6px `bg-primary` 圆点 = 已覆盖），弹层复用 Dialog 的实色表面 + 细环线 + 结构阴影，符合 DESIGN.md 的「静默工具集」与紧凑密度。可替换性中：这套「值即触发器 / 点开才编辑」的折叠方式任何密集参数行都能借用，但「继承 vs 覆盖」的双态标记是本产品的既有语法。

**Deterministic scan**: `impeccable detect --json frontend/src/components/AudioTrackRow.tsx frontend/src/components/AudioConvertTool.tsx` → `[]`（0 findings，exit 0）。检测器自报只跑 regex 类规则；tiny-text、low-contrast 这类需要解析渲染结果的规则未运行，故这是下界而非干净证明。

**Visual overlays**: 未执行。Wails 桌面壳是 WKWebView，macOS 上不暴露 CDP，按 impeccable 的 Tauri 处理方式只做设计评审 + 源码扫描。`agent-desktop` 权限可用，`agent-desktop screenshot --app TinkerKit` 成功，但当前运行的实例是 main 构建、停在新标签页，看不到本次改动后的音量 popover，因此本次没有目标渲染截图；未改启动方式，也未操作应用状态。

## Priority Issues

### P1（已修）· 工具栏全局音量错误显示「已覆盖」圆点

`frontend/src/components/AudioTrackRow.tsx:177`（修改前 `{control.inherited ? null : <圆点/>}`）+ `frontend/src/components/AudioConvertTool.tsx:781-792`（工具栏传 `inherited: false`，无 `onReset`）。

- 依据：圆点的唯一含义是「这一条覆盖了全局」，工具栏的音量本身就是全局值，不存在覆盖关系；同一工具栏的四个 `ToolbarSelect` 在任何状态下都不显示圆点，因此这个圆点既无语义又破坏一致性，读屏用户还会听到「已覆盖」的错误命名。
- 修法：`TrackVolumeControl` 增加可选 `overridden?: boolean`，`AudioVolumeField` 内 `const overridden = control.overridden ?? !control.inherited;`，圆点条件改用它；工具栏显式传 `overridden: false`，行内调用点不传、保持 `!inherited` 推断。文字颜色仍由 `inherited` 决定（工具栏常规色、行内继承弱化色），复位的显示条件不变。

### P2（未修）· 触发器的可访问名不含当前百分比

`frontend/src/components/AudioTrackRow.tsx:169`（`aria-label={control.ariaLabel}`，`ariaLabel` 只由 `audioConvertTool.volume` 或「第 N 个音频的音量（已覆盖）」拼成）。

- 依据：滑块搬进弹层后，读屏用户 Tab 过这一行只能听到「音量，按钮」，要打开弹层才拿得到数值；旧实现里内联滑块本身带 `aria-valuetext`，遍历时可直接听到。数值改动后也不会被播报（触发器没有 `aria-live`）。
- 建议：在 `buildVolumeControl` 里把 `display` 拼进 `ariaLabel`（如「音量 100%」/「第 1 个音频的音量 100%，已覆盖」），并保留弹层内滑块的 `aria-valuetext` 做拖动播报。改文案 key 需同步两个 locale。

### P3（未修）· 触发器左内边距比四个下拉少 2px，圆点出现时数值右移 12px

`frontend/src/components/AudioTrackRow.tsx:166`（`px-2`）对 `frontend/src/components/TrackFieldSelect` 的 `SelectTrigger pl-2.5`。同一行相邻控件的文字左边缘差 2px，放大或高对比模式下可辨；圆点出现/消失会让百分比横向跳 12px，拖动开始时有一次可见位移（`frontend/src/components/AudioTrackRow.tsx:177-181`）。

### P3（未修）· 导出开始后已打开的 popover 不自动关闭

`frontend/src/components/AudioTrackRow.tsx:172`（`disabled={control.disabled}`）只禁用触发器；`disabled` 在弹层打开期间变为 true 时，弹层仍停在屏上且内部滑块已被禁用。属边缘状态，用户也能 Esc 关闭。

### P3（未修）· 再次点击触发器会关闭弹层

Base UI Popover 的 Trigger 是 toggle。需求写「只由点击外部或 Esc 关闭」，实际上是「外部点击 / Esc / 再次点击触发器」。这是平台标准行为，不算缺陷，记录以免被当成回归。

### P3（未修）· 触发器外观像下拉，但没有展开暗示

`frontend/src/components/AudioTrackRow.tsx:161-168`。四个邻居右侧都有 caret，音量触发器没有，点开后出现的是滑块而不是列表；对「点一下会怎样」的预期有轻微错位。加 caret 会误导成下拉，故不建议改，记录为设计取舍。

### P3（未修）· 弹层标题渲染为 `h2`

`frontend/src/components/ui/popover.tsx:64` 的 `PopoverTitle` 固定输出 `<h2>`，行内弹层会在列表中间插入一个二级标题。既有 `TaskCenter.tsx:648` 同做法，且 `role="dialog"` + `aria-labelledby` 依赖它做命名，维持一致即可。

## What's Working

- **折叠后行宽更紧**：四个下拉 4×116 + 触发器 64 + 间隙 = 582px，比旧实现（滑块 132 + 数值 + 复位按钮 ≈ 678px）更窄，`flex-wrap` 在同样窗口下更不容易触发，行高仍是 28px。
- **关闭语义守住了**：弹层内容在 Popover 内，拖动与松手都在内部指针序列里，不会触发外部点击关闭；Esc 与外部点击都能关。
- **继承语言与四个下拉完全一致**：弱化色 + 无圆点 / 常规色 + 6px `bg-primary` 圆点，复位入口「跟随全局（当前 80%）」把当前全局值写进按钮文案，避免用户为了对照去工具栏读一遍。
- **全局音量没有复位**：工具栏那侧本来就没有可回退的目标，缺 `onReset` 时复位按钮不渲染，语义正确。
- **键盘路径完整**：Base UI Popover 默认 `modal: false`、初焦点落在弹层内首个可聚焦元素（Slider 的 thumb）、`finalFocus` 回到触发器，因此 Tab → Enter/Space → 方向键 → Esc 一条链成立。
- **虚拟列表不漂移**：`PopoverContent` 未传 `disableAnchorTracking`（与 `TaskCenter` 的固定锚点不同），默认开启 autoUpdate，滚动时跟随触发器重定位。

## Personas

- **键盘用户（读屏）**：能打开、能调、能关，但 Tab 遍历时听不到数值（P2），需额外一次 Enter 才拿到状态。
- **重度批量用户**：多数情况下只读触发器上的百分比，不再被 132px 滑块挤占行宽；需要调整时一次点击进弹层，拖完即走。
- **误触用户**：误拖立即生效但可「跟随全局」回退；弹层不会因为拖到外面而关掉，拖动本身不容易丢状态。

## Run Notes

- 顺序：先读源码完成设计评审（不看检测器），再跑 `impeccable detect`，最后综合；检测器结果为 0 条。
- 改动只落在 `frontend/src/components/AudioTrackRow.tsx` 与 `frontend/src/components/AudioConvertTool.tsx`，未动 locale、未动需求文档、未碰 `frontend/bindings/`。
- 修复后 `npx tsc --noEmit` 与 `wails3 task common:frontend:run SCRIPT=build` 均 exit 0。
- 需人工确认：真实渲染下触发器与四个下拉的基线对齐、圆点出现时的位移观感、虚拟列表滚动时弹层跟随、以及读屏下「音量 按钮」这一命名的实际听感。

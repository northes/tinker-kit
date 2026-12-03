---
target: audio preview + collapsed rows + folder picker (commit 3aac0ca)
total_score: 36
max_score: 40
na_heuristics: 
p0_count: 0
p1_count: 1
target_identity: "file:/Users/northes/.local/share/herdr-agents/worktrees/d94b701a94d91f63/b483a0f2-64b5-4439-a995-834603e070d9/frontend/src/components/AudioConvertTool.tsx"
target_fingerprint: "sha256:805db2fb88ee315d3a1d9ad120cc548570fa0eb361aab277683b8a1d7cf4f5a2"
target_path: /Users/northes/.local/share/herdr-agents/worktrees/d94b701a94d91f63/b483a0f2-64b5-4439-a995-834603e070d9/frontend/src/components/AudioConvertTool.tsx
timestamp: 2026-12-03T04-24-10Z
slug: frontend-src-components-audioconverttool-tsx
---
⚠️ DEGRADED: single-context (检查代理只有一个上下文，不能派隔离子代理；Assessment A 设计评审先完成，之后才跑检测器扫描，未做双盲)

# 逐条音频试听 + 折叠参数行 + Go 侧目录面板（commit 3aac0ca）

Target: `frontend/src/components/AudioConvertTool.tsx` + `frontend/src/components/AudioTrackRow.tsx` + `frontend/src/components/AudioExportDialog.tsx`，基于检查分支提交 `3aac0ca`（父 `e8a3198`）。指纹取修复后的 `AudioConvertTool.tsx`；`AudioTrackRow.tsx` 修复后 sha256 为 `5e5e0c9585b8088b955aa1b0e0a16db638e8ca6fae7cb0b904dfcbb3678832d9`。

## Design Health Score

| # | Heuristic | Score | Key Issue |
|---|-----------|-------|-----------|
| 1 | Visibility of System Status | 3 | 准备中转圈、播放中暂停图标 + 2px 进度线；但播放行只能靠「当前目标」变色与图标识别，没有更醒目的行级指示 |
| 2 | Match System / Real World | 3 | 「源 / 调整后」修后有了可见短标签；「调整后」仍是内部术语，用户需自行知道它等于导出参数 |
| 3 | User Control and Freedom | 4 | 暂停/续播不重新转码、切目标自动停旧音、离开标签停播并清临时文件；没有独立停止按钮，暂停即静音 |
| 4 | Consistency and Standards | 4 | 与四个下拉共用同一套继承语言；行内动作统一 `ghost` 小图标，新增 10px 短标签与「已改 N 项」徽标同一字号档 |
| 5 | Error Prevention | 4 | 未选目录时确认按钮禁用 + 说明；试听失败 toast；折叠行用徽标提示隐藏的覆盖项 |
| 6 | Recognition Rather Than Recall | 3 | 修后两枚按钮的播放目标可见；但徽标只给数量不给字段，回看具体改了哪几项仍要展开 |
| 7 | Flexibility and Efficiency | 4 | 整行点击 + 独立折叠按钮 + Tab 可达六枚行内按钮，试听按钮的可访问名自带三态与曲名 |
| 8 | Aesthetic and Minimalist Design | 4 | 折叠行 40px、展开 96px、进度线 2px；加短标签后首行宽约 +56px，由 `truncate` 的相对路径列吸收 |
| 9 | Error Recovery | 4 | 取消选目录给中性提示而非报错；失败行可展开原因；试听过期可重点重转 |
| 10 | Help and Documentation | 3 | 只有 `title` 与 `keepStructureHint`；没有内联说明「调整后 = 导出参数」以及参数 0 表示跟随源 |
| **Total** | | **36/40** | **Good** |

## Design Specificity Verdict

**LLM assessment**: 这一版的具体性来自三处结构让步，而不是通用控件堆叠。其一，列表按音频文件成行后，「试听」不再是工具级功能，而是行级动作，所以两枚按钮紧贴文件名右侧、在阅读顺序上先说清「这个文件」，再谈参数；其二，参数默认折叠，40px 的折叠行把列表还给了滚动浏览，而「已改 N 项」徽标把展开后的 6px 圆点数聚合成一个数字——徽标与圆点是同一套语法（一个覆盖 = 一个圆点），这是本产品的继承语言，不是随手加的 pill；其三，进度线用 2px、`ml-[22px]` 与文件名左边缘对齐，把「在播哪条、播到哪」压进行内而不新增一条状态栏。可替换性上，「两枚行内试听 + 徽标聚合覆盖数」几乎可以直接搬到图片/视频批处理行；而「跟随全局 / 覆盖」的双态标记是既有语法，属于本产品的定制部分。

**Deterministic scan**: `impeccable detect --json frontend/src/components/AudioTrackRow.tsx frontend/src/components/AudioConvertTool.tsx frontend/src/components/AudioExportDialog.tsx` → `[]`（0 findings，exit 0）。检测器自报只跑 regex 类规则；`tiny-text`、`low-contrast` 等需要解析渲染结果的规则未运行，故这是下界而非干净证明。

**Visual overlays**: 未执行。Wails 桌面壳是 WKWebView，macOS 上不暴露 CDP，按 impeccable 对 Tauri 的处理方式只做设计评审 + 源码扫描。当前运行的实例是 `main` 构建、不含本次改动，因此本次没有目标渲染截图；未改启动方式，也未操作应用状态。

## Priority Issues

### P1（已修）· 两枚试听按钮外观完全相同，播放目标只能靠悬停猜

`frontend/src/components/AudioTrackRow.tsx:284-330`（`PreviewButton`，修复前按钮内容是单个图标，源与调整后都用 `Play`）。

- 依据：两枚 `ghost` 图标按钮并排、图标相同，唯一区别是 `title` 与 `aria-label`。读屏用户能听到差别，鼠标用户需逐个悬停 1s 才知道哪枚是「源」、哪枚是「调整后」，键盘与触屏用户完全拿不到这份信息。试听对比是本需求的核心能力，一个「点了才知道作用」的控件属于误导/不可达，按 P1 处理。
- 修法：按钮从纯图标改为「状态图标 + 可见短标签」，`size="xs"` + `h-6 px-1.5 text-[10px]`，标签为新增 key `audioConvertTool.previewSourceLabel`（源 / Source）与 `previewAdjustedLabel`（调整后 / Adjusted），`<span aria-hidden>` 呈现，可访问名仍用完整句式；当前目标（准备/播放中）按钮转常规色，未激活保持 `text-muted-foreground/70`，让「哪一枚正在播」也顺带可见。
- 影响面：`AudioTrackRow.tsx`（`TrackPreviewControl.labels` 增加 `source`/`adjusted`）、`AudioConvertTool.tsx`（调用点传两个标签）、`locales/zh-CN.json`、`locales/en-US.json`。按钮高度仍是 24px，折叠行 40px 的估算不变。

### P2（未修）· 进度线条件渲染让行高在播放开始/结束时跳 8px

`frontend/src/components/AudioTrackRow.tsx:363`（`showProgress`）+ `472-480`（进度线 div）。

- 依据：行是 `flex-col gap-1.5`，进度线（6px gap + 2px 线）只在播放中或暂停且进度 > 0 时存在，于是同一行在 40px 与 48px 之间切换；虚拟列表靠 `measureElement` 重测后其余行整体位移，播放/暂停、播完（`handleEnded` 把 `progress` 归 0，线消失）各触发一次可见抖动。`estimateSize` 固定 40 也不覆盖这个增量，首帧会先按 40 排再被纠正。
- 建议修法：给进度线固定高度的槽位常驻（`h-0.5` 外层始终渲染，只用内部条宽度过渡），或把进度线改成绝对定位贴在该行底部（`absolute bottom-0`，行本身 `relative`）而不占文档流；两者都能让行高恒定，`estimateSize` 也不用再区分播放态。

### P2（未修）· 徽标的 `title` 与自身文字完全重复

`frontend/src/components/AudioTrackRow.tsx:399-405`（`Badge ... title={changedFieldsLabel}`）。

- 依据：徽标文本就是「已改 2 项」，再挂同名 `title` 只会在悬停时重复一遍，没有补充信息；同一行的状态文本 `title={status}` 也是同样情形（`AudioTrackRow.tsx:407-412`，状态被截断时才需要）。

### P2（未修）· 播放中改参数后，暂停进度仍停留在旧参数上

`frontend/src/lib/audioPreview.ts:36-45`（`previewKey` 含转码参数）+ `AudioConvertTool.tsx:1032-1046`（`onToggle` 传当前生效参数）。

- 依据：调整后音频在播放中，用户改 format 或 bitrate 时旧音频继续播放并继续画进度线，界面没有任何「这条试听已不是当前参数」的提示；只有在下一次点击时 `key` 不匹配才会重转。属「状态与参数不一致」的边缘情形，但用户可能在错误的参数下做判断。

### P3（未修）· 导出弹窗里的「N 首音频」独立成行

`frontend/src/components/AudioExportDialog.tsx:116-118`（`<p>` 在 `form` 与 `DialogFooter` 之间）。

- 依据：它与复选框、目录选择同属「本次导出的范围说明」，夹在表单与 footer 之间读起来像一条散落文字；放进 `DialogFooter` 左侧或目录说明下方更省一次扫视。

### P3（未修）· 空目录时 Select 与说明文字重复表达同一件事

`frontend/src/components/AudioExportDialog.tsx:84-94`（未选目录时触发器显示 `noOutputFolder`，其下再渲染 `outputFolderRequired`）。

- 依据：两行文字说的是同一件事，且确认按钮已被禁用；保留说明更利于理解「为什么不能点」，但触发器上的占位可以与说明合并。

### P3（未修）· 失败详情按钮的 `aria-expanded` 与参数展开绑定

`frontend/src/components/AudioConvertTool.tsx:978`（`failuresExpanded={isExpanded}`）+ `AudioTrackRow.tsx:414-424`。

- 依据：点警告图标其实是「展开整行」（参数 + 失败列表一起出现），所以用户为改参数展开时，警告按钮也报 `aria-expanded="true"`，但此时失败列表可能并未显示给用户看的部分尚未滚动到。语义上偏松，功能不受影响。

### P3（未修）· 可点击的整行没有 role 与 tabIndex

`frontend/src/components/AudioTrackRow.tsx:364-379`（`li` 上的 `onClick` + `cursor-pointer`）。

- 依据：键盘用户靠右侧折叠按钮完成同样动作（`aria-expanded`/`aria-controls` 齐备），可达性不受阻；但一个挂了点击处理器的 `li` 在语义树上仍是列表项，读屏不会宣告「可展开」。加 `role="button"` 会破坏列表语义，维持现状更合适，记录以免被当成回归。

## What's Working

- **徽标是圆点的聚合，不是新语言**：展开后每个覆盖字段有一个 6px `bg-primary` 圆点，「已改 N 项」正好是这些圆点的计数（`AudioConvertTool.tsx:942`、`1050`），折叠态与展开态互相印证，没有引入第二套「已修改」语义；`removeOverrideField` 在字段回到继承时把键删掉，计数不会虚高。
- **试听不重复转码**：`activeRef` 用 `previewKey`（含 format/bitrate/sampleRate/channels）命中即原位续播，改参数才重新准备；`preparingKeyRef` 让同一目标的连点只排一次队，`requestSeqRef` 保证旧请求结果不会抢音（`audioPreview.ts:174-260`）。
- **音量走单条增益链**：`setVolume` 只对 `GainNode` 用 `setTargetAtTime(…, 0.01)`，拖动滑块不重启播放；行内音量取 `overrides[path]?.volume`，播放中改行内音量同样即时（`AudioConvertTool.tsx:251-254`）。
- **折叠不丢状态、展开不跳位**：展开集只活在组件状态里，`estimateSize` 随 `expanded` 在 96/40 之间切换再交给 `measureElement` 校正，展开多行后滚动收起不会把视图弹回顶部。
- **点行内控件不误触发折叠**：`isInteractiveTarget` 覆盖 `button/a/input/select/textarea` 与 `role="slider|checkbox|menuitem"`，并把滑块 thumb 这类不带标签的节点也拦住（`AudioTrackRow.tsx:139-146`）。
- **目录面板改由 Go 侧非模态发起**：`ChooseDirectory` 不 `AttachToWindow`，绕开「React 弹窗内被当成窗口 sheet 后静默失败」的老根因；取消返回空串由前端给中性提示，弹窗保持打开、目录立即回显。

## Personas

- **对比型用户（改完参数想马上听）**：折叠行上直接点「调整后」，转码时按钮内有转圈，出音后按钮变暂停、行内出现 2px 进度线；想对比原始文件不需要展开参数。
- **大批量用户**：折叠态一屏能看十几条，「已改 N 项」让异常行一眼可辨；两条试听按钮加宽约 56px 后，长路径列仍靠 `truncate` 让步，不会换行。
- **读屏用户**：Tab 依次是 源 / 调整后 / 失败详情 / 打开文件夹 / 移除 / 折叠，两枚试听按钮的可访问名分别带上「播放/暂停/正在准备」与曲名，进度线 `aria-hidden` 不会被念成一串数字；徽标是纯文本，会被朗读为「已改 2 项」。
- **误触用户**：播放中点另一条会立刻停旧音，不会两条同时响；离开标签或移除该行会自动停播并清理临时文件。

## Run Notes

- 顺序：先读源码完成设计评审（含布局规范与 `craft-floor`），之后才运行 `impeccable detect`，最后综合；检测器结果 0 条。
- 改动只落在 `AudioTrackRow.tsx`、`AudioConvertTool.tsx` 与两个 locale 文件；未动 `frontend/bindings/`、`Taskfile.yml`、Go 业务逻辑。
- 修复后 `npx tsc --noEmit`、`wails3 task common:frontend:run SCRIPT=build`、`node --test frontend/src/lib/i18n-keys.test.mjs`、`npx prettier --check` 全部通过。
- 需人工确认：两枚按钮加短标签后在 900px 上下窗口宽度里的换行与截断观感、播放/暂停时行高 8px 跳变的实际可感程度（P2 未修）、以及真实听感下暂停续播与音量 0/200 的边界。

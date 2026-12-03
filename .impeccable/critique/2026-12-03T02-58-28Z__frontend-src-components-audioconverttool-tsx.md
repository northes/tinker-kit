---
target: audio processing per-track export (commit bca8c42)
total_score: 32
max_score: 40
na_heuristics: 
p0_count: 0
p1_count: 0
target_identity: "file:/Users/northes/.local/share/herdr-agents/worktrees/d94b701a94d91f63/17f90b0a-7687-4598-bca4-740e94574478/frontend/src/components/AudioConvertTool.tsx"
target_fingerprint: "sha256:86624a4debe748500eb0b8f7d34ef40ab75dc117f4eb6f5f5e3af67b76a1d585"
target_path: /Users/northes/.local/share/herdr-agents/worktrees/d94b701a94d91f63/17f90b0a-7687-4598-bca4-740e94574478/frontend/src/components/AudioConvertTool.tsx
timestamp: 2026-12-03T02-58-28Z
slug: frontend-src-components-audioconverttool-tsx
---
⚠️ DEGRADED: single-context (sub-agent 工具在本检查代理会话中不可用；Assessment A 设计评审先完成，随后才跑检测器扫描)

# AudioConvertTool — 逐条参数、相对音量与逐条导出

Target: `frontend/src/components/AudioConvertTool.tsx`（含 `frontend/src/components/AudioTrackRow.tsx`、`frontend/src/components/AudioExportDialog.tsx`），基于已合回提交 `bca8c42`，窗口 `w-39188` 的运行中 TinkerKit 实例。

## Design Health Score

| # | Heuristic | Score | Key Issue |
|---|-----------|-------|-----------|
| 1 | Visibility of System Status | 3 | 行级状态齐全，但导出中没有整批进度；单行进度文案是 `0/1`、`1/1` |
| 2 | Match System / Real World | 4 | 格式/比特率/采样率/声道/音量、跟随源/跟随全局，与 ffmpeg 心智一致 |
| 3 | User Control and Freedom | 3 | 可取消导出、可逐字段复位；移除音频行无确认与撤销 |
| 4 | Consistency and Standards | 4 | 复用 ToolLayoutToolbar / ToolActionButton / Button icon-xs / 隔行淡底 / Dialog |
| 5 | Error Prevention | 3 | 缺 ffmpeg 时导出禁用并给安装命令；音量限 0–200；后端逐项校验 |
| 6 | Recognition Rather Than Recall | 3 | 行内直接显示生效值；是否已覆盖全局只能靠文字颜色辨认 |
| 7 | Flexibility and Efficiency | 3 | 全部键盘可达；没有批量套用行设置、没有按失败项重试 |
| 8 | Aesthetic and Minimalist Design | 3 | 密度和节奏统一，但每行固定重复五个控件 |
| 9 | Error Recovery | 3 | 失败明细可展开含原因；恢复手段只有整体重导 |
| 10 | Help and Documentation | 3 | 保持结构有说明、缺 ffmpeg 有安装指引；导出弹窗未说明将要导出多少条 |
| **Total** | | **32/40** | **Good** |

## Design Specificity Verdict

**LLM assessment**: 两行式音频行（第一行文件名 / 相对路径 / 状态 / 操作，第二行五个参数）是围绕「一个文件夹进来会变成很多首、每首可能要单独调」这一产品事实长出来的结构，不是可平移到无关产品的表单。它延续本产品的 Operate 语言：10/11px 标签、`tabular-nums` 数值、隔行淡底、行末主操作、继承用弱化色、`Button size="icon-xs"` 图标按钮。可替换性低：换成别的工具，需要同时具备「逐条列表」「全局默认 + 逐条覆盖」「目标目录 + 目录结构」三件事。

**Deterministic scan**: `impeccable detect --json frontend/src/components/AudioConvertTool.tsx frontend/src/components/AudioTrackRow.tsx frontend/src/components/AudioExportDialog.tsx` → `[]`（0 findings，exit 0）。同一命令扫 `frontend/src/components` 目录同样 0 条。检测器自报本次只跑了 regex 规则（`1 file scanned with regex matching only (.tsx)`），tiny-text、low-contrast 这类需要解析页面的规则没有运行，因此结果是下界，不是「干净」的证明。

**Visual overlays**: 未执行。Wails 桌面壳是 WKWebView，macOS 上不暴露 CDP，按 impeccable 的 Tauri 处理方式只做设计评审加源码扫描；也未启动 live-server，没有可供用户查看的高亮层。

## Overall Impression

这轮把「一堆文件统一转一种格式」升级成「每首可单独调」，最容易失控的地方是每行都塞满控件、把列表变成表单墙。实现守住了密度：参数行只有 28px 高、标签 10px、复用工具栏字段组件，列表还是原来的隔行淡底与虚拟滚动。最大的短板在「进行中」和「覆盖了没有」这两件事的表达——导出中用户只能靠逐行扫状态，继承与覆盖只靠颜色深浅。

## What's Working

- **继承语义就地呈现**：行内控件直接显示生效值（`192 kbps`、`跟随源`、`100%`），要改才打开下拉；绝大多数用户从不打开下拉也能看懂当前会导出成什么。这比显示「跟随全局」再让人去工具栏核对省一整轮往返。
- **覆盖率与测试真的落在契约上**：`AudioExportItem` 逐条携带 `format/bitrateKbps/sampleRate/channels/volume/root`，Go 侧 `validate()` 拒绝任一条非法项，`TestAudioExportRequestValidateRejectsAnyInvalidItem`、`TestAudioFFmpegArgsVolume`、`TestBuildAudioExportLayoutFallsBackWhenRootIsNotAncestor` 覆盖了「无损传 0 比特率」「100% 不加 `-af`」「root 不在来源祖先下退回平铺」这些容易漏的分支。
- **克制的新增表面**：导出参数收进一个 `sm:max-w-md` 的普通 Dialog，保持结构说明放在复选框下方，没有为「最近目录」另造设置项；最近目录只活在本次运行，符合产品「不写 localStorage」的一贯约定。

## Priority Issues

- **[P2] 导出中没有整批进度**
  **Why it matters**: 导出 N 首是分钟级操作，footer 只有「N 个音频」和「取消导出」，唯一的过程信息散落在各行状态里，列表一滚就看不到；单行进度文案还是 `0/1`、`1/1`（`audioconverterport.go` 里每条 `Total: 1`），读起来像「已完成 1 项」而不是「这首好了、整批还在跑」。
  **Fix**: footer 在 `exporting` 时补一个 `已处理 k/n`（用已有的 progress 事件累加，不新增后端字段）；单行完成态直接写「完成」而不是 `1/1`。
  **Suggested command**: `$impeccable polish`

- **[P2] 继承与覆盖只靠文字颜色区分**
  **Why it matters**: 四个下拉的继承态用 `text-muted-foreground`、覆盖态用正文色；除音量外没有任何非颜色线索，色觉差异或强光下的用户看不出这行已经脱离全局，也不知道下拉里第一项「跟随全局」就是复位入口。
  **Fix**: 复用音量已有的复位按钮模式——覆盖后在该字段旁出现 `icon-xs` 复位按钮（`aria-label` 已是「跟随全局」），一处机制同时解决「看得出被覆盖」和「一键回跟随」。
  **Suggested command**: `$impeccable harden`

- **[P2] 移除音频行没有确认也没有撤销**
  **Why it matters**: 导入 200 首后误点一行末尾的垃圾桶，这条就从列表消失；`removeTrack` 同时删掉该行的覆盖设置，重新导入要重新调五个参数。垃圾桶与「打开文件夹」是两枚同款 ghost 图标，间距 8px。
  **Fix**: 删除后给一条带「撤销」的 toast（把被删条目与它的 override 暂存到 ref，点击还原），比每次弹确认更省事，也和产品其它地方的即时反馈一致。
  **Suggested command**: `$impeccable polish`

- **[P2] 导出弹窗没说将要导出多少条，禁用按钮也不说为什么**
  **Why it matters**: 打开弹窗后列表被遮住，用户无法确认这一下会导出 3 首还是 300 首；目标文件夹为空时「导出」是灰的，只有占位文案「尚未选择文件夹」暗示原因，没有一句话把条件和数量讲清。
  **Fix**: 标题下补一行 12px 说明：「将导出 12 个音频 · 目标文件夹需先选择」，`text-muted-foreground`，随条数与目录状态变化。
  **Suggested command**: `$impeccable clarify`

- **[P3] 未导出前每行都显示「待导出」**
  **Why it matters**: 100 行就是 100 个同义标签，把真正需要区分的「等待中／完成／失败」稀释掉。
  **Fix**: 首次导出前该位置留空，只在有 progress 或 result 时出现文字。
  **Suggested command**: `$impeccable distill`

## Persona Red Flags

**Alex (Power User)**: 200 首里想统一把采样率从 44.1k 改到 48k，只能逐行改；没有「把这一行设置套用到全部／选中」的动作，也没有列表筛选，改到第 40 行时已经忘了前面的行改没改。想重跑上一轮失败的两首，只能整批重导，已成功的文件会再生成一份 `-2` 副本。

**Sam (Screen Reader / Keyboard)**: 每行 1 个状态 + 3 枚图标 + 5 个参数 = 9 个 Tab 停靠点，20 行就是 180 次 Tab 才能到 footer；虚拟滚动还会把滚出视口的行从无障碍树里摘掉，读到一半列表就「变短」了。继承态只有颜色差异，读屏读到的值与覆盖态完全相同。

**Jordan (First-Timer)**: 五个弱化色的下拉看起来像禁用，第一反应是「为什么不能选」；点开才知道第一项是「跟随全局（192 kbps）」。音量滑块没有刻度也没有 100% 的基准提示，拖到 50% 时不知道自己调低了一半还是只是「音量小一点」。

## Minor Observations

- 「清空列表」用 X 图标，与标签页关闭同形，语义偏「关闭」而不是「清空」。
- 导出完成后 `exporting` 归 false，行内控件立刻恢复可用，此时结果里的成功/改名状态还在，容易让人以为可以「继续改参数再导一次」而其实会重新生成整批。
- 目标目录下拉里最近目录以完整绝对路径显示（`line-clamp-1 break-all`），三行长路径挤在一起时区分度靠尾部文件夹名，扫读成本高。
- 两行式行高实测约 66–70px，虚拟滚动 `estimateSize` 是 76，首屏会先按估算排版再回填，滚动条长度有一次跳动（和其它虚拟列表同量级）。
- 空状态的五参数仍是可操作状态，改完不会影响任何东西，也没有对「先导入音频」的引导箭头。

## Questions to Consider

- 如果行内参数默认收起、点「调整」才展开，列表会不会好扫很多？
- 继承态是否值得直接写成 `跟随全局 192 kbps`，用文字而不是颜色承担区分？
- 导出结束时，「取消导出」的位置是否应该换成「打开导出文件夹」，把下一步交给用户？
- 逐条覆盖的本质是「例外」，那批量套用是否比重置按钮更接近真实用法？

---
target: audio convert open-folder entries (commit 633235e)
total_score: 33
max_score: 40
na_heuristics: 
p0_count: 0
p1_count: 0
target_identity: "file:/Users/northes/.local/share/herdr-agents/worktrees/d94b701a94d91f63/d72d4849-7595-4b62-846a-911099ced46e/frontend/src/components/AudioConvertTool.tsx"
target_fingerprint: "sha256:b1a25ad4c680b960ee64290062f38483ab38736c6a54c75a0fc2eb179449a07d"
target_path: /Users/northes/.local/share/herdr-agents/worktrees/d94b701a94d91f63/d72d4849-7595-4b62-846a-911099ced46e/frontend/src/components/AudioConvertTool.tsx
timestamp: 2026-12-02T10-10-07Z
slug: frontend-src-components-audioconverttool-tsx
---
⚠️ DEGRADED: single-context (sub-agent tool unavailable in this sub-agent session; A design review completed before detector scan)

# AudioConvertTool — 打开所在目录 / 打开导出文件夹

Target: `frontend/src/components/AudioConvertTool.tsx` (commit `633235e`, parent `951ac63`), rendered window `w-39188` of the running TinkerKit app.

## Design Health Score

| # | Heuristic | Score | Key Issue |
|---|-----------|-------|-----------|
| 1 | Visibility of System Status | 3 | 行内按钮点击后无「已在访达打开」的弱反馈；再次导出进行中，footer 仍指向上一轮的导出目录 |
| 2 | Match System / Real World | 4 | 文件夹开自身、文件开父目录，与访达「显示所在位置」的直觉一致 |
| 3 | User Control and Freedom | 4 | 全部为一次性动作，无模态、无阻塞；失败仅一条可关闭 toast |
| 4 | Consistency and Standards | 3 | 行内图标按钮尺寸/配色与既有删除 X 一致；但仍用原生 `<button>` 异于 TaskCenter 的 shadcn `Button size="icon-xs"` |
| 5 | Error Prevention | 3 | 空路径在后端兜底；删除按钮在导出中禁用，新按钮未禁用（但打开目录在导出中无害） |
| 6 | Recognition Rather Than Recall | 4 | 文件夹图标 + tooltip + 中文标签，无需记忆路径 |
| 7 | Flexibility and Efficiency | 3 | 每条来源各多一个 Tab 停靠点；无「在访达中显示」的键盘快捷方式 |
| 8 | Aesthetic and Minimalist Design | 4 | 每行只多一个 12px 图标，footer 只在有导出后才多一个按钮，克制 |
| 9 | Error Recovery | 2 | 前端 `catch {}` 丢弃后端 `errors.audio.folderOpenFailed` 的 detail，toast 只写「打开文件夹失败」 |
| 10 | Help and Documentation | 3 | 按钮有 `title`/`aria-label`；未解释「文件夹来源会打开自身」这一差异 |
| **Total** | | **33/40** | **Good** |

## Design Specificity Verdict

**LLM assessment**: 这组入口是围绕「本地文件 + 系统文件管理器」的产品事实长出来的，不是通用模板：行内入口贴着每条来源（文件/文件夹混排、虚拟滚动列表），footer 入口只在真正产出了导出目录之后才出现，且指向用户刚选的根目录。密度、10/11px 字号、muted 图标与既有工具一致，属于 Operate 模式下「精确而非表达」的做法。可替换性低：换成别的产品，需要同时具备「每条来源可定位」与「导出根目录」两个概念。

**Deterministic scan**: `impeccable detect --json frontend/src/components/AudioConvertTool.tsx` → `[]`（0 findings，exit 0）。

**Visual overlays**: 未执行浏览器注入。Wails WebView 无 CDP，且本项目禁止用浏览器自动化；仅用 `agent-desktop` 只读截了运行中窗口的空状态，未做检测器叠加层。

## Overall Impression

改动本身很克制：一个行内图标、一个条件出现的 footer 按钮，没有新增面板或说明文字。最大的短板不在视觉，而在失败路径的表达——用户点「打开所在目录」失败时，只知道「失败了」，不知道是哪个路径、为什么失败。

## What's Working

- **行为与系统语义对齐**：文件夹打开自身、文件打开父目录，复用既有 `openLocalFolder`，非新造一套路径逻辑。
- **出现时机准确**：空列表时 footer 只有「导出」，验收 17 的「导出前无按钮」在运行窗口截图中得到确认。
- **克制的视觉增量**：行内按钮 `size-5` + `size-3` 图标、muted 悬浮态，与同行删除按钮完全同构，没有抢走来源名称的注意力。

## Priority Issues

- **[P2] 打开失败时丢弃了具体原因**
  **Why it matters**: `frontend/src/components/AudioConvertTool.tsx:257` 的 `catch {}` 吞掉后端 `errors.audio.folderOpenFailed`（含 `{{detail}}`），toast 只有「打开文件夹失败」。多来源场景下用户无法判断是哪个路径、磁盘是否已卸载。
  **Fix**: `catch (error)` 后用 `formatBackendError(error)` 作为 toast 的 description（保留 title 不变），与页面其它错误展示一致。
  **Suggested command**: `$impeccable harden`

- **[P2] 行内按钮命中区域 20×20，且与相邻按钮间距不足**
  **Why it matters**: 新按钮与删除 X 都是 `size-5`（20px），间距 `gap-2`（8px），低于 WCAG 2.5.8 的 24×24 目标或间距豁免；手抖或触控板用户容易点到隔壁的删除。
  **Fix**: 两枚行内按钮一起提升到 `size-6`（或保持图标 12px、把可点区域扩到 24px），不要只改新按钮造成不一致。
  **Suggested command**: `$impeccable audit`

- **[P2] 每行的可访问名称完全相同**
  **Why it matters**: 所有来源的按钮都叫「打开所在目录」，屏幕阅读器按 Tab 逐行经过时无法区分目标；删除按钮已带 `{{name}}` 参数，形成反差。
  **Fix**: 复用 `audioConvertTool.openSourceFolder` 增加 `{{name}}` 占位，`aria-label` 传 `item.name`；可见 tooltip 仍可保持简短。
  **Suggested command**: `$impeccable harden`

- **[P2] 再次导出进行中，footer 的「打开导出文件夹」仍指向上一轮目录**
  **Why it matters**: `startExport` 在 await 返回后才 `setExportFolder(outputDir)`，从选完新目录到导出结束之间，按钮语义上是「上一轮的导出文件夹」。用户此时点击会落到旧目录，可能误以为本次导出写在那里。
  **Fix**: 选完目录后立即更新 `exportFolder`（或导出中禁用该按钮），让按钮始终与「本次导出」一致。
  **Suggested command**: `$impeccable polish`

- **[P3] 行内按钮未复用 shadcn 图标按钮**
  **Why it matters**: TaskCenter 的同类「打开文件夹」用 `Button variant="ghost" size="icon-xs"`，音频行用原生 `<button>`；两处焦点环、按下态会随时间漂移。
  **Fix**: 与删除 X 一起迁移到 `Button size="icon-xs"`，或明确记录原生按钮是本列表的既有约定。
  **Suggested command**: `$impeccable distill`

## Persona Red Flags

**Alex (Power User)**: 每行两个 20px 图标紧邻，快速操作时容易误删；没有键盘快捷方式直接定位当前来源。行内 Tab 停靠点随来源数线性增长，50 个来源时要按 100 次才到 footer。

**Sam (Screen Reader / Keyboard)**: 连续听到多个「打开所在目录，按钮」，无法靠名称区分；焦点环依赖 WebView 默认样式，未像失败明细按钮那样显式 `focus-visible:ring`。

**Jordan (First-Timer)**: 看到文件夹图标会以为是「展开文件夹」，而不是「在访达中打开」；中文 tooltip 需悬停才能看到，且「文件夹来源会打开自身」这一差异没有文字说明。

## Minor Observations

- 后端 `OpenConvertFolder` 对路径做 `strings.TrimSpace`，会破坏 macOS 上合法的尾随空格路径（极边缘）。
- `openLocalFolder` 对已删除的文件回退到父目录而非报错，与「显示所在位置」一致，但需求里的「路径不可用时给出提示」因此只在父目录也不存在时触发；建议在需求文档里写明这一回退。
- 新增行为没有覆盖「文件→父目录 / 文件夹→自身」的自动化测试，只有注入 opener 的传参测试。
- 运行窗口截图只有空状态（`/tmp/tinkerkit-audio-tool.png`），没有来源行与导出后 footer 的渲染证据；原因见 Run Notes。

## Questions to Consider

- 如果行内入口改成「单击来源名称即定位」，是否还需要每行多一枚图标？
- 导出完成后，footer 的主按钮是否应该从「导出」切换成「打开导出文件夹」，让下一步更顺手？
- 「打开所在目录」失败时，是否值得把失败路径写进 toast 的第二行，而不是只给一句通用失败？

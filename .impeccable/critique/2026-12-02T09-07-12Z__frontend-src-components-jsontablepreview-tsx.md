---
target: JSON table preview column menu beside toggle
total_score: 30
max_score: 36
na_heuristics: 10
p0_count: 0
p1_count: 1
target_identity: "file:/Users/northes/.local/share/herdr-agents/worktrees/d94b701a94d91f63/2da3ebef-7591-4173-9a7e-f00ca7923912/frontend/src/components/JsonTablePreview.tsx"
target_fingerprint: "sha256:fbf44948ef4fcd8ae71a135196352158792e95420f18baa38fbb01d958ee2537"
target_path: /Users/northes/.local/share/herdr-agents/worktrees/d94b701a94d91f63/2da3ebef-7591-4173-9a7e-f00ca7923912/frontend/src/components/JsonTablePreview.tsx
timestamp: 2026-12-02T09-07-12Z
slug: frontend-src-components-jsontablepreview-tsx
---
# JSON 表格预览列菜单对齐检查

**Method:** ⚠️ DEGRADED: single-context (parent forbids sub-agents)

## Design Health Score

| # | Heuristic | Score | Key Issue |
|---|-----------|-------|-----------|
| 1 | Visibility of System Status | 3 | 查找浮层打开/关闭与命中计数清晰；主输入路径列按钮与切换按钮不在同一视觉行 |
| 2 | Match System / Real World | 3 | ⌘F 与编辑器一致；列图标语义依赖 Columns 图标 |
| 3 | User Control and Freedom | 4 | Esc 关闭查找、焦点回落、列菜单查找打开时仍可用 |
| 4 | Consistency and Standards | 3 | Schema 结果 overlay 路径与需求一致；主输入 JsonEditorPane 切换在 header 行 |
| 5 | Error Prevention | 3 | 无查找按钮降低误触；非对象数组不显示列菜单 |
| 6 | Recognition Rather Than Recall | 2 | 查找无可见入口，仅靠快捷键 |
| 7 | Flexibility and Efficiency | 4 | ⌘F/Ctrl+F、Enter 导航、列勾选 |
| 8 | Aesthetic and Minimalist Design | 4 | 去掉常驻查找行与图标，右上角更安静 |
| 9 | Error Recovery | 3 | 关闭查找清空状态；未截图验证窄屏浮层 |
| 10 | Help and Documentation | n/a | 工具内操作惯例，无独立帮助 |
| **Total** | | **30/36** | **Good** |

## Design Specificity Verdict

改动贴合 Quiet Toolset：icon-sm ghost、`popover` 查找条、无多余工具行。列菜单 `right-11` + 切换 `right-2` 在 **Schema 结果 overlay**（`JsonTool.tsx` 1563–1593）几何上满足 8px 间隙。主输入表格预览的切换在 pane 标题行（`JsonEditorPane` 316–351），列按钮仍在表格层 `top-2 right-11`，与「同一行紧贴切换按钮」字面验收在输入路径上存在布局语义差。

**Deterministic scan:** `impeccable detect --json` on `JsonTablePreview.tsx` + `json.css` → `[]` (0 primary findings). **CDP/WKWebView:** 未跑（Tauri macOS 无 CDP）。

## Priority Issues (P0–P3)

### P0
（无）

### P1
- **[P1] 主输入表格预览：列菜单与切换按钮不在同一 overlay 行** — 需求要求列图标在「表格视图切换按钮左侧、同一行间距 8px」。输入侧切换在 header，列菜单在表格 `absolute top-2 right-11`，相对的是虚拟的 overlay 切换位而非真实按钮。Schema/管线小结果 overlay 路径符合。影响：用户在工作区输入 JSON 开表格时，列按钮与切换分离，易误解为未对齐需求。**Fix:** 超出本次两文件范围，需协调 `JsonTool.tsx` / `JsonEditorPane` 将输入侧切换与列菜单共置或下调验收范围说明。**本次检查不修（授权文件外）。**

### P2
- **[P2] 查找入口不可发现** — 移除查找图标后仅 ⌘F/Ctrl+F，符合已定决策，但 Jordan 类用户无 on-screen 线索。建议 tooltip 或首次表格预览时的轻提示（非本次 diff）。
- **[P2] 窄容器下查找浮层横向压力** — `JsonTableSearchBar` 为 `flex-nowrap` + `w-[26rem]`，小屏或窄分栏时控件带可能出现横向滚动；未做渲染截图验证。

### P3
- **[P3] 输入路径 `right-11` 为无 overlay 切换预留空位** — 视觉右侧留白大于 schema 结果路径，一致但略松。

## Persona Red Flags

**Alex:** ⌘F 足够；列菜单可键盘聚焦。
**Jordan:** 不知道如何打开表格查找（无按钮/提示）。
**Sam:** 列/切换按钮有 `aria-label`；查找输入有 label；`shellRef` `tabIndex=-1` 作焦点陷阱合理。

## Strengths
- 去掉常驻查找行与 MagnifyingGlass，减少 cognitive load。
- 查找浮层 `right-20` / `right-11` 分支避免盖住列按钮与切换按钮（overlay 场景）。
- 关闭查找焦点回 `.json-table-columns-trigger` 或 shell，避免落到被遮编辑器。

## Minor Observations
- `git diff` 仅 `JsonTablePreview.tsx` + 测试 mock 删行，范围干净。
- 运行中 TinkerKit 窗口当时在「音频转换」，未观察到 JSON 表格真实像素布局。

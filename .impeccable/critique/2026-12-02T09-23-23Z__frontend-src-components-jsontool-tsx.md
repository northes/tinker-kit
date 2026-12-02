---
target: JSON table column menu in pane header (c642966)
total_score: 27
max_score: 32
na_heuristics: 7,10
p0_count: 0
p1_count: 0
target_identity: "file:/Users/northes/.local/share/herdr-agents/worktrees/d94b701a94d91f63/1362b602-11a2-4e1d-a262-500f7d96b04c/frontend/src/components/JsonTool.tsx"
target_fingerprint: "sha256:babe56d096cd3caaa154bbeafa5e50d38e0c11912727b3279f5a6f693c8ef35d"
target_path: /Users/northes/.local/share/herdr-agents/worktrees/d94b701a94d91f63/1362b602-11a2-4e1d-a262-500f7d96b04c/frontend/src/components/JsonTool.tsx
timestamp: 2026-12-02T09-23-23Z
slug: frontend-src-components-jsontool-tsx
---
# JSON 表格列菜单标题行挂载 — 实现后检查

⚠️ DEGRADED: single-context (herdr review sub-agent; spawn_agent unavailable)

## 设计评审（先于检测器）

- 主输入区：`JsonEditorPane` 标题行按钮组为 schema → `tableMenuSlot`（`span.contents`）→ 表格切换；`JsonTablePreview` 经 `createPortal` 将 `JsonTableColumnMenu` 插入该插槽，列按钮与表格切换同属一行、`gap-1`（8px），消除上一轮 P1「列菜单在表格层 `absolute top-2 right-11`、与标题行表格按钮不同行」错位。
- 非主输入路径（schema 结果 `json-table-layer`、pipeline 等）未传 `columnMenuHost`，仍走 `columnMenuInOverlay`，与需求一致。
- 查找浮层：`columnMenuInOverlay` 为 false 时用 `right-11`，符合「列在标题行时浮层只避让切换按钮」；已知决策：无查找常驻图标，仅 ⌘F/Ctrl+F。
- 关闭查找后焦点经 `columnsTriggerRef` 回落，覆盖 portal 到标题行后 DOM 不在 shell 内的情况。

## 机械证据

- `impeccable detect --json` 针对 `JsonTool.tsx`、`JsonTablePreview.tsx`：`[]`（无规则命中）。
- Tauri/WKWebView：未对运行实例做 CDP 渲染扫描；见截图说明。

## Audit 维度（源码）

| 维度 | 评分 | 备注 |
|------|------|------|
| Accessibility | 3 | 列/表格切换均有 `aria-label`/`title`；查找栏继承现有组件 |
| Performance | 3 | portal 仅对象数组+预览激活；`useLayoutEffect` 同步 host 节点 |
| Theming | 4 | `bg-popover`、`border-border`、`shadow-md` 等设计 token |
| Responsive | 3 | 查找浮层 `max-w-[calc(...)]` 保留窄屏约束 |
| Implementation Integrity | 4 | 单一职责清晰，overlay 与 portal 分支互斥 |

## 完整 P0–P3 清单

### P0

（无）

### P1

（无）

### P2

- **[P2] 标题行 portal 依赖 `columnMenuHost` ref 首次提交**：`useLayoutEffect` 依赖数组为 `[columnMenuHost]`，若未来 ref 指向的节点在无其它 state 变更时切换，可能一次渲染周期内仍用 overlay 分支；当前仅主输入 `inputTableMenuSlot` 稳定挂载，风险低。
- **[P2] 结果区/schema 表格列菜单仍在表格层 overlay**：`JsonTool.tsx` 结果 `JsonTablePreview` 未接 `columnMenuHost`，对象数组在结果区预览时列按钮仍在 `top-2 right-11`；若产品期望与主输入一致的全局面板标题对齐，需单独扩展（本次需求范围为主输入区）。

### P3

- **[P3] `JsonTool.test.mjs` 对 portal 的路径覆盖偏薄**：已 mock `createPortal`/`useLayoutEffect`，未断言 portal 宿主或 `columnMenuInOverlay` 类名切换，回归主要靠结构测试与手工/桌面观察。

## 上一轮标题行错位

**已消除**（主输入区 + 对象数组 + 表格预览开启时）：实现将列菜单 portal 到 `JsonEditorPane` 标题行，与表格预览切换按钮同一 flex 行。

## Nielsen（Operate 面板）

| # | Heuristic | Score |
|---|-----------|-------|
| 1 | Visibility of System Status | 3 |
| 2 | Match System / Real World | 3 |
| 3 | User Control and Freedom | 4 |
| 4 | Consistency and Standards | 4 |
| 5 | Error Prevention | 3 |
| 6 | Recognition Rather Than Recall | 3 |
| 7 | Flexibility and Efficiency | n/a |
| 8 | Aesthetic and Minimalist Design | 4 |
| 9 | Error Recovery | 3 |
| 10 | Help and Documentation | n/a |

**Total: 27/32 (Good)**

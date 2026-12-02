---
target: frontend/src/components/json-table/JsonObjectArrayTable.tsx
baseline: 61c0107
scope: 406f323..61c0107 + check P1 fix
commit_under_review: HEAD
total_score: 31
max_score: 40
na_heuristics:
p0_count: 0
p1_count: 0
target_identity: "JSON table manual column resize (main 61c0107)"
timestamp: 2026-12-01T10-36-00Z
slug: json-table-column-manual-resize-check-61c0107
---
⚠️ DEGRADED: single-context（herdr 子代理禁止再派评审子代理；未对运行中 TinkerKit 窗口截图）

# JSON 表格列头拖动调宽 · 检查（基线 61c0107）

## 评审范围

需求：`docs/requirements/2026-12-01-json-table-column-width.md` 条目 7–13。改动：`JsonObjectArrayTable.tsx`、`json-table-layer-store.ts`、`json-table-column-width.ts`、单测与 `json.css`、i18n。模式 Operate。先设计评审，后 `impeccable detect --json` 扫 `JsonObjectArrayTable.tsx`、`json.css` → `[]`。

## 设计健康（启发式 0–4）

| # | 启发式 | 得分 | 要点 |
| --- | --- | --- | --- |
| 1 | 状态可见性 | 3 | 手动/自动列宽无显式标识；`title`/筛选排序状态仍可辨 |
| 2 | 符合现实 | 4 | 拖边缘调宽、双击恢复、与电子表格一致 |
| 3 | 用户控制 | 4 | 松手一次性提交；拖动中 DOM 直写避免整表重算 |
| 4 | 一致性 | 3 | 手柄热区、筛选/排序与既有表头一致 |
| 5 | 错误预防 | 2 | 最小 56px 时排序钮仍可能被右侧手柄盖住（两 24px 图标+gap>内容区 40px） |
| 6 | 识别优于回忆 | 3 | 列名 truncate + title；无列宽说明文案 |
| 7 | 灵活与效率 | 3 | 大表自动列仍全量 canvas 测量；与虚拟滚动无关 |
| 8 | 简洁 | 3 | 手柄 hover 才显，信息密度可接受 |
| 9 | 错误恢复 | 4 | 双击恢复自动；pointer 取消回滚 DOM |
| 10 | 帮助 | 2 | 双击重置仅在 `title`，读屏只见 resize `aria-label` |
| **总分** | | **31/40** | **良好** |

## 可视化叠层

无截图。未在 JSON 表格预览页对运行实例截屏。

## 优先问题清单（P0–P3）

### [P1] 拖动时每帧写 layerStore 导致整棵预览重渲（已修）

- **现象**：`pointermove` → `updateLayer` → 全局 revision + `searchContext` 变化 + `useReactTable`/虚拟行连锁重渲。
- **修复**：拖动中 `applyJsonTableColumnWidthDom` 只改当前表 DOM 与 `aria-valuenow`；`pointerup` / `lostpointercapture` 一次 `setColumnManualWidth`；未变更宽度的自动列不冻结为手动；`pointercancel` 回滚 DOM。
- **文件**：`JsonObjectArrayTable.tsx`。

### [P2] 列宽 56px 时表头排序钮与右侧拖动手柄争抢热区

- **位置**：`.json-table-header-actions` + `.json-table-col-resize`（`json.css`）。
- **影响**：列拖到下限时排序图标部分被 8px 手柄叠盖；筛选钮通常不受影响。
- **本轮**：未改（需求锁定 56px 下限）。

### [P2] 读屏无法得知双击可恢复自动列宽

- **位置**：`aria-label`=`tableResizeColumn`；重置文案仅在 `title`。
- **本轮**：未改。

### [P2] jsdom `test:json-preview` stderr canvas 未实现噪音

- **本轮**：未改（`JsonObjectArrayTable.dom.test.mjs` 不在授权范围）。

### [P3] 仅自动列且 `columnWidths` 缺项时 `aria-valuenow` 回退 56 而 style 为 undefined

- **本轮**：未改。

### [P3] 手动列无上限时极宽列依赖横向滚动，无显式提示

- **本轮**：符合需求「不设上限」。

## 检测器

`impeccable detect --json` → `[]`。

## 验证命令（检查 worktree）

| 命令 | 结果 |
| --- | --- |
| `wails3 task common:frontend:run SCRIPT=build` | 通过（worktree 需 `frontend/node_modules` 链到主仓） |
| `wails3 task test:json-preview` | 40/40 |
| `cd frontend && node --test …column-width… …search…` | 25/25 |
| `git diff --check 406f323..HEAD` | 无问题 |

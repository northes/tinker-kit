---
target: frontend/src/components/json-table/JsonObjectArrayTable.tsx
baseline: 584dc91
scope: 151bcfe..584dc91 + check fixes
commit_under_review: 584dc91
total_score: 32
max_score: 40
na_heuristics:
p0_count: 0
p1_count: 0
target_identity: "json-table column width check (herdr/json-table-column-width-check-99298b68)"
timestamp: 2026-12-01T09-36-15Z
slug: frontend-json-table-column-width-check-99298b68
---
⚠️ DEGRADED: single-context（子代理单上下文；Wails/WKWebView 无 CDP）

# JSON 表格列宽（检查轮 · 99298b68）

## 评审范围

对照 `docs/requirements/2026-12-01-json-table-column-width.md`，基线合入 `584dc91`；检查修补：`json-table-column-width.ts`、`json-table-column-width.test.mjs`、`JsonObjectArrayTable.tsx`。模式 Operate。设计评审先读源码；随后 `impeccable detect --json` 扫 `JsonObjectArrayTable.tsx`、`JsonTableValueCell.tsx` → `[]`。

## 设计健康（启发式 0–4）

| # | 启发式 | 得分 | 要点 |
| --- | --- | --- | --- |
| 1 | 状态可见性 | 3 | 省略号 + `title`；筛选/排序无圆点；时间/展平仍有状态点 |
| 2 | 符合现实 | 4 | 按列最宽 + 上限 + 横向滚动符合电子表格心智 |
| 3 | 用户控制 | 3 | 悬停看全值；嵌套格内横滚；列宽跟设置字号（`--code-editor-font-size` style 变更） |
| 4 | 一致性 | 3 | 与既有表头控件、等宽单元格、304px 内容区 CSS 变量一致 |
| 5 | 错误预防 | 3 | 窄列现已计入表头 chrome（筛/排按钮），修复合入前短列控件易被遮 |
| 6 | 识别优于回忆 | 4 | 表头字段名 truncate + title；值单元格 title 同源展示文本 |
| 7 | 灵活与效率 | 3 | 全量测量在大表上有成本，但需求明确且与虚拟滚动解耦 |
| 8 | 简洁 | 3 | 固定 320 上限清晰；表头/数据同列锁宽增加密度 |
| 9 | 错误恢复 | 3 | 无单独「重置列宽」；改数据/格式会重算 |
| 10 | 帮助 | 3 | 依赖 tooltip，无额外说明文案（可接受） |
| **总分** | | **32/40** | **良好** |

## 可视化叠层

无截图。未确认本 worktree 对应运行中 TinkerKit 窗口停在 JSON 表预览；`agent-desktop status` 权限可用，本轮未做窗口级截图验收。

## 代码审查摘要

- **全量测量**：`collectJsonTableColumnWidths` 仅遍历传入 `rows` 与列计划，不依赖虚拟列表 DOM。
- **Observer**：`MutationObserver` 仅监听 `documentElement` 的 `style`（跟随字号）；无 `MutationObserver` 时（jsdom）跳过；卸载 disconnect。
- **字体**：有 `tbody td` 时用 `getComputedStyle` 与单元格一致；无表时用等宽回退栈。
- **圆点**：`jsonTableColumnHasSettings` 与 `json-table-search.test.mjs` 一致。

## 优先问题清单（P0–P3）

### [P1] 窄列表头未计入筛选/排序按钮宽度（已在本轮修复）

- **现象**：列宽只按字段名/单元格文本测量时，`id` 等短列总宽 < 表头 chrome，筛选/排序被 `th` 背景遮住。
- **修复**：`jsonTableColumnHeaderChromeContentPx` + `columnHasSettings` 传入 `collectJsonTableColumnWidths`，取 `max(数据, 表头标签+chrome)`。
- **文件**：`frontend/src/lib/json-table-column-width.ts`、`JsonObjectArrayTable.tsx`、单测。

### [P2] 主题切换（`classList` / `dataset.theme`）不触发列宽重测

- **位置**：`JsonObjectArrayTable.tsx` `MutationObserver` 仅 `attributeFilter: ['style']`。
- **影响**：若未来主题切换会改变单元格实际字体栈，列宽可能陈旧；当前字号路径已覆盖设置页字号。
- **本轮**：未改（非本次需求必达）。

### [P2] 表头字段名用单元格等宽字体测量

- **位置**：`collectJsonTableColumnWidths` 对 `headerLabel` 使用与 tbody 相同 `font`。
- **影响**：表头为 sans 14px/500，可能略估宽或估窄；通常数据列更宽，影响有限。

### [P2] jsdom DOM 测试仍打印 canvas `getContext` 未实现警告

- **位置**：`JsonObjectArrayTable.dom.test.mjs` 使用真实 jsdom canvas；`test:json-preview` 40/40 通过但有 stderr 噪音。
- **本轮**：未改（不在授权文件列表）。

### [P3] `json.css` 搜索命中注释仍写 44ch

- **位置**：`frontend/src/styles/tools/json.css` `.json-table-value-cell__text` 注释。
- **影响**：文档性过时；行为已用 304px 变量。

### [P3] 320/304 常量在 TS 与 CSS 双处维护

- **位置**：`json-table-column-width.ts` 与 `json.css` `--json-table-column-*`。

## 检测器

`impeccable detect --json` → `[]`（两处改动组件文件）。

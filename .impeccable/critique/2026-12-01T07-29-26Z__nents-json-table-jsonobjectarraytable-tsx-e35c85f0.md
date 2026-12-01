---
target: frontend/src/components/json-table/JsonObjectArrayTable.tsx
total_score: 31
max_score: 40
na_heuristics: 
p0_count: 0
p1_count: 0
target_identity: "file:/Users/northes/.local/share/herdr-agents/worktrees/d94b701a94d91f63/00af7cfb-6604-431e-8b0d-c5cf66226ce2/frontend/src/components/json-table/JsonObjectArrayTable.tsx"
target_fingerprint: "sha256:764c8c84ff131782cabf662d4fb5ab3a2b3e729f2dd039186161c3fbad43ff1f"
target_path: /Users/northes/.local/share/herdr-agents/worktrees/d94b701a94d91f63/00af7cfb-6604-431e-8b0d-c5cf66226ce2/frontend/src/components/json-table/JsonObjectArrayTable.tsx
timestamp: 2026-12-01T07-29-26Z
slug: nents-json-table-jsonobjectarraytable-tsx-e35c85f0
---
⚠️ DEGRADED: single-context（本轮禁止再派发子代理；Wails/WKWebView 无 CDP）

# JSON 表格表头筛选与排序（fda58eb）

## 评审范围

对照 `docs/requirements/2026-12-01-json-table-header-filter-sort.md` 与 `fda58eb`（`feat(json-table): add header filter and sort controls`，6 文件）：`frontend/src/components/json-table/JsonObjectArrayTable.tsx`、`JsonObjectArrayTable.dom.test.mjs`、`frontend/src/lib/json-table-filter.ts`、`frontend/src/locales/{zh-CN,en-US}.json`、`frontend/src/styles/tools/json.css`。模式 Operate。设计评审先读源码完成（笔记时间早于检测器运行），随后才跑 `impeccable detect`。

## 设计健康（启发式 0–4）

| # | 启发式 | 得分 | 要点 |
| --- | --- | --- | --- |
| 1 | 状态可见性 | 3 | 已筛选靠实心漏斗 + `--foreground`、排序靠图标与 `th[aria-sort]`；已筛选状态没有文字/`aria-pressed` |
| 2 | 符合现实 | 3 | 「筛选「列」」+ 值/计数两列对应电子表格的列筛选心智，双语齐全 |
| 3 | 用户控制 | 3 | 三态排序、清除筛选、全部取消勾选、Esc 关闭都保留；弹层内无全选/反选（需求已排除） |
| 4 | 一致性 | 3 | 复用 `Button variant=ghost size=icon-xs`、`Input`、`Checkbox`、`Popover`、`ScrollArea` 默认样式；但值/计数表头行比选项行多 4px 缩进 |
| 5 | 错误预防 | 3 | 搜索与计数让用户先看见再勾选；高基数列一次性挂载全部 Checkbox |
| 6 | 识别优于回忆 | 4 | 完整值列表 + 计数 + 弹层标题带列名，不需要记住列里有哪些值 |
| 7 | 灵活与效率 | 3 | 勾选立即生效且弹层不关闭，可连续多选；键盘要到搜索框需多一次 Tab |
| 8 | 简洁 | 3 | 每列新增两个图标按钮，4px 间距，窄列下与字段名争宽（字段名 truncate 兜底） |
| 9 | 错误恢复 | 3 | 筛选生效时始终有「清除筛选」；计数为 0 的值仍可选择 |
| 10 | 帮助 | 3 | 弹层底部提示「取消所有勾选即可清除本列筛选」；按钮 `aria-label`/`title` 带列名 |
| **总分** | | **31/40** | **良好，无阻断** |

## 设计特异性

**LLM：** 这次是给已有的高密度数据表补 Airtable 式列筛选，不是重塑视觉身份。选择「表头内联图标 + 弹层值列表」而不是「输入框式包含筛选」，让高基数列也能按值收敛，符合需求已定决策；弹层宽度沿用 `Popover` 的 `w-72`，长值靠 `truncate` + `title` 兜底，密度与工具整体一致。风险在最窄的列（如 `id`）：字段名 + 状态点 + 两个图标 + 4px 间距要吃满表头宽度，字段名会被截得只剩几个字符。

**确定性扫描：** `impeccable detect --json frontend/src/components/json-table/JsonObjectArrayTable.tsx`（另附 `frontend/src/styles/tools/json.css`、`frontend/src/lib/json-table-filter.ts`）均返回 `[]`，exit 0，无检测器条目、无误报可标。

**可视化叠层：** 不适用。Wails 用 WKWebView，无 CDP。`agent-desktop` 仅有一个运行中的实例（`/Users/northes/workspace/tinker-kit/bin/TinkerKit.dev.app`，pid 13760），窗口停在空白新标签页且构建产物与本分支不同，不能作为本分支渲染证据，本轮无截图。

## 总体印象

功能形状是对的：表头直接给控件、勾选即时生效、计数忽略自身列，右键菜单只剩列级配置。剩下的都是面板内部的秩序问题——同一弹层里表头行与选项行差 4px；整行会亮但只有 16px 的勾选框能点。

## 做得好的地方

- 计数用 `column.getFacetedRowModel()` 再按本列显示值聚合，天然满足「按其它列筛选、忽略本列」而不必自己写一遍过滤逻辑。
- 行号列不渲染控件，`showDot` 把排序/筛选/时间格式/展平统一成同一个状态点，表头不堆状态。
- 值列表的显示值走 `collectJsonTableDisplayValues`，时间格式化列在筛选里看到的就是单元格里看到的字符串。
- 弹层里搜索框、表头行、列表、底部提示都复用既有 `Input`/`ScrollArea`/`Button`，没有引入第二套视觉。

## 优先问题

### [P2] 值/计数表头行比选项行左右各多 4px

- **位置：** `frontend/src/components/json-table/JsonObjectArrayTable.tsx` 筛选弹层里的 `<div className="json-table-filter-row mx-1 …">` 与同文件 `choices.map` 的选项行；配套 `frontend/src/styles/tools/json.css` 的 `.json-table-filter-row { padding-inline: 8px }`。
- **为什么重要：** 表头行额外加了 `mx-1`，于是「值」比勾选框内缘右移 4px、「计数」比右侧数字右移 4px；同一张两列网格上，表头与数据列首尾都不共线。
- **修法：** 去掉表头行的 `mx-1`（或让选项行同样内缩 4px），保持两行同一 `padding-inline`。

### [P2] 整行高亮但只有勾选框可点

- **位置：** 同文件 `choices.map` 中用 `<label className="json-table-filter-row … hover:bg-muted/50">` 包住 `Checkbox` 与值文本。
- **为什么重要：** 行级悬停背景宣布「整行可点」，但 Base UI `Checkbox` 渲染成 `<button role="checkbox">`，`label` 对 button 不构成关联，点值文本没有任何反馈；多选时用户会反复点在无效区域。
- **修法：** 把切换交给行本身（行 `onClick`/`onKeyDown` 或让文本区成为 `Checkbox` 的点击区域），或去掉行级 hover 让可点范围与视觉一致。

### [P3] 筛选触发按钮的「已筛选」只有视觉差异

- **位置：** 同文件 `<PopoverTrigger … data-active={isFiltered || undefined}>`。
- **为什么重要：** 实心漏斗 + 前景色是唯一线索，屏幕阅读器只能听到 `aria-expanded`；用户无法从无障碍树得知「这一列正在筛选」。
- **修法：** 给触发器补 `aria-pressed={isFiltered}` 或把 `aria-label` 在筛选态下追加「已筛选」。

### [P3] 打开弹层后焦点不在搜索框

- **位置：** 同上 `PopoverContent`，未指定 `initialFocus`。
- **为什么重要：** 弹层默认把焦点放到 popup，键盘用户要再 Tab 一次才能打字，与「打开即搜索」的预期差一步。
- **修法：** `PopoverContent initialFocus={searchRef}`，或在搜索框上加 `autoFocus` 并保留 Esc 关闭。

### [P3] 高基数列一次性挂载全部勾选框

- **位置：** 同上 `ScrollArea` 内的 `choices.map`。
- **为什么重要：** 15rem 内滚动以「完整展示」为代价，几千个值时首帧要建几千个 Checkbox；这是需求已定的取舍，但值得记成已知上限。
- **修法：** 暂不改；若后续出现卡顿，再按需求决定是否给弹层列表上窗口化。

### [P3] 每列表头三个 Tab 停留点

- **位置：** 同文件 `renderHeader`（`ContextMenuTrigger` + 筛选 + 排序）。
- **为什么重要：** 5 列表格即 15 个停留点，键盘遍历成本翻倍。
- **修法：** 后续可考虑表头内 roving tabindex，方向键在字段/筛选/排序之间移动。

## 已验证不属于问题（避免下轮重复）

- 已筛选值即使被其它列筛到计数为 0，也仍在列表里（`choices` 取自全表 `distinctValues`，不随 faceted 行收缩），所以不会出现「无勾选却被筛选」的死角，提示文案成立。
- 弹层宽度固定 `w-72` 但有 `max-w-(--available-width)`/`max-h-(--available-height)` 夹取，窄窗口下不会被裁到不可用。
- 勾选后弹层保持打开：`JsonObjectArrayTable.dom.test.mjs` 用真实 Base UI Popover 断言了 `aria-expanded` 仍为 `true`。
- 行号列的 `th` 不渲染 `json-table-header`，符合需求条目 1。

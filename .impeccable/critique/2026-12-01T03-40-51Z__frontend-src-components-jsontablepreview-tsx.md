---
target: JSON 表格预览性能、全局查找与列工具
total_score: 33
max_score: 40
na_heuristics:
p0_count: 0
p1_count: 1
target_identity: "file:frontend/src/components/JsonTablePreview.tsx"
target_fingerprint: "sha256:worktree-herdr-json-table-check-c67230d"
target_path: frontend/src/components/JsonTablePreview.tsx
timestamp: 2026-12-01T03-40-51Z
slug: frontend-src-components-jsontablepreview-tsx
---
⚠️ DEGRADED: single-context (spawn_agent unavailable in this session)

# JSON 表格预览：行虚拟化、全局查找、列工具

## 评审范围

需求 `docs/requirements/2026-03-26-json-table-preview-performance-search.md`，实现提交 `c67230d`（feat(json): virtualize table preview and add column tools）。评审对象为 `frontend/src/components/JsonTablePreview.tsx`、`frontend/src/components/json-table/*`、`frontend/src/lib/json-table-search.ts`、`frontend/src/styles/tools/json.css` 中的相关规则。模式 Operate。先做设计评审（读源码判断层级、启发式、特异性），再跑 `impeccable detect --json` 与 audit。Wails 桌面壳为 macOS WKWebView，无 CDP，按 impeccable 的 Tauri 降级：设计评审 + 源码扫描，渲染态检查未运行。

## 设计健康

| # | 启发式 | 得分 | 要点 |
| --- | --- | --- | --- |
| 1 | 状态可见性 | 3 | 列头圆点只表达「该列有设置」，不区分排序/筛选/时间格式；查找计数在未跳转前显示 `0 of N` |
| 2 | 符合现实 | 4 | 行号始终是原始 JSON 数组下标；查找顺序等于筛选+排序后的可见行序 |
| 3 | 用户控制 | 4 | 输入不自动跳转；筛选在面板内可清除；跳转只展开不收起 |
| 4 | 一致性 | 3 | 查找条与编辑器查找面板同语言（Aa / .* / \b / 计数）；列头触发在修复前只能右键 |
| 5 | 错误预防 | 3 | 非法正则无命中且不报错；1000 命中截断；无「正则无效」的显式提示 |
| 6 | 识别优于回忆 | 3 | 文本筛选占位符说明了「不区分大小写」；右键列工具的发现性依赖圆点或既有习惯 |
| 7 | 灵活与效率 | 4 | Enter / Shift+Enter、上一个/下一个按钮、列内排序切换与清除 |
| 8 | 简洁 | 3 | 顶栏 8 个控件密度高，但对开发者工具可接受 |
| 9 | 错误恢复 | 3 | 筛选清除、排序清除、隐藏列可从列菜单恢复；无隐藏列列表提示 |
| 10 | 帮助 | 3 | 按钮有 title/aria-label；无「右键列头」类内联提示 |
| **总分** | | **33/40** | **良好** |

## 设计特异性（检测器前）

视觉语言沿用 JSON 工具既有体系：等宽字体、弱化的行号列（`json-table-row-index`，原始下标而非视觉序号）、`--chart-1/2/4` 类型着色、嵌套容器用 `color-mix(in oklch, var(--muted) 45%, transparent)` 的浅底板。没有引入通用卡片或新色板，特异性来自「表格 + 内联子树」这一结构本身，而不是装饰。层级上，行号最弱、值最强、容器标签居中调；查找条压在表格上方并与列选择按钮同排，属于工具型界面里正确的「查询优先于内容」。

## 机械证据

- `impeccable detect --json`（整仓）→ `[]`，退出码 0。
- `impeccable detect frontend/src/components/json-table --json` → `[]`。
- `impeccable detect frontend/src/styles/tools/json.css --json` → `[]`。
- 无 ignore 登记（未使用 `impeccable hooks ignore-value`）。
- 渲染态（对比度、实际居中效果、滚动动效）未检查：WKWebView 无 CDP，检测器无法扫 URL 或 `--cdp`。
- 截图：用 `agent-desktop screenshot --app TinkerKit` 截到正在运行的 TinkerKit 窗口（`/tmp/tinkerkit-current.png`），已包含查找条与列按钮，可作布局参考；但该实例是已安装运行版，无法确认等于本 worktree 构建，因此不作为本次改动的验收证据。

渲染观察到的事实：查找条横跨整行、上一个/下一个与 Aa/.*/\b/列 收在右端；行号列弱化且右对齐；数值列 `id` 与表头同向右对齐；容器列显示 `> {1 键}`。未发现错位；对比度与动效仍未验证。

## 审计评分

| # | 维度 | 得分 | 关键发现 |
| --- | --- | --- | --- |
| 1 | 可访问性 | 3 | 查找条有 aria-label / aria-live / aria-pressed；列头触发原本不可聚焦（已修） |
| 2 | 性能 | 3 | 行虚拟化 + 查找结果 memo；每个值单元格各自 `subscribeTable`，大表下订阅数等于可见单元格数 |
| 3 | 主题 | 4 | 全部走 token，无硬编码颜色 |
| 4 | 响应式 | 2 | 桌面工具，触摸目标 24–32px；查找条靠 `flex-wrap` 兜底 |
| 5 | 实现完整性 | 3 | 无设计系统漂移；`columnPlanId` / 列路径键在 `json-table-search.ts` 与 `JsonObjectArrayTable.tsx` 各有一份等价实现 |
| **合计** | | **15/20** | **Good** |

## 优先问题

- **[P0]** 无。
- **[P1]** 列头菜单触发是不带 tabindex 的 `div`，只能用鼠标右键打开，键盘用户无法排序、筛选、设时间格式、展平或隐藏列（不可达）。
- **[P2]** 命中高亮替换了原有 body，被高亮的单元格丢失 `json-table-string` / `json-table-number` 等类型着色。
- **[P2]** `.json-table-leaf-text` 的 44ch 省略号会截掉 44 字符之后的命中，居中后仍看不到高亮片段。
- **[P2]** 上一个/下一个按钮在 0 命中时仍可点击（no-op），没有禁用态。
- **[P2]** 行条纹按原始下标奇偶上色，排序后相邻行可能同色。
- **[P3]** 查找计数在未跳转时显示 `0 of N`，容易被读成「没有当前命中」。
- **[P3]** 列头圆点 `aria-hidden` 且不说明是哪类设置；需求只要求菜单内可见，故保留。
- **[P3]** 文本筛选输入只有占位符，没有可见 label（已有 aria-label）。
- **[P3]** `JsonTableColumnMenu` 渲染期直接 `layerStore.getLayer('')` 读快照，依赖父组件重渲染，不是订阅式。

## P0/P1 修复

- 列头触发补 `tabIndex={0}`、`role="button"`、`aria-haspopup`、`aria-expanded`，并让 Enter / Space / ArrowDown 打开菜单；打开状态提升为表级 `openColumnId`，右键行为不变。修复后 `tsc` 通过、`test:json-preview` 38/38、生产构建通过。

## 验证备注

- `wails3 task test:json-preview`：38 通过 0 失败（含新增 `frontend/src/lib/json-table-search.test.mjs` 7 例）。
- `wails3 task common:frontend:run SCRIPT=build`：通过（tsc + vite）。
- `wails3 task test:go`：通过（含 Config 默认值与反序列化用例，`jsonFlattenKeyValueColumns` 已不存在于 Go 代码）。
- `git diff --check`：通过。
- Prettier：`json-table-context.tsx` 与新增测试文件已格式化；`JsonTablePreview.tsx`、`JsonObjectArrayTable.tsx`、`JsonTableSearchBar.tsx`、`JsonTableValueCell.tsx`、`json-table-layer-store.ts`、`json-table-filter.ts`、`JsonTool.test.mjs` 在基线 HEAD 上就未通过 `prettier --check`，未整文件重排以免污染 diff。
- 待人工验收：点击列头打开菜单、键盘 Tab 到表头后按 Enter 开菜单、查找跳转后的居中效果与展开动画。
- 截图：`/tmp/tinkerkit-current.png`（运行中的 TinkerKit 窗口，非本 worktree 构建）。

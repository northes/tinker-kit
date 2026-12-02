# JSON 表格滚动时整表重算

## 现象

`tests/big-json.json`（约 492 行 × 17 列）打开表格预览后滚动明显卡顿，体感接近不可用。行虚拟化已经接上，可视区域并没有把 492 行都挂进 DOM。

## 根因

`useVirtualizer` 和 `useReactTable` 写在同一个 `JsonObjectArrayTable` 里。滚动时虚拟列表 `setState`，整张表跟着重渲。

同一次渲染里，`columnFilters: filterStateToTanStack(...)` 每次都是新数组。TanStack 的行模型按引用做缓存，筛选数组一变就把筛选和排序缓存丢掉，于是每帧对全部行重新筛选、排序。表头菜单也在这次渲染里对每一列 `rows.map` + `collectJsonTableDistinctDisplayValues`。

另外，单元格省略用了 `:has(.json-table-leaf-text)`。行被虚拟列表挂上卸下时，浏览器要对每个 `td` 做 `:has()` 匹配。

## 尝试与误区

- 只看 `getVirtualItems()` 的行数，会以为虚拟化没生效。卡顿来自滚动触发的整表重算，不是 492 行 DOM。
- 空查询的 `searchJsonTablePreview` 会直接返回，不是滚动热路径。
- `measureElement` 会读 `offsetHeight`，但在行模型缓存有效时只测量新进入视口的行。把它拿掉会让展开后的可变行高错位，不是这处卡顿的根因。

## 最终方案

- 可视行抽到 `JsonTableVirtualRows`。滚动只重渲这个子组件。
- `filterStateToTanStack` 的结果用 `useMemo` 稳住，依赖 `layerSnapshot.columnFilters`。
- 枚举筛选项只在该列菜单打开时收集。可展平字段按列计划记一次，不在每个表头渲染里重扫。
- 空值叶子补上 `json-table-leaf-text`，删掉 `:has()` 省略规则。

## 预防与检索关键词

滚动状态不要和 `useReactTable` 放在同一个组件。传给表格的 `columnFilters` / `sorting` / `columnVisibility` 必须稳住引用。

关键词：`JsonObjectArrayTable`、`filterStateToTanStack`、`useVirtualizer`、`getFilteredRowModel`、表格滚动卡顿、`:has(.json-table-leaf-text)`。

## 变更记录

- 2026-12-01：记下滚动重渲整表、筛选数组引用导致行模型缓存失效。
- 2026-12-02：记录 JSON 预览中 `.json-table-scroll` 内层滚动容器与虚拟器外层 viewport 不一致的根因；主表和展开的嵌套表统一使用预览 viewport，并以真实 `tests/big-json.json` DOM 回归覆盖中段滚动。列宽拖动时通过 OverlayScrollbars host 状态类淡出横向手柄，结束或取消时恢复。

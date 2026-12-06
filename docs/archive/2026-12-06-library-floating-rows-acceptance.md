# 文件目录方案 D 验收（历史）（2026-12-06）

本机环境为 macOS arm64、Node.js 26.14.0、Go 1.27.4、Playwright Chromium。所有前端、后端与浏览器测试均使用隔离临时目录、合成媒体与本地假模型，未触碰用户配置、真实媒体或外部模型服务。

## 变更要点

- **文件目录无框悬浮胶囊行（方案 D）**：工作区画布统一为 `#f7f8f8`，侧栏为 `#f2f4f3` 且移除右侧硬边框；移除文件目录概况、筛选、分页、表头与外层面板之间的全部通栏横线与外框；目录切换采用胶囊轨道，概况、筛选与分页控件采用无框白卡轻阴影，批量操作区采用浅绿圆角浮条。
- **单层无缝行卡**：每条记录由 `<tbody> <tr>` 本身绘制 12px 圆角、底色与整行阴影（行间距 6px），不使用 `<tr>` 伪元素也不给单个 `<td>` 投射阴影，避免匿名表格列导致的列错位以及悬停时的列间竖线分栏。
- **吸顶与窄屏兼容**：吸顶控制栏与可见表头使用不透明画布底色，提升表头列宽重置选择器优先级避免与 `library.css` 末列定宽规则冲突，补齐 600px 窄屏表头排序按钮 44×44 触控尺寸。
- **回归测试**：新增单元测试 `web/src/features/library/LibraryPage.test.ts`（加载/失败/空目录状态区分）及端到端测试 `web/e2e/library-rows.spec.ts`（静止/悬停/勾选/返回定位像素级无缝采样，及 1150/800/600px 吸顶遮罩、列边界对齐、溢出与触控尺寸验证）。

## 本机执行结果

| 命令 | 本机结果 |
| --- | --- |
| `npm --prefix web run format:check` | 通过 |
| `npm --prefix web run lint` | ESLint、Stylelint 均通过（0 errors / 0 warnings） |
| `npm --prefix web run typecheck` | 通过 |
| `npm --prefix web run test` | 23 个测试文件、77 项单元测试全部通过 |
| `npm --prefix web run build` | Vite 生产构建通过 |
| `go build -o bin/video-rename ./cmd/video-rename` | 构建通过，嵌入本次前端产物 |
| `npm --prefix web run test:e2e -- library-rows.spec.ts library-pagination.spec.ts library-status.spec.ts library-lifecycle.spec.ts multi-root-switcher.spec.ts accessibility.spec.ts control-hit-area.spec.ts inline-rename.spec.ts library-scan.spec.ts` | 9 个 E2E 文件、55 项用例全部通过（含 1440px/390px 无障碍 axe 零 serious/critical、24×24/44×44 触控面积、静止/悬停/多选/返回定位像素级无缝校验、吸顶与横向滚动 `< 1px` 列对齐） |

## 实测视觉复核与未执行范围

- 已在本地 Chromium 截取 1440px（悬停态、多选态、滚动吸顶态）与 600px 窄屏实测截图并逐项目视确认：无外框与通栏横线、悬停整行卡片无列间竖缝、吸顶遮罩不透底、列头对齐准确。
- 本次改动仅涉及前端样式、布局与文档，未修改 Go 业务逻辑或数据库结构，故未运行 Go 后端全量竞态测试、交叉编译及跨平台目标环境实测。

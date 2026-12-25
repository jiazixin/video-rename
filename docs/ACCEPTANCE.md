# 工作台操作与界面验收（2026-12-26）

基于 `9677418` 的本地改动，覆盖文件目录、运行与抽帧记录、计划与批次、设置、用量与分析。操作约定见[当前设计](DESIGN.md#当前-ui-约定文件目录行卡)，前次结果见[历史验收](archive/2026-12-25-library-history-acceptance.md)。

## 关键场景

- 目录跨页勾选、筛选后核对与移除、Shift 连选、符合条件的目标数和整目录范围分别验证。320 × 568 首屏可看到完整首行及主要操作，细节列在托盘内横向滚动，展开概况再收起保留选择。
- 行内改名覆盖中文输入法组词事件、UTF-8 字节边界、失焦草稿、取消和焦点返回。编号预览在 320 × 568 和 568 × 320 等视口可核对新旧名称。播放器核对窄屏控制条、倍速选项、音量方向键和失败重试。
- 运行记录区分成功后重新命名、失败后重试及已还原状态。验证全量重试不受筛选和勾选影响，清除前核对范围。批次链接覆盖返回时保留筛选与滚动，以及目标已清理的错误分支。
- 模型与计划核对同名配置、主机与兜底、目录完整路径、整库递归、按周时区校验和立即运行的版本前提。表单验证字段关联、底栏错误、取消与返回焦点。通知发送记录换页失败保留上次页码和配置草稿。
- 报表覆盖本地日期、夏令时切换日、无效区间、首次失败、刷新失败、同条件保留、切换条件不串用旧数据、图表缺测与零值、窄屏指标和键盘提示。

## 命令与结果

| 范围 | 结果 |
| --- | --- |
| Web 静态检查与单测 | `npm --prefix web run format:check`、`typecheck`、`lint` 通过。Vitest 29 个文件、96 项通过 |
| 生产构建 | 在隔离副本运行 `npm --prefix web run build` 和 `go build -trimpath -o bin/video-rename ./cmd/video-rename` 通过 |
| Chromium | `npm --prefix web run test:e2e -- --shard=N/4` 分四个独立端口运行。73、67、81、56 项全部通过，共 277 项。含 1440px、390px 的 axe 严重及以上问题检查和点击区域检查 |
| 定向复核 | 统一模型和计划的 Vue 表单引用方式后，Chromium 定向 22 项、WebKit 和 Firefox 各 64 项通过。与全套测试有重叠，不合并计数 |
| Go 静态检查 | `gofmt`、`goimports`、`staticcheck`、`go mod verify`、`go mod tidy -diff`、`go vet ./...` 及带 integration、scale 标签的 vet 通过 |
| Go 功能与竞态 | `go test -count=1 ./...` 通过。启用 CGO 的 `go test -race` 分两次覆盖全套，单独运行 `TestLargeDirectoryNumberingPreviewIsPaged`，其余包排除此例。媒体与命令入口的 integration 测试通过 |

收尾回归发现模型字段错误重复播报、批次日期标题跳级和对应断言滞后。修正后保留字段关联，补测主标题与日期层级。WebKit 的自动定位点击曾在导航前额外滚动，改为直接点击已居中的可见链接，保留返回误差小于 3px 的断言。测试入口见[工作台](../web/e2e/workspace-safety.spec.ts)、[运行记录](../web/e2e/history-selection.spec.ts)、[通知](../web/e2e/notification-pagination.spec.ts)与[用量](../web/e2e/usage.spec.ts)。

## 验证边界

本机为 macOS 15.8.3 arm64、Node.js 26.15.1、Go 1.27.5，使用 Playwright 1.65.0 的 Chromium 158.0.8127.18、Firefox 159.0 和 WebKit 27.2。涉及业务数据的测试使用隔离配置、临时 SQLite、合成媒体、真实 FFmpeg 与本地模拟接口。没有操作用户媒体、连接真实外部模型或发出真实通知。

WebKit 与 Firefox 只运行定向用例，未覆盖完整套件、实体手机、原生 Safari、真实输入法和人工读屏。其他目标仅做 Go 静态检查，未在 Linux 或 macOS amd64 上运行。此前在本机完成的两项规模夹具只涉及历史筛选和分析查询，不代表目标设备表现。未做部署或生产验证。

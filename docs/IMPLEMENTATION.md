# 开发与测试

应用是 Go 1.27.5 + Vue 3 / TypeScript + SQLite 的单实例服务。安装入口见 [中文 README](../README.md) / [English README](../README.en.md)，行为约定见 [当前设计](DESIGN.md)，文件归属见 [目录规范](../目录规范.md)。

## 模块入口

| 路径 | 职责 |
| --- | --- |
| cmd/video-rename、internal/app | 命令行、构建身份、生命周期、路由和 HTTP 参数处理 |
| internal/auth、config、storage | 会话与跨站校验、部署配置、SQLite、加密密钥和实例锁 |
| internal/library、rename、naming、domain、discovery | 索引、文件身份、无覆盖移动、编号、删除及恢复 |
| internal/job、scheduler、pipeline | 持久队列、动态并发、暂停/重试、Cron 和媒体处理链 |
| internal/libraryscan | 独立后台目录扫描、范围规范化、调度与停止 |
| internal/media、framecache、sampling | ffprobe/FFmpeg、采样、截图租约与容量控制 |
| internal/model、vision、prompt、systemsetting | 模型配置与协议、提示词及运行设置 |
| internal/notification、tokenusage、runstat、timebucket | 通知队列、请求账本、运行分析及两类分析共用的趋势分桶 |
| web/src | Vue 应用装配、业务页面、共享组件、技术模块及样式 |

部署 Config 与处理 TaskConfig 分离，任务快照不包含登录、部署路径或监听设置。HTTP 入口只负责装配与契约，列表查询归属记录领域；每个领域通过私有存储依赖访问数据库。Web 的 API、契约与标签位于 app；日期、大小与剪贴板位于 lib；业务状态靠近所属 features。`app/use-api.ts` 绑定页面请求生命周期与写入失败反馈，`app/use-route-state.ts` 管理可恢复的 URL query，`app/form-errors.ts` 将字段校验关联到具名控件；所有设计变量集中在 `styles/`，组件与业务样式只引用变量。

## 数据库与文件安全

- `internal/storage/schema.sql` 是唯一建表来源，当前结构号 **2026112301**。空数据库事务创建完整结构；打开已有数据库前只读核对版本号及表、索引、触发器的定义，不支持的结构（包括同版本号的结构差异）拒绝打开，不迁移、不自动重建。实体 ID 使用 AUTOINCREMENT。
- SQLite DSN 使用 WAL、FULL 同步、单写连接及 `_txlock=immediate`，最多四个只读连接。读池设置 `file:` 前缀、`mode=ro` 与 `query_only`；所有新连接启用外键和 5 秒 busy_timeout。连接不导出，Write/View 统一管理事务，CollectRows 统一处理重复的结果集消费、迭代和关闭错误。分页计数与数据使用同一快照，避免持有读连接时嵌套占满读池。
- 数据库符号链接解析到真实路径后选择锁和密钥；多硬链接数据库拒绝打开。SQLite 不放在网络盘。密钥、数据库与辅助文件的权限有回归检查。
- 请求读取及认证写入传播取消。有效会话续期最多等待写池 100 毫秒，失败不发新 Cookie；之后请求重试续期。登录失败计数与预算检查在同一锁内进行。
- 文件操作逐层打开父目录并拒绝符号链接，运行期核对所属媒体根的当前设备号与持久化 `r<root_id>:<inode>` 身份（跨设备子项归类为 `other`），文件还检查 size/mtime。Linux 使用 renameat2(RENAME_NOREPLACE)，macOS 使用 renameatx_np(RENAME_EXCL)，操作后同步目录并复核路径；prepared 写入后和移动后复核文件身份/大小/mtime，成功事务提交前再次核对，异常保留 prepared 并停止提交。
- 启动校验解析缓存受管目录与媒体、配置和持久状态的真实路径关系，禁止把持久数据放进自动清理命名空间；配置文件符号链接也核对目标。
- 条目终态与批次计数在同一事务内保存，持久化错误传播至工作池并停止派发。批次终态提交失败时报告失败；持续不可写则保留活动状态待重启恢复，并输出服务错误日志。
- 改名先持久化 prepared 日志再移动；编号使用冻结预览和两阶段移动。恢复按实际位置和身份判定，证据不足进入 review；统计缓存不参与文件安全判断。
- 文件指纹存储整数 `mtime_ns`，保留纳秒变化检测；接口展示与其他业务时间采用 `internal/timefmt` 的 UTC 固定毫秒格式。文件成功提交前的最终 stat/fstat 复核是已登记的窄范围事务例外，见双语 README；不在事务内遍历目录、读取文件内容或调用网络/进程。
- 管理员验证使用独立随机盐及 Argon2id（19 MiB、2 轮、并行度 1），认证组件不持有密码明文或快速密码摘要；会话令牌只存 SHA-256，密码变更使会话指纹失效。登录速率预算在密码派生前检查。
- POST 幂等结果持久化在 `request_results`，空响应也可重放；同键异请求拒绝。超限响应和处理函数 panic 都会结清预留；只有进程中途终止才留下未完成预留，它在保留期内拒绝同键请求、不因重启重做文件操作，并在 24 小时后与已完成记录一起过期。完整请求、保留容量与恢复语义见 [API](API.md)。

## 性能约束

目录扫描在文件操作全局锁外分两遍观测，每页最多 128 项、最多四个属性 worker；本地暂存 SQLite 复用于整轮扫描。暂存库为 WAL/NORMAL，进程结束后不复用；主库仍为 WAL/FULL。完整观测后短锁发布 generation，失败保留旧完整代。发布核对直接子项和祖先的索引证据，其他目录变化不会单独导致本目录失败。观测不一致完整重试一次，普通读取错误和取消不重试。

标记每批最多 128 个文件，在库锁内先完成逐文件任务占用回调，再在一个短读事务里检查待恢复操作、批量读取文件及其公共祖先；已读取的公共祖先在本批复用，读事务结束后仍对每个文件独立复核全部祖先和文件属性。索引快照不跨批次复用，文件 I/O 不占用读事务或写连接；标记短事务提交后才报告进度。递归标记整次复用一个 `DirectoryScanner` 暂存库刷新目录，结束日志 `mark_finished` 的刷新/复核子阶段字段见 [运行与恢复](operations.md)。后台标记结果缓存最多 128 条、终态保留最多一小时；断线恢复只查询原键，结果回收后需重新选择。编号任务每次查询续租，超过 20 秒未查询时停止；任务结果最多保留 64 条、结束后一小时，满时淘汰最早结束的结果，不淘汰运行中的任务。单目录编号的预览响应只带前 100 项，其余分页读取；提交与目录编号共用编号任务。

编号预览、提交和恢复在文件操作全局锁内核对冻结状态。等待锁时响应取消；目录观测每批最多读取 128 项，并在批次和条目之间检查取消，诊断扫描也使用相同约束。快照继续按文件名排序并保存当前第 5 版格式。已经进入内核的文件系统调用仍须先返回，不能把此处的上下文检查当成对阻塞 NAS 调用的强制中断。

目录进度缓存只保存直接子项计数，最多 8192 个目录，按事务触发器修订号失效后合并目录树。报告与选项共用 8 MiB / 32 项 LRU，按同一事务 report_revision 失效；大报告不缓存。统计由 SQL 筛选并流式汇总，精确分位数仍保留数值样本。

历史模型来源和 token 汇总按 entry/item 查找，相关测试检查 EXPLAIN QUERY PLAN。`sqlite_autoindex_token_usage_records_1` 对应 `(item,attempt)` 唯一约束，修改约束时同步指定该索引的查询和回归。外键反向、活动队列、日志排序、候选清理和分析时间均有索引验证。

截图缓存以增量账目维护容量；设置读取原子统计快照，不等待截图校验/删除持有的工作锁。批次详情目录汇总覆盖整批，按提交时目录排序后分页；终态运行记录完成最后一次读取后停止轮询。处理中筛选读取 job 内存中的逐项阶段（`internal/job/live.go`），并在同一请求中返回最近结束的 20 项。目录页有交互时延后应用更新，保留选择、编辑与播放状态。

首次统计、精确总数、深 OFFSET、包含搜索及全历史分位数仍有随数据量增长的成本。编号提交前逐项复核完整文件身份，NAS 元数据延迟会延长这段最终写事务；提高队列容量不等于提高磁盘或模型吞吐，真实 NAS 延迟与并发解码内存需要单独测量。

## 本地开发与完整回归

从仓库根执行。Go 编译嵌入 `web/dist`，因此必须先构建 Web；不提交或复制构建产物。

```bash
npm --prefix web ci
npm --prefix web run format:check
npm --prefix web run lint
npm --prefix web run typecheck
npm --prefix web run test
npm --prefix web run build
go mod verify
go mod tidy -diff
go test -count=1 ./...
CGO_ENABLED=1 go test -race -count=1 -timeout=15m -skip '^TestLargeDirectoryNumberingPreviewIsPaged$' ./...
CGO_ENABLED=1 go test -race -count=1 -timeout=15m -run '^TestLargeDirectoryNumberingPreviewIsPaged$' ./internal/app
go vet ./...
go vet -tags=integration,scale ./...
go run honnef.co/go/tools/cmd/staticcheck@v0.8.2 ./...
go run golang.org/x/vuln/cmd/govulncheck@v1.9.0 ./...
go test -tags=integration -count=1 ./internal/media ./cmd/video-rename
go build -o bin/video-rename ./cmd/video-rename
npm --prefix web exec -- playwright install chromium
npm --prefix web run test:e2e
```

开发时先启动 Go 服务，再运行 `npm --prefix web run dev`，Vite 将 `/api` 代理到 127.0.0.1:8080。前端由 Prettier 管理格式，`typecheck` 单独执行严格类型和未使用变量/参数检查，`build` 仅执行 Vite 生产构建；CI 显式依次调用各检查。

Go 测试需要临时目录和本地 HTTP 监听权限。浏览器串行使用隔离服务器 **18790**、临时数据库、合成媒体、真实 FFmpeg 和本地假模型；不要占用该端口或复用真实服务。截图和 trace 在被忽略的 `web/test-results/`。

任务创建与处理标记的交错回归在 `internal/job/marks_concurrency_test.go`，已包含在默认 Go 测试中。用通道控制真实 Busy 检查、Create 入队、候选入队和分析返回的顺序，核对任务计数、标记、文件及操作记录；使用临时文件、隔离数据库和假分析回调，不调用外部模型。单独重复验证：

```sh
go test -run '^TestProcessedMarkAndCreateInterleavings$' -count=50 -timeout=3m ./internal/job
CGO_ENABLED=1 go test -race -run '^TestProcessedMarkAndCreateInterleavings$' -count=20 -timeout=3m ./internal/job
```

不可信输入的 Fuzz 种子与解析器同包，放在 `testdata/fuzz/`。CI 每类执行 10 秒，本地可延长；短时通过不代表穷尽输入空间：

```bash
go test ./internal/config -run '^$' -fuzz '^FuzzConfigurationYAML$' -fuzztime=15s -parallel=2
go test ./internal/media -run '^$' -fuzz '^FuzzProbeJSON$' -fuzztime=15s -parallel=2
go test ./internal/naming -run '^$' -fuzz '^FuzzCleanTitle$' -fuzztime=15s -parallel=2
go test ./internal/vision -run '^$' -fuzz '^FuzzModelResponse$' -fuzztime=15s -parallel=2
```

覆盖率另行生成：

```bash
mkdir -p coverage
go test -count=1 -coverprofile=coverage/go.out ./...
go tool cover -func=coverage/go.out
```

## 数据库规模与性能测试

```bash
# 30万索引、5万分页、2万标记/编号、提交、来源筛选、10万条目/请求统计
go test -tags=scale -run '^TestScale' -count=1 -timeout=15m -v ./internal/library ./internal/job ./internal/app ./internal/runstat
# 50万文件标记、53万文件/10000目录标记（首次与已有索引）、53万文件/111目录扫描；顺序执行
go test -tags=integration,scale -run '^TestScaleLarge' -count=1 -timeout=15m -v ./internal/library
# 已有索引的递归标记基准；1或100目录，每目录53个真实临时文件
go test -run '^$' -bench '^BenchmarkProcessedMarks$' -benchtime=3x -count=3 -benchmem ./internal/library
# 单独运行多目录规模用例；日志带阶段耗时，另检查精确计数、完整性与外键
go test -tags=integration,scale -run '^TestScaleLargeProcessedMarksManyDirectories$' -count=1 -timeout=15m -v ./internal/library
# 完整历史筛选接口基准（夹具生成不计时）
go test -tags=scale -run '^$' -bench '^BenchmarkHistoryModelSource$' -benchtime=1x -count=1 -benchmem ./internal/app
# 11000条缓存账目保留检查（不含真实媒体和磁盘删除）
go test -run '^$' -bench '^BenchmarkCacheSweepRetained$' -benchtime=1x -count=1 -benchmem ./internal/framecache
```

普通规模测试预留至少 2 GB 临时空间，超大规模建议至少 5 GB。规模测试检查精确计数、候选清理及 SQLite 完整性/外键，不纳入默认快速测试。避免并行运行其他重负载后再作速度对比；首次索引与已有索引分开报告，不把已有索引当作冷文件系统缓存。library 基准没有装配 job 任务占用回调；后台标记与占用规则另由 app/job 测试覆盖。本机合成数据结果不代表 SMB/NFS 实际吞吐。

## 依赖维护与构建版本

前端使用 Vite 8、plugin-vue 6、vue-tsc 3。TypeScript 固定 **6.0.3**：2026-11-11 临时换装 TypeScript 7.0.2 实测，vue-tsc 3.3.14 仍无法加载 `typescript/lib/tsc`（`ERR_PACKAGE_PATH_NOT_EXPORTED`），ESLint 也无法加载 typescript-eslint 8.72（其声明的范围是 `>=4.8.4 <6.1.0`）。不使用私有 API 补丁或关闭类型检查；两者都支持后再验证 TypeScript 7。构建使用 `vite/client` 声明导入的样式类型。

Vite 不低于 **8.3.7**：8.3.0–8.3.6 受 [GHSA-p4f5-76q4-ffq7](https://github.com/vitejs/vite/security/advisories/GHSA-p4f5-76q4-ffq7) 影响，开发服务器对外监听时可被远程执行代码。本项目的 `dev` 脚本只监听 127.0.0.1，发布的二进制不包含 Vite；开发时不要改成对外监听。

2026-11-11 `npm audit` 报 14 条 moderate，全部来自开发工具链里的 `minimatch`（[GHSA-g3hv-75wg-m249](https://github.com/advisories/GHSA-g3hv-75wg-m249)，11.0.1 修复）和 `glob`（[GHSA-3g3m-2fjr-6pw4](https://github.com/advisories/GHSA-3g3m-2fjr-6pw4)，14.0.2 修复），经 ESLint、typescript-eslint 和 `@vue/test-utils` 引入；`npm audit --omit=dev` 为 0。ESLint 10.14.0 仍依赖 minimatch 10.x，上游没有可用的修复版本。不要运行 `npm audit fix`：实测它把 `@vue/test-utils` 从 2.5.1 降到 2.4.11、`glob` 从 13 降到 10，只少一条告警；`--force` 则降到 ESLint 9。

升级依赖时不采用发布不足两天的版本（安全修复除外），用 `npm install --before=<日期>` 让传递依赖也按同一时间解析，再用 `npm ci` 确认锁文件可复现。

YAML 使用 YAML 团队维护的 `go.yaml.in/yaml/v3`，不再依赖已归档的 `gopkg.in/yaml.v3`。SQLite 升级时沿用其要求的 libc 版本，并重新执行索引、持久化、竞态和规模测试。

2026-10-28 核对 `go list -m -json github.com/robfig/cron/v3@latest`，最新稳定版仍为 v3.0.1（2020-01-04）。[官方仓库](https://github.com/robfig/cron) 未归档，但默认分支最近提交仍是 [2021-01-06 的 bc59245](https://github.com/robfig/cron/commit/bc59245fe10efaed9d51b56900192527ed733435)，不能据此称为活跃维护。当前仅使用五段表达式解析与 Next 计算，调度与生命周期由本项目管理；保留此依赖并记录维护停滞风险，漏洞或时区语义缺陷是重新评估的触发条件。

密码派生新增 `golang.org/x/crypto v0.58.0` 的 Argon2id 实现（Go 项目维护、BSD-3-Clause），避免自行实现密码散列。其依赖约束同步提升 x/sys 至 v0.49.0、x/text 至 v0.43.0；使用固定版本重新执行模块校验、跨平台构建与漏洞检查。

当前 x/crypto 模块被 [GO-2026-5932](https://pkg.go.dev/vuln/GO-2026-5932) 标记的范围是已停止维护的 OpenPGP 包。本项目只导入 Argon2id 及其依赖，没有导入 OpenPGP；`govulncheck -show verbose` 应区分模块告警与实际导入包/可达符号结果，不能笼统写成整个依赖树零告警。

```bash
npm --prefix web outdated
npm --prefix web audit
go list -m -u all
go run golang.org/x/vuln/cmd/govulncheck@v1.9.0 ./...
```

版本与安全检查需要联网，结果仅代表执行时的公告数据库。依据：[YAML 维护声明](https://github.com/yaml/go-yaml)、[Vite 支持范围](https://vite.dev/releases)、[Vue 类型工具](https://github.com/vuejs/language-tools/tree/master/packages/tsc)。

Go 最低版本为 **1.27.5**。该补丁修复了本项目在 Go 1.27.4 上由 `govulncheck` 检出的四项可达标准库漏洞，涉及 HTTP/2、`net/http` 和 `encoding/json/v2`（[GO-2026-7052](https://pkg.go.dev/vuln/GO-2026-7052)、[GO-2026-7051](https://pkg.go.dev/vuln/GO-2026-7051)、[GO-2026-7049](https://pkg.go.dev/vuln/GO-2026-7049)、[GO-2026-7038](https://pkg.go.dev/vuln/GO-2026-7038)）。CI 从 `go.mod` 读取 Go 版本。已部署的程序需要重新构建并替换二进制文件。详见 [Go 发布记录](https://go.dev/doc/devel/release#go1.27.minor)。

GitHub Actions 使用 Node.js **26**（2026-10-28 起为 LTS；24 已于 2026-10-20 进入维护期），并设置 `check-latest: true`，每次运行取该主版本最新补丁（如 2026-10-21 的 26.12.1 安全版本），不使用 runner 预装缓存中可能落后的版本。本地构建仍只要求 `web/package.json` 声明的 Node.js ≥ 26.0。依据：[Node.js 发布计划](https://github.com/nodejs/Release)、[setup-node check-latest](https://github.com/actions/setup-node#check-latest-version)。

构建版本按以下优先级确定：有效的 `-ldflags '-X main.version=…'` 显式注入 > Go 构建信息中的主模块版本 > 12 位提交号 > `dev`。覆盖值和模块版本先去除首尾空白，空值、`dev`、`(devel)` 不覆盖可用信息。版本输出与启动日志保留可取得的提交号和 `modified` 标记；缺少 VCS 信息不代表已核验干净状态。运行时不调用 Git，`--version` 不读取配置、不打开业务数据库或启动服务。

普通 Git 构建直接使用 Go 自 [1.24](https://go.dev/doc/go1.24#go-command) 起写入的主模块版本，不通过额外脚本解析 tag。新发布 tag 使用 `v主.次.修订`，例如 `v1.2.0`，预发布使用 `v1.2.0-rc.1`；不带 `v` 前缀的 tag（如 `1.1`）不是 Go 模块版本，构建会忽略。精确有效 tag 显示对应版本，其余提交保留 Go 的伪版本，未提交修改保留 `+dirty`。模块路径的主版本与子目录前缀须满足 [Go 模块版本规则](https://go.dev/ref/mod#vcs-version)。

在带 Git 元数据的检出中，先完成上述 Web 构建，再以包路径编译；`-buildvcs=true` 要求 Go 在无法取得所需 VCS 信息时报告错误：

```bash
go build -buildvcs=true -o bin/video-rename ./cmd/video-rename
./bin/video-rename --version
# 交叉编译只验证构建，不证明 Linux 实机运行
GOOS=linux GOARCH=amd64 CGO_ENABLED=0 go build -buildvcs=true -o bin/video-rename-linux-amd64 ./cmd/video-rename
```

Docker 上下文或源码包缺少 `.git` 时允许显式注入。先设置与实际源码对应的 `release_version`；不硬编码正式版本作为默认值，仍须先安装并构建 Web：

```bash
go build -ldflags "-X main.version=${release_version:?请先设置实际源码版本}" -o bin/video-rename ./cmd/video-rename
./bin/video-rename --version
```

无 Git 且未注入时显示 `dev`。普通 Git 构建不使用 `-buildvcs=false`，否则会丢失 Go 自动版本和 VCS 信息。版本只基于本地可见的提交历史与 tag；发布检出应带完整历史与标签，浅克隆或缺少标签时先补全，不能把伪版本误当作正式发布。构建不自动拉取或创建标签。

构建版本集成测试使用临时 Git 仓库和源码包，执行真实 `go build`，不改动本仓库标签。需要 Go、Git 和已构建的 Web 资源：

```bash
go test -tags=integration -run '^TestBuildVersion$' -count=1 -v ./cmd/video-rename
```

Web 私有包不独立发布。数据库结构号、缓存命名空间与编号快照版本有独立存储语义，不随应用版本变化。`web/public/favicon.ico` 是由 `web/public/logo.png` 生成并提交的静态资源（16–256px 多尺寸，圆角比例与工作台品牌标记一致）；更换 logo 时需同步重新生成。

## CI 与发布

CI 使用 GitHub Actions，配置只在 `.github/workflows/` 维护，步骤与上文原生命令一致，Action 均按提交固定并在注释中标明已核对的 tag：

- `ci.yml`：推送 `main` 和 Pull Request 时运行。`web` 依次执行 Prettier、ESLint / Stylelint、严格类型检查、Vitest、生产构建及生产依赖审计；`go` 先构建 Web，再依次执行 `go mod verify`、`go mod tidy -diff`、gofmt、goimports、全部 8 个发布目标的 `go vet`、带标签 vet、staticcheck、常规 `go test -race`、govulncheck，再运行四类输入解析的短时 Fuzz 和安装 FFmpeg 后的 `-tags=integration` 媒体与构建版本测试；`e2e` 构建 `bin/video-rename` 后在 Chromium 中运行完整 Playwright，失败时上传 `web/test-results/`；`release-snapshot` 执行 `goreleaser check` 和快照构建。CI 中 macOS 只做交叉 vet 与交叉编译，未在 CI 中实机运行。
- Go 竞态测试按同一个 `GO_HEAVY_TEST_PATTERN` 分成互补的两组：`go` 使用 `-skip` 排除 8,003 文件的 `TestLargeDirectoryNumberingPreviewIsPaged`；独立的 `go-heavy` 作业通过 `-run` 执行该用例。两组均保留 `CGO_ENABLED=1 -race -count=1`，测试包显式超时为 15 分钟；作业上限分别为 40 分钟（含交叉 vet、漏洞扫描、Fuzz 与集成测试）和 25 分钟（含安装与编译）。重型用例的等待截止不再被其他 app 测试消耗，断言和测试数据规模不变。独立作业会额外安装依赖并构建 Web，但不与常规测试争用同一 runner；任何一组失败仍使 CI 失败。
- `release.yml`：推送 `v主.次.修订` 或 `v主.次.修订-预发布` tag 时运行，不使用依赖或构建缓存。先构建一次并核对 `--version` 精确等于 `video-rename <tag> (revision=<12位提交号>)`，再由 GoReleaser 构建并上传 Release。

[.goreleaser.yaml](../.goreleaser.yaml) 先执行 `npm --prefix web ci --ignore-scripts` 与构建，再以 `CGO_ENABLED=0 -trimpath` 构建 linux amd64/arm64/ppc64le/s390x/riscv64/loong64 与 darwin amd64/arm64；32 位目标无法编译。不注入 `-X main.version`，版本由 Go 从检出的 tag 写入。输出在被忽略的 `bin/release/`，避免根 `dist/` 让工作区变脏。每个归档的根目录仅包含 `video-rename`、`LICENSE` 和 `config.example.yaml`。SHA-256 校验清单 `checksums.txt` 单独发布。本地预演：

```bash
go run github.com/goreleaser/goreleaser/v2@v2.18.3 check
go run github.com/goreleaser/goreleaser/v2@v2.18.3 release --snapshot --clean
```

发布前确认 `main` 的 CI 通过，再创建并推送标准 tag（如 `git tag v1.0.0 && git push github v1.0.0`）。交叉编译产物只证明可构建，不代表目标架构实机运行。

最新实测及未覆盖环境见 [验收记录](ACCEPTANCE.md)，历史方案和旧测量在 `archive/`。

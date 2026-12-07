# 文件目录方案 A 首次验收（历史，2026-12-06）

本次核对以 `b848812` 为基线，在 macOS arm64、Node.js 26.14.0、Go 1.27.4、Playwright Chromium 上执行。所有测试使用隔离临时目录、合成媒体与本地假模型，未触碰用户配置、真实媒体或外部模型服务。视觉约定见[当前设计](../DESIGN.md#当前-ui-约定文件目录行卡)，上一版结果见[方案 D 历史验收](2026-12-06-library-floating-rows-acceptance.md)。

## 本机执行结果

| 命令 | 结果 |
| --- | --- |
| `npm --prefix web run format:check` | 通过 |
| `npm --prefix web run lint` | ESLint、Stylelint 通过（0 errors / 0 warnings） |
| `npm --prefix web run typecheck` | 通过 |
| `npm --prefix web run test` | 23 个测试文件、78 项单元测试全部通过（含当前排序列、键盘切换升降序、多选列、读取中/失败/重试与空目录） |
| `npm --prefix web run build` | Vite 生产构建通过 |
| `go build -o bin/video-rename ./cmd/video-rename` | 构建通过，嵌入本次 Web 资源 |
| `npm --prefix web run test:e2e -- e2e/library-rows.spec.ts e2e/accessibility.spec.ts e2e/control-hit-area.spec.ts e2e/inline-rename.spec.ts e2e/library-pagination.spec.ts e2e/library-status.spec.ts e2e/library-lifecycle.spec.ts e2e/multi-root-switcher.spec.ts e2e/library-scan.spec.ts` | 9 个 E2E 文件、62 项用例全部通过（含 1920/1440/1150/800/600/390px 六种视口吸顶圆角遮罩与双表头 `< 1px` 列对齐、1440px/1920px 默认与多选 8 列均无横向裁切、行卡四态像素级无缝校验、600px/390px 44px 触控尺寸、长文件名省略与内联重命名、失败重试与空状态托盘定位、1440px/390px axe 无障碍零 serious/critical 及 24×24 可点区校验） |

从主题变量读取 sRGB 值并按相对亮度计算，表头文字与托盘的对比度为 7.12∶1，激活排序文字与白色胶囊的对比度为 5.66∶1。

## 实测视觉复核与未执行范围

- 已在本地 Chromium 截取 1440px（默认 7 列悬停态、多选 8 列态、滚动吸顶态）与 390px 窄屏实测截图并逐项目视确认：柔和灰绿托盘（16px 圆角 + 柔边）完整包裹表头与行卡；1440px 下收敛表格最小宽度至 `1020px` 与单元格左右内边距至 `14px` 后，默认与多选态两侧 12px 圆角及「操作」列均无裁切；表头排序胶囊图标同排居中；吸顶圆角背后画布衬底完整遮挡滚动行。
- 本次改动仅涉及前端样式、组件测试与文档，未修改 Go 业务逻辑或数据库结构，故未运行 Go 后端全量竞态测试、交叉编译及 Safari/Firefox/跨平台实机测试。

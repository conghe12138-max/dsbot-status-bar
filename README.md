# DS Bot 独立状态栏 · 0.2.2

面向 DS Bot 0.4.13 的独立只读状态栏，位于胶囊输入框**正下方**。透明底、无边框、无阴影，居中并与输入框对齐。窄屏保留原五项核心指标，订阅额度折叠显示。

## 三组指标，点击查看明细

| 图标 | 主栏示例 | 点击后显示 |
| --- | --- | --- |
| 仪表盘 | `N 轮 M 步 · X tok/s` | **会话统计**：轮数、步数、模型用时、工具调用用时、首 token 平均耗时、输出速度。 |
| 数据库 | `X tok · 缓存命中 X%` | **Token 用量**：精确总量、缓存命中率、未缓存输入、缓存读取、缓存写入、输出。 |
| 进度圆环 | `X%` | **上下文已用**：百分比、估算用量与窗口容量、彩色分段进度条，以及系统提示词、工具定义、对话消息的估算用量。缺少分类数据时仅显示单色进度条，不补造明细。 |

三组图标在有明细时均可点击。浮层优先向上展开，不锁定窗口操作，随明暗主题变化；再点同一图标、点击外部或按 Esc 即可关闭。按 Tab 移动焦点，按 Enter 或空格打开或关闭；圆环及文字被截断的指标可悬停查看提示。图标按 DSH 原生 SVG 规格绘制：14×14 px，仪表盘和数据库描边 1 px，圆环 2 px。

## 自动发现订阅额度与只读边界

原五项使用 DSH 的只读数据（投影）：会话统计 `sessionStats`、Token 用量 `tokenUsage`、上下文压力 `contextPressure`、上下文分类 `contextBreakdown`。不读取聊天正文，不写入会话、配置或存储。真实零值显示 `0`，缺值或无效值显示 `—`。

订阅额度支持**自动发现后台已登录的本地 Agent 与已配置的云端服务**：

- **本地 Agent 动态发现**：通过宿主只读接口 `local-agents` 识别已登录或在用的本地 Agent（如 Codex、Antigravity、Claude Code、Grok 等），未安装或未登录的服务自动隐藏；对支持额度的 Agent 按需通过宿主 `local-agent-quotas`（复用宿主 60 秒内存缓存）读取实时百分比、分组进度条与重置时间；同服务多配置取最低有效余量。
- **云端额度与余额统一展示**：当已在设置页配置 `DSBOT_OPENCODE_USAGE_KEY` 时自动纳入 **OpenCode Go**（5 小时／周／月三档进度条、底栏最低剩余百分比、重置时间与订阅有效期）与 **OpenCode Zen**（底栏保留 2 位小数的美元可用余额，浮层列明可用余额、账户余额与信用额度）；当满足 DeepSeek 官方 API 条件时自动纳入余额展示。未配置的服务不占位且零请求；**DeepSeek 账号版**保持彻底隐藏与零请求。
- **Claude Code 与无接口 Agent**：若登录 Anthropic 官方 OAuth 则正常显示百分比；若底层配置指向 OpenCode 且无官方 OAuth，仅做域名级布尔核验（不读密钥或路径），浮层标注「走 OpenCode 计费（见 OpenCode Go / Zen）」，不重复占底栏。其余已登录但无公开额度接口的本地 CLI 归入浮层底部默认折叠区，不编造数值。
- **北京时间与刷新节流**：所有重置时间与有效期统一按 `Asia/Shanghai` 格式化为北京时间（有效期带年份），界面无 `UTC` 拼接。进会话首次可见自动拉取 1 次并受 **3 分钟内存缓存节流**，无后台定时轮询；点击浮层内 **「↻ 刷新额度」** 或在设置页保存／清除凭据后立即失效缓存重拉最新值。
- **底栏筛选偏好**：浮层上半区勾选框控制底栏显示，隐藏服务 ID 保存至浏览器 `localStorage` 单键 `dsbot-status-bar.quota.hidden.v1`，不含额度、会话或凭据。

## 设置页：版本与更新 + OpenCode 只读 Key

安装并启用插件后，可在 **设置 → 独立状态栏**（以及 **插件 → 已安装 → 独立状态栏** 自动内嵌页）管理版本更新与 **OpenCode 只读 Key**：

- **插件版本与在线更新**：卡片展示构建期注入的当前版本号，仅在打开设置页时按同源公开协议 `dsh-market/update-api/v1` 探测插件市场能力，支持「检查更新」「一键更新」「进度与校验查看」「失败重试/回滚」；是否显示「立即重启」按钮严格依据服务端 `capabilities.restart.supported`（桌面端或受守护进程托管时自动隐藏并提示手动重启）。未安装插件市场或接口不可用时安静降级，仅提示前往插件详情页或插件市场更新；插件冷启动与会话页零请求、零定时器。
- **固定宿主凭据引用**：仅绑定单一引用名 `DSBOT_OPENCODE_USAGE_KEY`，由插件后端封装宿主 `credentials` 服务执行单向保存与清除，不支持任意自定义键名，不借用模型推理 Key，也不读取 Bot 保险箱。
- **只写零回显**：输入框为密码模式（`type="password"`、`autocomplete="new-password"`），界面仅展示「已配置 / 未配置」状态，不回显明文或掩码片段；保存、清除或页面卸载后立即清空输入态，并同步失效前端与后端额度缓存。
- **存储说明**：凭据随 DS Bot 宿主本地凭据服务写入 `<DSH_HOME>/.credentials.yaml`（与官方模型及网页搜索 API Key 同库同级），不写入插件配置文件或浏览器存储。未配置或清除后，Go 与 Zen 立即恢复零请求。

## 图标与商标

Codex 与 Antigravity 使用 DS Bot 内嵌的厂商图标，Claude 矢量来自 Simple Icons 16.36.0（CC0-1.0），均只用于识别对应服务。OpenAI、Anthropic、Google 的商标归各自所有者；本项目的 MIT 许可只覆盖本项目代码，不授予第三方商标权。Grok 使用文字徽章 GX，OpenCode Go、OpenCode Zen 与 DeepSeek 使用独立 SVG 徽标。

## 安装、升级与回滚

1. 若已启用原版 `@bananiceee/dsh-status-bar` 或旧桥接插件，请先禁用或卸载，避免重复显示。
2. 可通过 DS Bot 插件管理器从 npm 安装或更新 `dsbot-status-bar`，也可下载同版 Release 压缩包 `dsbot-status-bar-0.2.2.tgz` 手动安装。
3. 进入 Bot 会话检查输入框正下方的状态栏（普通或纯净模式不显示），或直接打开「设置 → 独立状态栏」配置 OpenCode 只读 Key。

- **升级**：在 DS Bot 插件管理器点击「更新」原地升级，或先禁用并卸载旧版再安装新版 `.tgz`。
- **回滚**：先禁用并卸载当前版本，再装回此前使用的版本。
- **卸载**：通过插件管理器禁用并卸载即可，无需修改宿主文件。

## 本地构建与发布前隐私检查

在干净的项目目录中运行以下命令（尖括号内为路径占位符）：

```sh
node build.mjs
npm run build:check
npm test
npm run privacy:check
node tests/chrome-audit.mjs "<Chrome path>" "<out dir>"
node tests/package-audit.mjs "<npm-cli.js path>"
```

**公开仓库推送与发包前检查清单**：
- 执行 `npm run privacy:check`，确认 `.gitignore` 拦住 `.tmp/`、`evidence/`、`scratch/`、`dist/`、`*.tgz`、`.npmrc`、`.env*`、`.credentials*`、`*.pem`、`*.key` 及内部文档目录。
- 确认仓库文件、提交元数据与 `npm pack --dry-run` 解包清单均为 **0 密钥/Token、0 Cookie、0 本机绝对路径或真实用户名、0 内部文档**；文档与示例一律使用占位符。

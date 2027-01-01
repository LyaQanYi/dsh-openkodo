# 开发与维护

本项目是 `Duskriver/dsh-opencode-go@3b8f120`（0.7.4）的 OpenKodo 衍生版本，包名 `dsh-openkodo`，版本从 0.1.0 开始。已挑选同步上游至 v0.7.16 的通用修复（DSH 兼容、LLM 流与错误处理、账号/用量安全、模型与配置校验等）；上游 git remote 可用于继续挑选界面/依赖修复，但不要把 OpenCode Go 的 Console、套餐/计费、WebSocket 专属传输或历史分析逻辑合并回来。

## 环境与验证

开发依赖锁定 DSH `0.4.0-rc.1`、Cordis `4.3.0`；当前桌面运行时为 `0.4.1-alpha.1`（Cordis `4.3.1-alpha.1`）。需要 Node.js `^24.22.3 || >=26.13.1`。

插件同时支持 DSH 0.3.x 与 0.4.x，`engines.dsh` 因此写成 `>=0.3.0-rc.1 <0.4.0-0 || >=0.4.0-alpha.1 <0.5.0-0`。宿主检查 `engines.dsh` 时包含预发布版；npm 的 peer 范围则需要显式覆盖同一主、次、补丁版本的预发布版，因此 DSH 的 peer 在此基础上追加 `~0.4.1-alpha.1`，Cordis 与 Schemastery 分别写成 `~4.2.1 || ~4.2.2-alpha.3 || ~4.3.0 || ~4.3.1-alpha.1`、`~3.20.1 || ~3.20.2-alpha.3 || ~3.21.0 || ~3.21.1-alpha.1`。

客户端关联服务键必须使用**点号**形式（`remote.credentials`、`remote.openKodoModels` 等）。DSH 0.3 的 Cordis 4.2.1 只解析点号；DSH 0.4 的 Cordis 4.2.2 / 4.3 通过 `normalizeServiceName` 把点号规范化为冒号，所以点号在两条线都有效，而冒号只在 0.4 有效。宿主侧的提供服务名不受客户端影响。

宿主注册 Cordis 插件时优先使用 `ctx.use()`（Cordis 4.3.1 起），旧宿主回退到 `ctx.plugin()`，以同时兼容 DSH 0.3、0.4.0 与 0.4.1 预发布版。

```sh
npm ci --strict-peer-deps
npm run compile
npm run typecheck
npm run check:hygiene
npm test
npm run verify:built
```

`verify:installed`、`verify:headless` 需要先按 CI 准备隔离 consumer；它们使用本地模拟网关，不消耗 OpenKodo 额度。离线包位于根目录：

```sh
npm run pack:release
npm run check:pack
```

修改版本时同步 `package.json`、`package-lock.json`、`src/client/build-info.ts`、README 与根目录 `.tgz`。CI 的安装矩阵、`scripts/check-pack.mjs` 和 `scripts/check-pnpm-install.mjs` 里的包名/版本也需一起检查。

README 展示图片（`assets/readme/*.png`）只随 GitHub 仓库发布，不进入 npm 发布包；调整 README 配图或排版时无需重新打包或发版。

## 真实 API 冒烟

仓库内自动化全部使用模拟 HTTP/SSE 网关。发布前如需验证真实服务，使用环境变量 `OPENKODO_API_KEY` 中的低成本测试 key，切勿提交或打印 key：

1. `GET /v1/models` 是否按 key/套餐返回，并检查媒体模型过滤。
2. 以 DeepSeek、GLM、一个 OpenAI 或 Anthropic 模型做短文本、reasoning、工具调用、图片的流式请求。
3. 验证 `GET /api/plugin/usage` 的窗口字段、旧字段兼容、Wallet/无套餐返回。
4. 验证 401、402、403、429、502、503 的错误形状，以及流式 credit trailer 是否可由所选客户端读取。

当前没有可提交的真实账号凭据，因此“公开目录可访问、模拟网关通过”不等同于所有真实模型已逐项验收。

## 目录与职责

```text
src/
├── index.ts                宿主入口：凭证、usage、catalog、adapter、账本式会话统计装配
├── host/
│   ├── accounts/           DSH 凭证账号池、会话粘性、负载与冷却
│   ├── llm/
│   │   ├── directory.ts    合并 /v1/models 与 /api/public/models；价格估算输入
│   │   ├── catalog.ts      按 key 缓存账号目录；公开价格目录；探测
│   │   ├── request.ts      超时、图片预处理、思考档位与上下文预算
│   │   ├── inference.ts    @opencode/ai OpenAI-compatible Chat → HTTP SSE
│   │   ├── conversion.ts   规范化流事件 → DSH StreamChunk
│   │   └── errors.ts       HTTP/error code → DSH 失败类别
│   ├── usage.ts            GET {serviceRoot}/api/plugin/usage → 规范化窗口
│   ├── session-usage.ts    从本机会话事件统计 token 与可选目录价估算
│   ├── dsh-go/             DSH Go 原生面板桥（仅当前额度和账号）
│   ├── transport.ts        undici HTTP(S)/SOCKS5 代理与有界读取
│   └── config.ts、migrations.ts、route-sync.ts、redaction.ts
├── shared/                 设置、RPC、模型/价格/用量契约与格式化
└── client/                 设置页、控制台页面、额度胶囊/侧栏、主题与双语
```

账号级历史统计服务、RPC、客户端 store/图表与相关旧测试已删除；剩余 i18n 中未被引用的 analytics 词条将在后续文案整理中清理，不参与运行路径。

## 协议与数据流

### 模型目录

`OpenKodoCatalog` 对应一个 API 根和可选 key：

- `GET {root}/v1/models` 携带 `Authorization: Bearer <key>`。它是账号可调用模型的依据；不同套餐/Key 可以不同，因此 `GoCatalogManager` 的缓存键包含凭据指纹，修改凭证会创建新目录。
- `GET {serviceRoot}/api/public/models` 不需要认证，提供 `kind`、`active/coming_soon` 与价格。它是官方客户端的补充来源，不属于公开文档承诺的稳定 API；失败时保留内存/上次缓存的公开目录，分类回退到描述符的 `max_output_tokens`、输出模态和工具参数。
- 仅 `kind === "chat"`、激活且未 upcoming 的模型可选；Wallet 专属模型不因 `wallet_only` 被排除，因为 Wallet 账号可调用。
- 账户目录按 key 授权；模型选择器取启用账号的并集。派发前再次核对目标账号是否声明该模型，避免绑定到不支持的账号。

### 推理

`OpenKodoAdapter` 只注册 provider id `dsh-openkodo`。请求通过 `@opencode/ai` 的 `openai-compatible` Chat provider（锁定版本）发送到 `{baseURL}/chat/completions`，`stream: true`，并让 SDK 注入 `stream_options.include_usage`。`reasoning_effort` 仅使用模型声明的档位；`none` 同时以 `thinking: {type: "disabled"}` 表达。工具调用、推理增量与 usage 由 SDK 归一后转成 DSH 的 `StreamChunk`。会话标识通过 `x-openkodo-session` 传给网关；它只包含会话 ID 或其哈希，不包含对话正文。

上游的 WebSocket、Responses/Anthropic/Google 路由、原生签名回放与 Go 专属图片上限不再属于支持的推理链路。图片仍只改模型收到的内容，不修改 DSH 附件；单图通用压缩沿用上游，不能把 Go 的 999 张/64 MiB 等实测数值当成 OpenKodo 的承诺。

### 失败与重放

- 401/402/403/404/429/502/503 按状态及 error code 归一。403 `model_not_in_plan` 是套餐权益问题，不是 Key 无效；429 结合 `Retry-After` 进入有限冷却；503 文档明确未扣费，可按 DSH 重试策略处理。
- 502 可能已执行，不映射为可盲重试的普通服务器错误。收到部分文本/推理/工具参数或正用量后，不换号或重放。无法确认是否执行的传输失败由适配器/宿主保留为不确定结果。
- 换号只发生在尚无输出的拒绝阶段，且只尝试另一个已启用的显式账号。账号额度共享于 OpenKodo 账号而非单把 Key，因此不能把“换 Key”当作增加套餐/并发上限。

### 用量

`GoUsageService` 从 API 根的 `/v1` 推导服务根，调用 `/api/plugin/usage`。只取文档百分比及时间；旧服务缺 `_pct` 时用同窗口的 cost/credits 计算。字段缺失的窗口状态为 `unavailable`，界面不画 0%。`plan_used_pct=100` 不参与路由或冷却。credits 字段不输出为余额。

自动轮询由可见的额度表面按约 60 秒发起，请求合并；usage 的 429 仅影响读数，不会改变推理账号健康。账号级历史用量不在 v1 范围内；本机会话事件只用于会话卡，费用估算使用目录价并明确标注。

## 发布

版本号从本分支独立递增；不要覆盖上游已发布的 npm 包或 GitHub Release。`license` 为 MIT，README/源码保留上游衍生说明。

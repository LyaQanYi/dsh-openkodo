<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/readme/logo-dark.png">
    <img src="assets/readme/logo-light.png" alt="OpenKodo" width="480">
  </picture>
</p>

<h1 align="center">dsh-openkodo</h1>

<p align="center">
  <a href="README.en.md">English</a>
</p>

在 [DeepSeek Harness（DSH）](https://github.com/deepseek-ai/deepseek-harness) 中使用 [OpenKodo](https://openkodo.ai/docs)，查看当前套餐窗口，管理模型与多个 OpenKodo API Key。

本项目基于 [Duskriver/dsh-opencode-go](https://github.com/Duskriver/dsh-opencode-go) v0.7.4 的源码适配，保留 MIT 许可证和上游版权；它是独立衍生项目，不由 OpenKodo 或上游作者背书。

## 界面截图

![OpenKodo 设置概览：账号池与 5 小时、每周、每月套餐窗口](assets/readme/openkodo-settings.png)

![OpenKodo 模型页：模型开关、上下文窗口、输入模态与每百万 Token 价格](assets/readme/openkodo-models.png)

## 与官方 `ok dsh` 的关系

如果只需要在 DSH 里选择 OpenKodo 模型对话，可以直接使用官方 [OpenKodo CLI](https://github.com/OpenKodo/openkodo-cli) 的 `ok dsh`。它配置 DSH 内置的 `llm-pi-ai` provider；本插件的 provider id 是 `dsh-openkodo`，两者可以同时安装并共享 `OPENKODO_API_KEY`。

本插件额外提供：套餐窗口、账号管理与会话粘性、模型价格/可见性、会话 token 用量。

## 安装与配置

需要 DSH `>=0.3.0-rc.1 <0.5.0-0`（同时支持 0.3.x 与 0.4.x，已验证到 0.4.1-alpha.1，CI 覆盖 0.3.0-rc.4、0.4.0-alpha.1、0.4.0-rc.1、0.4.0-rc.2 和 0.4.1-alpha.1 的安装冒烟）和一个 OpenKodo API Key（`ok_live_...`）。

构建离线包后安装仓库根目录的安装包：

```sh
dsh plugin --profile web add ./dsh-openkodo-0.6.0.tgz
dsh plugin --profile headless add ./dsh-openkodo-0.6.0.tgz
```

同一个安装包在 DSH 0.3.x 与 0.4.x（含 0.4.1-alpha.1）上都能加载：客户端关联服务键写成点号形式，DSH 0.3 的 Cordis 4.2.1 只认点号，DSH 0.4 的 Cordis 4.2.2 / 4.3 会把点号规范化，两代都成立；宿主注册优先使用 Cordis 4.3.1 起的 `ctx.use()`，旧版回退到 `ctx.plugin()`。

重启 DSH 后，在 **设置 → OpenKodo → 账号** 填写 API Key；Key 由 DSH 凭证服务保存，插件不提供明文文件存储。若已经通过官方 `ok dsh` 或环境变量配置了 `OPENKODO_API_KEY`，默认账号会直接使用它。Headless 配置见 [示例](examples/headless.patch.yml)。

模型选择器中的 **DSH OpenKodo** 分组只列出当前已配置账号的 `/v1/models` 返回且公开目录标记为聊天的模型。图片/视频等生成模型不会进入聊天选择器。

## 功能与语义

- **套餐窗口**：通过 `GET /api/plugin/usage` 展示服务返回的 5 小时、7 天和套餐百分比及重置时间。没有套餐窗口的 Wallet 账号显示为“无套餐窗口”，不会用 0% 冒充额度。`credits_*` 字段不当作美元余额；达到 100% 也不代表服务一定停止（可能由 Wallet 接续），路由只服从实际 API 错误。
- **模型**：上下文、最大输出、输入模态、思考档位来自账号的模型描述符；公开目录只做价格与类别补充。目录不可用时保留内存中的上次快照并等待重试；不内置可能过期的价格表。模型页支持按启用状态、新模型、弃用和已自定义组合筛选与排序；可为单个模型设置默认思考强度和自定义有效上下文窗口（只收紧 DSH 本地上下文计量与自动压缩基准，不改变上游模型真实能力）。
- **模型价格**：在公开目录提供价格时显示每百万 token 的输入、输出、缓存读写标价，以及非高峰/高上下文档说明。会话下方的费用是目录价估算，不是账单；权威套餐用量看百分比。
- **协议**：推理统一使用 `https://api.openkodo.ai/v1` 上的 OpenAI-compatible Chat Completions、流式 SSE、工具调用与图片输入。思考档位按模型声明的 `reasoning_efforts` 发送，包括 DeepSeek 的 `none`。不使用 WebSocket，也不在 Responses/Anthropic 协议间自动切换。
- **外观与额度卡**：界面跟随 DSH 当前明暗主题以及宿主色板、字体、圆角和语义色，已移除旧的 Classic 主题。在“设置 → OpenKodo → 外观”可即时调整额度胶囊样式、额度弹出面板样式（精密 / 柔和 / 分段）、月额度描边策略与侧栏入口；额度卡布局编辑器支持模块显示、排序、替换、预设、撤销重做和预览宽度。
- **账号模式**：支持“单账号”与“智能路由”。单账号模式下所有会话和子智能体只使用所选账号；智能路由沿用账号池、会话亲和与失败回退。切换模式会保留账号池的启用状态；在智能路由下没有可用账号时会暂停路由。删除单账号模式当前选中的账号会暂停新请求，直到重新选择账号或切回智能路由。
- **多账号**：智能路由按明确配置的 Key 做会话亲和和同进程负载均衡；在尚无输出、工具调用或正用量的前提下，限流、额度或凭证拒绝可切到另一启用账号。OpenKodo 的并发/窗口上限通常属于账号而非单把 Key，同一账号的多把 Key 不会增加额度。已收到部分输出、正用量或不确定是否执行时不自动重放。
- **会话用量**：根据本地 DSH 会话事件汇总主会话、子智能体与 Agent Teams 任务树，统计 token、缓存、思考 token 与目录价估算费用；输入框用量面板显示任务总计、费用占比、上下文压缩、高峰附加费与统计缺口，可沿分支下钻并通过面包屑返回。不提供账号级历史时间序列，也不抓取 Console HTML/CSV 或建立本地账本。

## 隐私与故障提示

- `/v1/models` 和推理/用量请求把 Bearer Key 发往配置的 API 根；`/api/public/models` 不需要且不会收到 Key。请只配置你信任的自定义网关。
- API 401 表示 Key 无效；402 表示余额或订阅不足；403 `model_not_in_plan` 是当前套餐不含该模型；404 是未知模型；429 可能是 5 小时、7 天、模型月度或并发限制；502 是上游模型失败；503 文档明确不扣费，可重试。详见 [OpenKodo API 参考](https://openkodo.ai/docs/api)。
- 代理地址支持 HTTP(S)/SOCKS5；代理失败不会回退直连。

## 开发和验证

见 [开发与维护](docs/development.md) 与 [状态同步](docs/state-sync.md)。

```sh
npm ci --strict-peer-deps
npm run verify
```

`verify` 会构建、类型检查、源码卫生检查、运行测试、验证安装后的插件并比较离线包。上游源码保留作研究参考；本分支不读取旧 `llm-opencode-go` 设置，也不会自动迁移其账号或额度缓存。

[MIT 许可证](LICENSE)

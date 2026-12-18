# 状态与同步

## 账号

账号列表在 `llm-openkodo` 设置命名空间内，默认包含 `id=default`、`apiKeyEnv=OPENKODO_API_KEY` 的账号，因此通过官方 `ok dsh` 或环境变量配置的 Key 可直接使用。新添加账号写入 DSH 凭证服务，引用前缀 `DSH_OPENKODO_ACCOUNT_`；插件不创建明文凭证文件。

复用上游的会话粘性、负载跟踪和账号健康设计：普通会话与子智能体共用显式配置且启用的账号；已有会话优先沿用原账号；短期限流/额度或凭证拒绝只可能在未发出任何模型输出前换号。会话映射保存在 `$DSH_HOME/cache/dsh-openkodo/openkodo.sessions.json`，只存哈希，最多 4096 条。OpenKodo 的配额/并发通常按账号共享，多把 Key 不代表多份额度。

健康模块的 `cooldown` 来自实际失败或显式使用量限流错误，不从 `plan_used_pct` 推断。达到 100% 后仍可能由 Wallet 接续。负载排序可在多个独立账号均有新鲜读数时优先较低压力者，但不会因百分比把账号标成耗尽。

## 目录

每个 `(baseURL, proxy, refreshMinutes, key fingerprint)` 对应一个 `OpenKodoCatalog`，按账号独立。`/v1/models` 的授权目录决定选择器可用模型；`/api/public/models` 不加认证、只做价格和类别补充。刷新失败时保留该实例上次成功快照并退避重试；没有缓存则报告发现错误，不展示未经确认的模型或价格。

修改 Key、停用账号、删除账号或换端点后，对应目录不可继续作为授权依据。自动启停新模型沿用上游 `modelVisibility/knownModelIds/deferredModelIds` 的语义；OpenKodo 目录没有 Go 的发布日期和倍率，因此不显示相关徽章。

## 用量

`openKodoUsage.read()` 读取默认预览账号，`readAccount(ref)` 读取指定显式账号；并发读共享进行中的请求。返回窗口：

- `rolling`：文档的 5 小时窗口
- `weekly`：7 天窗口
- `monthly`：套餐窗口，标签优先使用服务返回的 `plan`

窗口只有服务返回/可由旧字段推导时才为 `ok`，否则 `unavailable`。重置时间使用 `resets_5h_at`、`resets_7d_at`、`period_end`；旧服务器的 `oldest_*` 仅按固定 5 小时/7 天块补算。`plan_used_pct`、`window_*_pct` 优先，否则由对应 cost/credits 回退（截断小数，避免把少量使用显示为 0%）。未知字段忽略，`api_version` 只接受 1。

`credit` 字段仅用于推导百分比，绝不作为美元余额显示。可选的 `model_window` 只展示为请求护栏，不当作金额。使用量接口的 401/429/5xx 不会让推理健康误判；修改 key/账号/端点会作废旧读数和进行中查询。

Web 端可见的额度组件会自动轮询；服务端限制每账号 60 次/分钟且建议 30–60 秒一次，客户端为 60 秒并复用缓存。DSH Go 原生桥与 Web 读取同一宿主服务，不自行请求 OpenKodo。

## 会话用量

本机会话统计只识别 provider `dsh-openkodo` 的 `assistant/message` 事件，记录请求数、input/output/cache/reasoning token；价格表来自公开目录，带高上下文档与 DeepSeek 文档峰谷时段估算，中国节假日无目录日历，因此费用仅作估算且不用于扣费/额度判断。账号级日/周/月历史不从服务端抓取，也不持久化到插件账本。

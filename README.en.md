<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/readme/logo-dark.png">
    <img src="assets/readme/logo-light.png" alt="OpenKodo" width="480">
  </picture>
</p>

<h1 align="center">dsh-openkodo</h1>

<p align="center">
  <a href="README.md">简体中文</a>
</p>

Use [OpenKodo](https://openkodo.ai/docs) in [DeepSeek Harness (DSH)](https://github.com/deepseek-ai/deepseek-harness): live plan windows, model pricing/visibility, multiple API keys and local per-session token usage.

This is a derivative of [Duskriver/dsh-opencode-go](https://github.com/Duskriver/dsh-opencode-go) v0.7.4 adapted to OpenKodo under the MIT license. It is independent and not endorsed by OpenKodo or the upstream author.

## Screenshots

![OpenKodo settings overview: account pool and 5-hour, weekly and monthly plan windows](assets/readme/openkodo-settings.png)

![OpenKodo Models page: model switches, context window, input modalities and per-million-token prices](assets/readme/openkodo-models.png)

## Relationship to official `ok dsh`

For a plain model connection, the official [OpenKodo CLI](https://github.com/OpenKodo/openkodo-cli) already provides `ok dsh`, which configures DSH's built-in `llm-pi-ai` provider. This plugin registers provider id `dsh-openkodo`, so both can coexist and share `OPENKODO_API_KEY`.

Additional features here are plan-quota display, account management/session affinity, model price and visibility controls, and local session token usage.

## Install

Requires DSH `>=0.3.0-rc.1 <0.5.0-0` (0.3.x and 0.4.x through 0.4.1-alpha.1 are covered by the install-smoke CI matrix: 0.3.0-rc.4, 0.4.0-alpha.1, 0.4.0-rc.1, 0.4.0-rc.2 and 0.4.1-alpha.1) and an OpenKodo key (`ok_live_...`).

```sh
dsh plugin --profile web add ./dsh-openkodo-0.4.0.tgz
dsh plugin --profile headless add ./dsh-openkodo-0.4.0.tgz
```

The same archive loads on DSH 0.3.x and on 0.4.x (including 0.4.1-alpha.1): associated client service keys use the dotted form, which Cordis 4.2.1 (DSH 0.3) resolves directly and Cordis 4.2.2 / 4.3 (DSH 0.4) normalizes. Host registration prefers `ctx.use()` from Cordis 4.3.1 and falls back to `ctx.plugin()` on older hosts.

Restart DSH, then add the key in **Settings → OpenKodo → Accounts**. Keys are stored by DSH's credential service. If `OPENKODO_API_KEY` already exists through `ok dsh` or the environment, the default account uses it. See the [headless example](examples/headless.patch.yml).

## Behaviour and limits

- **Quota**: reads `GET /api/plugin/usage` and displays the service's 5-hour, 7-day and plan percentages with reset times. Wallet accounts without plan windows say so instead of showing 0%. Plan credits are never presented as USD, and reaching 100% is not used to declare an account exhausted because Wallet overflow may continue. Routing follows actual API failures only.
- **Models**: authenticated `/v1/models` decides which chat models an account may use. The optional public catalog supplies `kind` filtering and prices; media models never enter the chat picker. No hardcoded fallback price list is shipped. The Models page supports combinable filters and sorting by visibility, new, deprecated and customized status; per-model default reasoning effort and a custom effective context window can be saved (the latter only tightens DSH's local context meter and auto-compaction baseline without changing the upstream model's real capacity).
- **Prices**: listed USD per million tokens for input, output and cache read/write when the public catalog provides them. Session cost is a clearly labelled catalog-price estimate, not a bill. Quota percentages are authoritative.
- **Inference**: one HTTPS OpenAI-compatible Chat Completions + SSE path at `https://api.openkodo.ai/v1`; tools and images are forwarded. Reasoning levels come from each descriptor's `reasoning_efforts`, including DeepSeek `none`. There is no WebSocket or per-model Responses/Anthropic transport in this version.
- **Appearance and quota cards**: surfaces follow DSH's current light/dark theme and host palette, typography, radii and semantic colors; the old Classic theme is removed. Settings → OpenKodo → Appearance immediately adjusts the quota pill style, quota popover style (precision / tonal / segmented), monthly border policy and sidebar entry. The quota card layout editor supports showing, reordering and replacing modules, presets, undo/redo and preview widths.
- **Account modes**: choose Single account or Smart routing. Single account uses only the selected account for all sessions and subagents; Smart routing keeps the account pool, session affinity and failover. Switching modes preserves pool membership; removing the selected single account pauses new requests until another account is selected or Smart routing is enabled.
- **Accounts**: smart routing supports session affinity and in-process load balancing across explicitly configured keys. Failover may try another enabled account only before output, tool calls or positive usage. OpenKodo limits normally belong to the account, so multiple keys for one account do not add quota. Ambiguous or partly emitted turns are never automatically replayed.
- **Session usage**: local DSH session events are rolled up across the main session, subagents and Agent Teams task tree, with token/cache/reasoning counts and a catalog-price estimate. The composer panel shows task totals, cost share, context compaction, peak surcharges and coverage gaps, with branch drill-down and breadcrumbs. Account-wide historical analytics are not available from the documented OpenKodo API and are not scraped or synthesized.

## Privacy and errors

Only configured API/model/usage requests receive a Bearer key; `/api/public/models` never does. Do not point custom gateways at untrusted hosts. HTTP 401/402/403/404/429/502/503 are mapped to credential, quota, plan entitlement, unknown model, rate-limit and upstream failure categories. 503 is documented as uncharged; 502 is not automatically replayed. Proxy failures never fall back to a direct connection.

## Development

See [Development](docs/development.md) and [state synchronisation](docs/state-sync.md).

```sh
npm ci --strict-peer-deps
npm run verify
```

Old `llm-opencode-go` settings and accounts are deliberately not imported. Licensed under [MIT](LICENSE).

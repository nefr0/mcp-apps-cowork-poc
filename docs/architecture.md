# Architecture

Spec facts come from the MCP Apps extension (`io.modelcontextprotocol/ui`, spec 2026-01-26) and Claude connector docs, as recorded 2026-12-12. The POC is the test: what rendered, what did not and what is still unverified is tracked per claim in [limitations.md](limitations.md). Desktop chat is the control.

## Layers

The repo splits into five groups. Directory names match the groups, so the tree answers "what is mine and what is the integration" without reading code.

| Layer | Directory | What it is | Your equivalent |
| --- | --- | --- | --- |
| (a) Existing app | `app/web`, `app/api`, `app/auth` | Stand-in for an enterprise app: React site, REST API, demo OIDC issuer | Your web app, your API, your identity provider |
| (b) MCP integration | `integration/mcp-server`, `integration/mcp-shell` | Remote MCP server (tools, token minter, `ui://` resource) and the sandboxed shell view that frames your site | New code you add next to your app |
| (c) Cowork plugin | `cowork-plugin/` | Upload tree, `build.sh`, zip in `dist/`. Points the host at the MCP URL only | A plugin zip you build once per MCP URL |
| (d) Deploy | `deploy/` | Local run scripts, tunnel, secrets, smoke checks | Your own hosting and proxy |
| (e) Tests | `e2e/` and unit tests beside each package | Playwright test host that plays the Claude host | Your CI |

`packages/shared` is cross-cutting: bridge protocol, zod schemas, env loader. Layers (a) and (b) both import it.

Honest trade-off: (a) is not untouched. `app/web` and `app/api` contain integration touchpoints. They are listed in [What your existing app must add](#what-your-existing-app-must-add).

```mermaid
flowchart LR
  subgraph B["(b) integration"]
    MCP["mcp-server"]
    SHELL["mcp-shell"]
  end
  subgraph A["(a) existing app"]
    WEB["web"]
    API["api"]
    AUTH["auth"]
  end
  C["(c) cowork-plugin"] -->|".mcp.json: MCP URL"| MCP
  MCP -->|"REST + self-minted token"| API
  SHELL <-->|"postMessage bridge"| WEB
  MCP -->|"JWKS"| AUTH
```

## Components

| Component | Path | Port | Job |
| --- | --- | --- | --- |
| MCP server | `integration/mcp-server` | 8812 | `/mcp` (stateless streamable HTTP), protected resource metadata, 13 tools, state store, token minter, JWKS, `ui://` resource |
| Shell | `integration/mcp-shell` | - | Single HTML file served as `ui://sales-console/shell.html`. Runs the MCP Apps `App`, creates the website iframe, relays bridge messages |
| Website | `app/web` | 8811 (via api) | React app. Standalone, iframe and inline entries. Lazy routes Dashboard, Orders, Analytics, Settings |
| API | `app/api` | 8811 | `/api/*`, in-memory upload store, static website, asset log, dual-issuer JWT middleware, telemetry, link login |
| Auth | `app/auth` | 8813 | OIDC issuer (`oidc-provider`), users `alice` and `bob` |
| Shared | `packages/shared` | - | zod schemas, bridge protocol, `summarize()`, `loadEnv()`, ports (interfaces) |

All three services listen on 127.0.0.1. A tunnel or reverse proxy gives each a public HTTPS hostname. Public URLs come from env only.

## Call graph

```mermaid
flowchart TD
  Host["Claude host"] -->|"MCP/HTTP + Bearer (aud = MCP URL)"| MCP["mcp-server"]
  MCP -->|JWKS| AUTH["auth"]
  Host -->|renders| SHELL["mcp-shell (sandboxed)"]
  SHELL -->|App.callServerTool| MCP
  SHELL -->|updateModelContext, sendMessage, openLink| Host
  SHELL <-->|postMessage bridge| WEB["web (iframe)"]
  WEB -->|"fetch + Bearer (aud = API)"| API["api"]
  MCP -->|"fetch + self-minted Bearer"| API
  API -->|"JWKS (standalone tokens)"| AUTH
  API -->|"JWKS /.well-known/jwks.json (handoff tokens)"| MCP
```

## Tools

13 tools. Every result carries a `status` string. Input is validated with zod. Five tools are app-only: the host must hide them from the model and only accept `tools/call` for them from the view.

| Tool | Visibility | Input | Result |
| --- | --- | --- | --- |
| `open_sales_console` | model, app | `{open_id?, mode?: "iframe"\|"inline", filters?}` | `{status: "ready"\|"failed"\|"unconfirmed", stage, reason?, viewId, waited_ms}`. Declares `_meta.ui.resourceUri`. Blocks until the view reports ready, failed, or `OPEN_WAIT_MS` |
| `get_ui_status` | model | `{wait_ms?: 0..25000}` | Same shape as `open_sales_console`. Follow-up after `unconfirmed` |
| `get_ui_state` | model | `{source: "backend"\|"user"\|"both", detail: "summary"\|"raw", since?, limit?: <=50}` | Fetch summaries, user actions, calc results from the state store |
| `get_uploaded_file` | model | `{id?: string (default newest, or "latest"), mode: "summary"\|"text"\|"image", max_bytes?: 256..32000}` | `{status: "ok"\|"not_found"\|"too_large"\|"unsupported"\|"error", file?, truncated?, message?}`. `text` and `image` leave the result as extra content blocks, never in `structuredContent` or the event log. Image mode returns a block only for raw files up to 750 KB |
| `query_sales_data` | model, app | `{view: "raw"\|"calculated", use_ui_filters?, filters?, metric?, group_by?, limit?: <=50}` | `{status: "ok"\|"error", filters, rows?, total?, stats?, message?}`. Rows or aggregates, fetched server-side from the API; `message` gives the cause on error |
| `set_ui_filters` | model | `{region?, category?, status?, date_from?, date_to?, apply?}` | `{status: "applied"\|"failed"\|"no_active_view"\|"timeout", state?, message?}`. Filters merge into the view's applied set; `apply: true` also posts the scenario to `POST /api/actions/apply` (state then carries `growth_pct`, `projected_revenue`). Blocks until the view acks; ack `ok: false` gives `failed` with `message` |
| `save_snapshot` | model, app | `{label}` | `{id, summary}` |
| `get_asset_fetch_log` | model | `{since?, viewId?}` | `{status, entries[], message?}`. One entry per asset: `source: "server"` (`path`, `network_hits`, `conditional_hits`) from the API asset log, `source: "browser"` (`name`, `cache_hits`, `network`) from resource timing |
| `report_ui_ready` | app | `{open_id?, viewId, status: "pending"\|"ready"\|"failed", stage, reason?, ancestorOrigins?}` | ack. `pending` records the stage only; `ready` at `data_ready` or `failed` resolves the open |
| `mint_ui_token` | app | `{viewId}` | `{token, exp}` |
| `sync_ui_state` | app | `{viewId, snapshot, events[]}` | ack |
| `poll_ui_commands` | app | `{viewId, wait_ms}` | `{commands[]}`. Long poll, `wait_ms` capped at 25000 |
| `ack_ui_command` | app | `{viewId, command_id, ok, state}` | ack |

Enums: Region `na|emea|apac|latam`. Category `hardware|software|services|support`. OrderStatus `paid|pending|refunded|cancelled`. Tool names and bridge types are exact strings, shared through `packages/shared` (`TOOL_NAMES`, `APP_ONLY_TOOLS`).

Open stages, in order: `shell_ready`, `site_loaded`, `authed`, `data_ready`.

App-only tools use `_meta.ui.visibility: ["app"]`. Spec: a host MUST NOT list tools without `"model"` in the agent tool list, and MUST reject app `tools/call` for tools without `"app"`.

## Entry points

- Model: `open_sales_console` declares `_meta.ui.resourceUri`, so the host renders the shell when the tool returns. Then `get_ui_status` confirms readiness if open returned `unconfirmed`.
- Cowork: the plugin command `/sales-console-poc:open-console` calls `open_sales_console` with no questions and follows up with `get_ui_status`.
- claude.ai web: the sales console tile on the Artifacts page (global entry point from the same tool). Details and caveats in [plugin.md](plugin.md) and [limitations.md](limitations.md).

## Shell resource

The shell is a `ui://sales-console/shell.html` resource with MIME type `text/html;profile=mcp-app`. Its content item carries `_meta.ui`:

| Field | Value |
| --- | --- |
| `csp.frameDomains` | `[WEB_ORIGIN]` (iframe mode) |
| `csp.connectDomains` | `[WEB_ORIGIN]` (inline mode fetches) |
| `csp.resourceDomains` | `[WEB_ORIGIN]` (inline mode scripts and styles) |
| `prefersBorder` | `false` |
| `domain` | `sha256(PUBLIC_MCP_URL)[0:32] + ".claudemcpcontent.com"`. `UI_DOMAIN` overrides |

`WEB_ORIGIN` is the origin of `PUBLIC_WEB_URL`.

About `domain`:

- Claude docs: the value is the first 32 hex characters of the SHA-256 of the connector URL, plus `.claudemcpcontent.com`.
- The hash covers the exact URL string: scheme, path and any trailing slash. `https://x/mcp` and `https://x/mcp/` differ. Hash the URL configured for the connector.
- The server computes it at startup from `PUBLIC_MCP_URL`. That value must match the URL in the `.mcp.json` generated by `cowork-plugin/build.sh`, byte for byte.
- The website sends `frame-ancestors` with this exact host plus `https://claude.ai`. Never a wildcard `*.claudemcpcontent.com`. `FRAME_ANCESTORS` default is `https://claude.ai` plus the computed host.
- Docs do not state URL normalization before hashing.

Embedded sites (`frameDomains`) in Claude: for custom connectors only after the user allows the origin in the conversation, and only for a limited set of organizations. Docs do not say whether a plugin-bundled connector counts as custom; it rendered in the live test (see [limitations.md](limitations.md)). If it is gated, the shell reports `iframe_no_hello` and inline mode is the fallback.

## Bridge protocol

Defined in `packages/shared/src/bridge.ts`. Transport: `window.postMessage` between shell and website iframe.

Envelope: `{poc: "bridge", ver: 1, type, id?, payload}`. Both sides check the exact origin of every message. `parseEnvelope(data, eventOrigin, expectedOrigin)` returns null on mismatch.

| Direction | Type | Payload |
| --- | --- | --- |
| web to shell | `hello` | - |
| web to shell | `ready` | `{stage}` |
| web to shell | `failed` | `{stage, reason}` |
| web to shell | `token:request` | - |
| web to shell | `state:event` | `{kind: "fetch"\|"calc"\|"action", summary}`. Action summaries carry `filters` (what the user applied) and `draft` (unapplied edits) in their JSON body: `filters_applied`, `filters_reset` and `command_*` set both, `filters_draft` only `draft`. The shell tracks them for the snapshot |
| web to shell | `ui:prompt` | `{text}` |
| web to shell | `ui:tool` | `{name, args}` |
| web to shell | `ui:openLink` | `{url}` |
| web to shell | `ui:attach` | `{id, name, mime, note, excerpt?, image?: {mimeType, data}}`. "Send to Claude": the shell turns it into one `app.sendMessage` |
| web to shell | `cmd:ack` | command result |
| web to shell | `view:result` | `{ok, result?, error?}`, same `id` as the `view:call` |
| shell to web | `init` | `{viewId, filters, mode}` |
| shell to web | `token` | `{jwt, exp}` |
| shell to web | `cmd` | `{id, kind: "set_filters"\|"apply", filters?}`. Both merge `filters` into the applied set; `apply` without filters promotes the user's draft, then posts the scenario |
| shell to web | `tool:result` | result of a `ui:tool` call |
| shell to web | `view:call` | `{tool, args}`, envelope `id` required. A view tool call from the host |

The shell holds the MCP Apps handlers (`ontoolinput` and others) and registers them before `connect()`, so no early notification is missed.

## View tools

The shell registers four tools on the App itself (`app.registerTool`, before `connect()`, capability `tools: {listChanged: true}`). The host lists them with `tools/list` and calls them with `tools/call` over the app bridge (`AppBridge.listTools`, `AppBridge.callTool`). They act on the live screen, not on server state.

| Tool | Input | Effect |
| --- | --- | --- |
| `view_navigate` | `{tab: "dashboard"\|"orders"\|"analytics"\|"settings"}` | Switches the visible tab |
| `view_set_filters` | same as `set_ui_filters` | Sets filters; `apply: true` also runs the scenario |
| `view_get_state` | `{detail?: "summary"\|"raw"}` | `{route, filters, draft, kpis, rows}` plus shell `display_mode` and `recent_events` (last 20). Summary is at most 1.5 KB, raw at most 25 rows |
| `view_click_action` | `{action: "save_snapshot"\|"server_recalc", label?}` | Presses the action button |

Call path: host `tools/call` to the App callback (`view-tools.ts`), `BridgeRelay.viewCall`, `view:call` to the website, handler in `CommandBridge`, `view:result` back, `CallToolResult` (JSON text plus `structuredContent`). The relay waits up to 10 s for the website to be ready (else `view_not_ready`) and 30 s per call. Expiry gives an `isError` result `{"error":"timeout","note":"action may have happened"}`.

When the host lists the `view_*` tools, prefer them. Otherwise use the server tools `set_ui_filters` (queued command, polled by the shell) and `get_ui_state` (history, not the live screen). `BRIDGE_VER` stays 1: the two new message types are additive.

## Uploads (E9)

The user drops or picks a file in the website (`UploadButton`, Dashboard). Two ways to the model:

- Tool route: `POST /api/uploads?name=` (raw body, 5 MB cap, memory only, per user: 10 files / 20 MB) sniffs the type by magic bytes (csv, txt, json, pdf, png, jpeg; the client `Content-Type` and extension are never trusted) and returns a summary. The web emits a `file_uploaded` action, so the model context mentions it, and `view_get_state` / `get_ui_state` list `uploads`. The model reads the file with `get_uploaded_file` (`summary`, `text`, `image`).
- Attach route: "Send to Claude" sends `ui:attach`; the shell builds the `ui/message` content from the capabilities the host reported in `ui/initialize` (`getHostCapabilities().message`): always a text note with the upload id, plus an `image` block when the host reports `image` (raw image up to 750 KB), else a `resource` block with an excerpt when it reports `resource`. `ui/message` is prefilled in the composer, not auto-sent.

The host capabilities are logged first (`report_ui_ready` `host`, in `logs/mcp-events.jsonl`), because `updateModelContext` stays text-only until a live run shows which modalities the host takes. Chips come from `GET /api/uploads` on mount, so they survive leaving the Dashboard tab. `BRIDGE_VER` stays 1.

## State store and context hygiene

- In-memory store in the MCP server, keyed by user `sub` plus `viewId`. Ring buffer of 200 events. A server restart clears it.
- Reads cover the active view only: the coordinator's latest ready `viewId`, else the latest synced one. A view that has not synced yet reads as empty, never as the previous view (a stale `region: na` from an earlier view used to leak into a fresh view with filters "All"). Snapshot and events are kept per view (newest 5 views per user).
- `get_ui_state` labels filters: `filters` and `snapshot.applied_filters` are what the view applied (latest filters reported in an event, else the snapshot); `snapshot.draft_filters` appears only when the view reports a draft, otherwise `snapshot.draft_note` says it is not reported.
- Stats group lists (up to 12 entries: 4 regions, 12 months) are kept whole by `summarize()` and by the model-text cap; rows are cut first.
- Month-on-month growth in the Calculations panel compares the last complete month with the one before it. The month in progress is excluded and named in the label.
- Website fetch, calc and action results go through `summarize()`. The website emits `state:event`. The shell batches events into `sync_ui_state`.
- The shell syncs a snapshot `{applied_filters, draft_filters, fetch?, calc?, action?}`. `applied_filters` and `draft_filters` follow the website: `init` and host commands first, then the `filters` and `draft` the website reports in action events, so they reflect what the user did in the UI, not only what `open_sales_console` was given. The store prefers the latest filters from an event and falls back to the snapshot's `applied_filters`.
- The shell also calls `updateModelContext` with a full snapshot of at most 1.5 KB, debounced 800 ms. Each call overwrites the previous one. A 5000-row result still produces a summary under 1.5 KB.
- The model reads detail on demand: `get_ui_state` reads the store. `query_sales_data` mints an API token for the user and calls `/api/orders` or `/api/stats` with the UI filters or explicit ones.
- Spec has no way for the model to read UI state directly. The only view-to-model push is `ui/update-model-context` and `ui/message`.

## Cache evidence

Three independent sources:

1. API JSONL log for `/assets/*` in `LOG_DIR`. Fields: time, path, `If-None-Match`, `Sec-Fetch-Dest`, `Referer`, user agent, `viewId`. A request that never arrives means a cache hit. `get_asset_fetch_log` and `/api/debug/asset-log` expose it.
2. The website posts `performance.getEntriesByType("resource")` to `/api/telemetry/resources`. `transferSize` 0 means a cache hit.
3. Tunnel or proxy access log, if the tunnel tool provides one.

Headers: `/assets/*` gets `public, max-age=31536000, immutable`. `index.html` gets `no-cache`. Both also send `Cloudflare-CDN-Cache-Control: no-store` so the Cloudflare edge does not cache them and every client fetch reaches origin and the API asset log (browser caching is unchanged).

## Chunking

- `React.lazy` routes: Dashboard, Orders, Analytics, Settings.
- Vendor split: react and charts (recharts) in separate chunks.
- `build.manifest` on. Second entry `embed` for inline mode.
- Acceptance: at least 6 hashed `.js` files in `app/web/dist/assets`.
- Data: seeded generator, 5000 orders. Endpoints: `/api/me`, `/api/orders` (filters, paging), `/api/stats`, `/api/products`, `POST /api/actions/apply`.

## What your existing app must add

Checklist for an existing enterprise app that you want to show inside Claude as a full-page view. Everything else in `app/` is demo business logic. The file names point to the working code.

| # | Where | What to add | POC code |
| --- | --- | --- | --- |
| 1 | Site response headers | `Content-Security-Policy: frame-ancestors https://claude.ai https://<hash>.claudemcpcontent.com`. Exact host, no wildcard. `<hash>` = first 32 hex of SHA-256 of the connector URL (see [Shell resource](#shell-resource)). Without it the frame stays blank | `app/api/src/static.ts` (`FRAME_ANCESTORS`) |
| 2 | Site CORS | Allow the shell origin `https://<hash>.claudemcpcontent.com` and your own origin on API routes (inline mode only; iframe mode calls your API same-origin) | `app/api/src/cors.ts` |
| 3 | Token handoff, MCP side | App-only tool (`_meta.ui.visibility: ["app"]`) that mints a short-lived JWT for the signed-in user. The MCP server holds a signing key and publishes it at `/.well-known/jwks.json` | `integration/mcp-server/src/tools/` (`mint_ui_token`), `src/http/issuer.ts` |
| 4 | Token handoff, API side | Trust the MCP issuer next to your existing IdP: accept `iss` = MCP URL, `aud` = your API audience, verify against the MCP JWKS. Same `jose` checks as for your own tokens | `app/api/src/middleware/auth.ts`, [auth.md](auth.md) |
| 5 | Bridge transport in the site | A transport that talks to the shell by `postMessage` to an exact origin: `hello`, `token:request`, `ready`, `failed`, `state:event`. Keep your app logic behind an interface so it also runs standalone | `app/web/src/transport/frame.ts`, `app/web/src/transport/index.ts`, protocol in `packages/shared/src/bridge.ts` |
| 6 | Inline entry (optional) | A second bundle entry that mounts the app into the shell page without an iframe. Fallback when `frameDomains` is gated | `app/web/src/embed.tsx`, `app/web/src/transport/inline.ts` |
| 7 | Command bridge | One component that applies host commands (`cmd`, `view:call`) to the live UI: set filters, navigate, read state. Needed for `set_ui_filters` and the view tools | `app/web/src/components/CommandBridge.tsx` |
| 8 | Link login (optional) | Fallback sign-in through the default browser (`ui/open-link`): create code, user signs in elsewhere, frame polls once | `app/api/src/link.ts`, `app/web/src/pages/` |
| 9 | File upload (optional) | Endpoint that takes raw bytes per user and sniffs the type by content. The model reads it with `get_uploaded_file` | `app/api/src/uploads.ts`, `app/web/src/components/UploadButton.tsx` |
| 10 | Telemetry (optional) | Asset log and resource-timing endpoint to measure caching. Not needed in production | `app/api/src/assetlog.ts`, `app/api/src/debug.ts`, `app/api/src/telemetry.ts` |
| 11 | Hosting | Three public HTTPS hostnames, byte-identical URLs in env and plugin. Do not let a CDN cache the assets if you need request logs (`Cloudflare-CDN-Cache-Control: no-store`) | [getting-started.md](getting-started.md) |

Rows 1 to 5 are the minimum for a working full-page view. Rows 6 to 10 are optional. What does not work inside the frame (popups, downloads, cookies) is in [limitations.md](limitations.md).

## Environment variables

Names live in `.env.example`. Values never go in git. `deploy/gen-secrets.sh` writes `.env.local` (mode 0600, git-ignored) and prints nothing secret. In development with `NODE_ENV` not `production`, missing keys are generated ephemerally. In production a missing value is a startup error.

| Name | Used by | Meaning |
| --- | --- | --- |
| `PUBLIC_WEB_URL` | api, web, mcp-server, auth | Public origin of the website and API. No trailing slash. API token audience |
| `PUBLIC_MCP_URL` | mcp-server, auth, plugin build | Public MCP URL including `/mcp`. MCP token audience. Source of `ui.domain` |
| `PUBLIC_AUTH_URL` | auth, api, mcp-server | Public issuer URL of the IdP |
| `OIDC_JWKS_PRIVATE` | auth | Private signing keys for the IdP |
| `OIDC_COOKIE_KEYS` | auth | Cookie signing keys for the IdP |
| `MCP_MINT_JWK_PRIVATE` | mcp-server | Private key for handoff tokens and self-minted API tokens |
| `DEMO_USER_PASSWORD` | auth | Password for `alice` and `bob` |
| `FRAME_ANCESTORS` | api | `frame-ancestors` list. Default `https://claude.ai` plus the computed `ui.domain` host |
| `UI_DOMAIN` | mcp-server | Overrides the computed `_meta.ui.domain`. Unset by default |
| `OPEN_WAIT_MS` | mcp-server | How long `open_sales_console` waits. Default 1500 (see E1 evidence) |
| `ALLOW_INFRAME_LOGIN` | web, auth, api | Enables the in-frame redirect login experiment (E5). Off by default |
| `LOG_DIR` | api, run scripts | Asset log, pid files, process logs |
| `PORT` | each service | 8811 api, 8812 mcp-server, 8813 auth |
| `HOST` | each service | Listen address, default `127.0.0.1` |
| `API_INTERNAL_URL` | mcp-server | Base URL for server-side API calls; default `PUBLIC_WEB_URL` |

## Design decisions

| Decision | Why | Rejected |
| --- | --- | --- |
| Local processes plus tunnel or reverse proxy | Plain Node processes, no container stack. Iterate fast | Docker compose behind a proxy |
| npm workspaces, Node 24, ESM, TypeScript strict | One install, shared types | Separate repos |
| Own IdP with `oidc-provider` (CIMD plus DCR fallback) | Library, light, MIT. Claude picks CIMD only when metadata has `client_id_metadata_document_supported` and `none` in token auth methods | Keycloak (heavy JVM), Hydra (needs separate login app), mock-oauth2-server (test only) |
| Token handoff for iframe auth | Docs show a server tool returning a short-lived token with app-only visibility, passed by postMessage to the site | Cookies in the iframe (need `ui.domain`, partitioned cookies, browser-dependent), OAuth popups (`window.open` does not open) |
| Link login as fallback | `ui/open-link` opens the default browser. Iframe polls the server for the result | In-frame redirect as primary (experiment E5 only) |
| Short `open_sales_console` wait with `unconfirmed` | Claude Cowork renders the view only after the tool result (E1 evidence: open returned 04:44:13 after a 20 s wait, first `report_ui_ready` 04:44:15), so waiting is pure delay. A 1.5 s wait catches hosts that render during the call; the result text tells the model to follow up with `get_ui_status` | Fire-and-forget open. Unbounded wait |
| Long-poll for model commands | The spec has no server-to-view push for arbitrary commands | Model-visible app-registered tools (model visibility not stated in spec) |
| In-memory state | POC scope. Restart means reconnect | Database |
| Stateless streamable HTTP `/mcp` | No session affinity to manage | Stateful sessions |
| v2 split MCP packages, exact pins | `ext-apps` peers on v2 `client` and `server` | `@modelcontextprotocol/sdk` v1 (no `registerAppTool`) |
| Exact version pins, no age-rule override | npm `min-release-age` is 7 days on the build machine | Newest tags |

## Risks

| # | Risk | Mitigation |
| --- | --- | --- |
| 1 | Host renders the view after the tool result (confirmed in Claude Cowork, E1) | Resolved: `unconfirmed` path with a short `OPEN_WAIT_MS`, then `get_ui_status` with `wait_ms` 15000. See [limitations.md](limitations.md) |
| 2 | `frameDomains` gated for custom connectors | Resolved for the tested setup: the nested iframe rendered. Fallback stays: `iframe_no_hello` after the 8 s watchdog, then inline mode. See [limitations.md](limitations.md) |
| 3 | CIMD is experimental | DCR fallback stays on |
| 4 | In-memory state | Restart means reconnect the connector |
| 5 | Host rejects app `tools/call` while the originating call is in flight | `unconfirmed` path. Store records readiness anyway |
| 6 | v2 SDK API names read from source only | Smoke-compile before building on them |
| 7 | Remote tool timeout unknown | `OPEN_WAIT_MS` 1500, tunable. Claude Cowork returned `unconfirmed` after a 20 s wait and rendered only afterwards (E1). Docs state 45 s only for view-registered app tools. See [limitations.md](limitations.md) |
| 8 | Cowork may not render MCP Apps at all | Resolved: Cowork rendered the view in the live test. Desktop chat control column not run. See [limitations.md](limitations.md) |
| 9 | Tunnel hostnames change between runs | Needs stable hostnames: `ui.domain`, audiences and `.mcp.json` all derive from them |

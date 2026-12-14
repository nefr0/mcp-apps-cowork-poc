# @poc/mcp-shell

Layer (b), MCP integration: the sandboxed view that frames your site. See [Layers](../../docs/architecture.md#layers).

The `ui://sales-console/shell.html` view. The Claude host renders it in a sandbox. It runs the MCP Apps `App`, shows the website in an iframe (or mounts it inline), and relays messages between the website and the MCP server and host.

## Files

- `index.html`: page skeleton, status strip, and the `poc-web-origin` meta tag. The MCP server rewrites that tag to the real website origin when it serves the resource. The default is `http://localhost:8811`.
- `src/main.ts`: thin wiring. Creates the `App`, sets all handlers (`ontoolinput`, `ontoolresult`, `onteardown`) before `connect()`, creates the iframe, checks origin and source of incoming `postMessage` events.
- `src/attach.ts`: builds the `ui/message` content for an uploaded file from the host capabilities.
- `src/bridge-relay.ts`: all relay logic as a class that takes `{app, postToWeb, now}`. Open sequence, hello watchdog, token minting, state batching, model-context debounce, command poll loop, prompt/tool/link relays.
- `src/view-tools.ts`: registers the model-facing `view_navigate`, `view_set_filters`, `view_get_state`, `view_click_action` with `app.registerTool` before `connect()` (the App declares `tools: {listChanged: true}`). Each call goes through `BridgeRelay.viewCall`.
- `src/inline.ts`: inline mode. Fetches `/.vite/manifest.json` from the website, loads the `src/embed.tsx` entry and its css, calls `mount(el)`. Provides `window.__POC_INLINE_BRIDGE__` (`post`, `subscribe`) wired to the same relay. No origin checks: it is an in-process channel.
- `src/status-strip.ts`: the small top bar showing stage, mode and the last error.
- `test/`: vitest with a fake App and a fake channel.

## Behaviour

- After `connect()` the shell waits up to 2 s for tool input, then reports `shell_ready` (status `pending`, with `ancestorOrigins` when the browser exposes them).
- iframe mode: if the website sends no `hello` within 8 s, reports `failed`, stage `site_loaded`, reason `iframe_no_hello`.
- On `hello`: reports `site_loaded`, sends `init`, mints a token with `mint_ui_token`, sends `token`. `token:request` mints again.
- `ready` becomes `report_ui_ready` with status `ready` and starts the command loop (`poll_ui_commands`, 20 s wait, 2 s backoff on error).
- `state:event` is batched for 500 ms into `sync_ui_state`; `updateModelContext` is debounced 800 ms and its text stays within 1500 bytes.
- `ui:tool` only relays tools that are visible to the app and not app-only (`open_sales_console`, `query_sales_data`, `save_snapshot`). Others get `tool_not_allowed`.
- View tools: the host calls `tools/call` on the App. The relay waits up to 10 s for the website to be ready (else `view_not_ready`), posts `view:call` with an envelope id, and resolves on the `view:result` with that id. No result in 30 s gives an `isError` result `{"error":"timeout","note":"action may have happened"}`. Results are JSON text plus `structuredContent`. `view_get_state` adds `display_mode` and `recent_events` (the last 20 state events). A successful `view_set_filters` updates the shell filters and schedules the model context.
- `ui:openLink` only accepts http(s) URLs.
- `ui:attach` becomes `app.sendMessage` content from `src/attach.ts` `buildAttachContent`: a text note with the upload id always first, then an image block (host reports `message.image`) or a resource block `upload://<id>/<name>` (host reports `message.resource`, file has an excerpt). The host composer only prefills, so the user still presses send.
- The first `report_ui_ready` (shell_ready) carries `host`: the `message` and `updateModelContext` modalities, sandbox and version from `getHostCapabilities` (E9 logging).

## Run

- Build: `npm run build -w @poc/mcp-shell`. Output is exactly one file, `dist/index.html` (vite plus vite-plugin-singlefile). The MCP server reads it as the shell resource.
- Test: `npm test -w @poc/mcp-shell`
- Typecheck: `npm run typecheck -w @poc/mcp-shell`

## Env

None at runtime. The website origin comes from the `poc-web-origin` meta tag. For inline mode the server must set the resource CSP `resourceDomains` and `connectDomains` to the website origin, and for iframe mode `frameDomains`.

## Tests

Plain English: a fake App records tool calls and a fake channel records messages to the website. Tests check the open sequence, the 8 s watchdog failure, event batching with debounced model context, the command poll to cmd to ack round trip, and the `ui:tool` round trip.

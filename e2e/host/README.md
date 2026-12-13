# e2e test host

A small stand-in for Claude's MCP Apps host, used by the Playwright specs.

## What it does
- `startTestHost({ mcpUrl, accessToken, port?, uiPort? })` starts two local HTTP servers and returns `{ url, uiOrigin, close() }`.
- Node side: an MCP client connects to `mcpUrl` with `Authorization: Bearer <accessToken>`.
  - `GET /host/tools` lists tools.
  - `POST /host/call-tool {name, args}` calls a tool (model-initiated calls and the openApp call).
  - `GET /host/resource?uri=` reads a resource.
  - `POST /host/proxy {method, params}` forwards any MCP request (used for app tool calls).
  - `POST /host/stage {html, csp, blockFrames}` stores app HTML and returns its URL on the app origin.
- App HTML is served from `http://127.0.0.1:<uiPort>/ui`, a different origin from the host page (`http://localhost:<port>/`), with a CSP header built from the resource `_meta.ui.csp` (frame-src = frameDomains, connect-src = connectDomains, script/style/img/font = resourceDomains).
- Browser side (`window.hostApi` on the host page):
  - `openApp(toolName, args, { blockFrames? })` starts the tool call without waiting, renders the app in a sandboxed iframe (`allow-scripts allow-same-origin allow-forms`), connects an AppBridge, sends the tool input, then the tool result when the call finishes. Resolves to the tool result. `blockFrames: true` forces `frame-src 'none'`.
  - `callTool(name, args)` makes a model-style tool call.
  - `listViewTools()` sends `tools/list` to the open app through its AppBridge and returns the tools the app registered. `callViewTool(name, args)` sends `tools/call` the same way. Both use the most recently opened app and throw if none is open.
  - `modelContext()`, `messages()`, `openedLinks()`, `toolCallsFromApp()` return what the app sent.
- App iframes carry `data-testid="app-frame"`; the page sets `body[data-host-ready=true]` once `hostApi` exists.

## Files
- `index.ts` node servers and MCP client; bundles `browser.ts` with esbuild at startup.
- `browser.ts` host page script (AppBridge wiring).
- `csp.ts` app CSP builder. `types.ts` shared types (`HostApi`).
- `smoke.ts` self-contained check with an in-process fake MCP server and Playwright chromium.

## Run
`npx tsx e2e/host/smoke.ts` (needs `npx playwright install chromium` once).

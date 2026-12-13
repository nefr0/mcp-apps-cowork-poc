# Sequences

Participants: Model (Claude), Host (Claude app), Shell (`mcp-shell`, sandboxed `ui://` view), Web (website iframe), MCP (`mcp-server`), API, Auth (IdP).

## 1. Open the console

`open_sales_console` blocks until the view confirms, fails, or `OPEN_WAIT_MS` (default 1500) runs out. The store always records readiness, even after a timeout.

Stages: `shell_ready`, `site_loaded`, `authed`, `data_ready`.

### 1a. Ready

```mermaid
sequenceDiagram
  participant Model
  participant Host
  participant MCP
  participant Shell
  participant Web
  participant API
  Model->>Host: call open_sales_console
  Host->>MCP: tools/call (Bearer, aud = MCP URL)
  MCP->>MCP: register pending open, await
  Host->>Shell: render ui://sales-console/shell.html
  Shell->>Host: App.connect (handlers set first)
  Host-->>Shell: ontoolinput (open_id)
  Shell->>Web: create iframe, start 8 s hello watchdog
  Web->>Shell: hello
  Shell->>MCP: mint_ui_token {viewId}
  MCP-->>Shell: {token, exp}
  Shell->>Web: init {viewId, filters, mode}
  Shell->>Web: token {jwt, exp}
  Web->>API: GET /api/me (Bearer, aud = API)
  Web->>API: GET /api/orders
  Web->>Shell: ready {stage: data_ready}
  Shell->>MCP: report_ui_ready {viewId, status: ready, stage}
  MCP->>MCP: resolve pending open
  MCP-->>Host: {status: ready, stage, viewId, waited_ms}
  Host-->>Model: tool result
```

### 1b. Failed

```mermaid
sequenceDiagram
  participant Model
  participant MCP
  participant Shell
  participant Web
  Model->>MCP: open_sales_console
  MCP->>MCP: pending open, await
  Shell->>Web: create iframe, start 8 s hello watchdog
  Note over Shell,Web: iframe blocked (frameDomains not honored) or site down
  Shell->>Shell: watchdog expires
  Shell->>MCP: report_ui_ready {status: failed, stage: shell_ready, reason: iframe_no_hello}
  MCP-->>Model: {status: failed, stage, reason: iframe_no_hello}
  Note over Model: try mode inline, or report to user
```

A failure from the site (`failed {stage, reason}` on the bridge) travels the same way: Web to Shell, Shell calls `report_ui_ready` with `status: failed`, MCP returns it.

### 1c. Unconfirmed

```mermaid
sequenceDiagram
  participant Model
  participant Host
  participant MCP
  participant Shell
  Model->>Host: call open_sales_console
  Host->>MCP: tools/call
  MCP->>MCP: pending open, await up to OPEN_WAIT_MS
  Note over Host,Shell: host has not rendered the view yet, or blocks app tools/call while this call is in flight
  MCP-->>Host: {status: unconfirmed, stage, viewId, waited_ms}
  Host-->>Model: tool result
  Shell->>MCP: report_ui_ready (late)
  MCP->>MCP: store records readiness
  Model->>MCP: get_ui_status {wait_ms}
  MCP-->>Model: {status: ready or failed or unconfirmed}
```

Correlation: the model may pass `open_id` in the tool input. The view reads it from `ontoolinput`. Without it, the newest pending open for the same user `sub` is used.

## 2. State sync (UI to model context)

```mermaid
sequenceDiagram
  participant Web
  participant Shell
  participant MCP
  participant Host
  Web->>Web: fetch, calc or action finishes
  Web->>Web: summarize(kind, data)
  Web->>Shell: state:event {kind, summary}
  Note over Web,Shell: action summaries carry filters (applied) and draft
  Shell->>Shell: track applied and draft filters
  Shell->>Shell: batch events
  Shell->>MCP: sync_ui_state {viewId, snapshot {applied_filters, draft_filters, ...}, events[]}
  MCP->>MCP: store (ring of 200 events)
  Shell->>Host: updateModelContext (snapshot <= 1.5 KB, debounced 800 ms)
  Note over Host: each call overwrites the last one
```

## 3. Model queries

```mermaid
sequenceDiagram
  participant Model
  participant MCP
  participant API
  Model->>MCP: get_ui_state {source, detail, since, limit}
  MCP->>MCP: read store
  MCP-->>Model: summaries, user actions, calc results
  Model->>MCP: query_sales_data {view, use_ui_filters, filters, metric, group_by, limit}
  MCP->>MCP: resolve filters (UI filters or explicit)
  MCP->>MCP: mint API token for sub
  MCP->>API: GET /api/orders or /api/stats (Bearer)
  API-->>MCP: rows or aggregates
  MCP-->>Model: result (limit <= 50)
```

## 4. Model command: `set_ui_filters`

```mermaid
sequenceDiagram
  participant Model
  participant MCP
  participant Shell
  participant Web
  loop long poll
    Shell->>MCP: poll_ui_commands {viewId, wait_ms}
  end
  Model->>MCP: set_ui_filters {region, category, ...}
  MCP->>MCP: enqueue command, block
  MCP-->>Shell: {commands: [set_filters]}
  Shell->>Web: cmd {set_filters}
  Web->>Web: apply filters, refetch
  Web->>Shell: cmd:ack
  Shell->>MCP: ack_ui_command {command_id, ok, state}
  MCP-->>Model: {status: applied, state}
  Note over MCP,Model: no active view returns no_active_view. No ack in time returns timeout
```

## 4b. Model command: view tools

```mermaid
sequenceDiagram
  participant Host
  participant Shell
  participant Web
  Host->>Shell: tools/list
  Shell-->>Host: view_navigate, view_set_filters, view_get_state, view_click_action
  Host->>Shell: tools/call view_set_filters {region, apply}
  Shell->>Web: view:call {tool, args} (id)
  Web->>Web: apply filters, refetch
  Web->>Shell: view:result {ok, result} (same id)
  Shell->>Shell: update filters, schedule model context
  Shell-->>Host: CallToolResult (JSON text + structuredContent)
  Note over Shell,Host: site not ready in 10 s returns view_not_ready. No result in 30 s returns isError timeout
```

## 4c. Upload a file

```mermaid
sequenceDiagram
  participant User
  participant Web
  participant API
  participant Shell
  participant Host
  participant Model
  User->>Web: pick or drop a file
  Web->>API: POST /api/uploads?name= (raw body)
  API-->>Web: 201 UploadDetail (type sniffed, summary)
  Web->>Shell: state:event action file_uploaded {id, name, kind, summary}
  Shell->>Host: updateModelContext (text)
  Model->>API: get_uploaded_file via MCP (summary, text or image)
  User->>Web: Send to Claude
  Web->>Shell: ui:attach {id, note, excerpt?, image?}
  Shell->>Host: ui/message (text note, plus image or resource if the host reported it)
```

## 5. Buttons

```mermaid
sequenceDiagram
  participant User
  participant Web
  participant Shell
  participant Host
  participant MCP
  User->>Web: click "Ask Claude about this view"
  Web->>Shell: ui:prompt {text}
  Shell->>Host: app.sendMessage (prompt into chat)
  User->>Web: click "Save snapshot" or "Server recalculation"
  Web->>Shell: ui:tool {name, args}
  Shell->>MCP: app.callServerTool (save_snapshot or query_sales_data)
  MCP-->>Shell: result
  Shell->>Web: tool:result
  Web->>Shell: state:event {kind: action or calc, summary}
```

## 6. Connector OAuth (host to MCP server)

```mermaid
sequenceDiagram
  participant User
  participant Host as Claude
  participant MCP
  participant Auth
  User->>Host: connect connector
  Host->>MCP: POST /mcp (no token)
  MCP-->>Host: 401, WWW-Authenticate: Bearer resource_metadata=...
  Host->>MCP: GET protected resource metadata
  MCP-->>Host: authorization_servers[0] = PUBLIC_AUTH_URL
  Host->>Auth: GET authorization server metadata
  Auth-->>Host: endpoints, S256, CIMD supported, auth method none
  alt CIMD advertised
    Host->>Auth: authorize with client_id = metadata document URL
  else DCR fallback
    Host->>Auth: POST /register
    Auth-->>Host: client_id
  end
  Host->>Auth: authorize (code + PKCE S256, resource = MCP URL)
  Auth->>User: login and consent (alice or bob)
  Auth-->>Host: redirect https://claude.ai/api/mcp/auth_callback?code=...
  Host->>Auth: token (code_verifier, resource = MCP URL)
  Auth-->>Host: JWT access token (aud = MCP URL) and refresh token
  Host->>MCP: POST /mcp (Bearer)
  MCP->>MCP: jose verify: signature via JWKS, iss, aud = PUBLIC_MCP_URL, exp
```

## 7. Iframe auth: token handoff (primary)

```mermaid
sequenceDiagram
  participant Web
  participant Shell
  participant MCP
  participant API
  Web->>Shell: hello (and later token:request when exp is near)
  Shell->>MCP: mint_ui_token {viewId} (host adds user Bearer)
  MCP->>MCP: sign 5-min JWT (iss = PUBLIC_MCP_URL, aud = PUBLIC_WEB_URL, sub)
  MCP-->>Shell: {token, exp}
  Shell->>Web: token {jwt, exp} (postMessage, exact target origin)
  Web->>Web: keep in memory only
  Web->>API: fetch with Authorization: Bearer
  API->>MCP: JWKS /.well-known/jwks.json (cached)
  API->>API: verify iss, aud, exp
  API-->>Web: data
```

No cookies. A reload of the iframe asks again through `hello`.

## 8. Iframe auth: link login (fallback)

```mermaid
sequenceDiagram
  participant Web
  participant Shell
  participant Host
  participant Browser as Default browser
  participant API
  participant Auth
  Web->>API: POST /api/auth/link (create code)
  API-->>Web: {code}
  Web->>Shell: ui:openLink {url: WEB/auth/link?code=...}
  Shell->>Host: app.openLink
  Host->>Browser: open URL
  Browser->>Auth: PKCE auth-code login (top-level)
  Auth-->>Browser: redirect with code
  Browser->>API: exchange, bind token to link code
  loop poll
    Web->>API: GET /api/auth/link/:code
    API-->>Web: {status: pending}
  end
  Web->>API: GET /api/auth/link/:code
  API-->>Web: {status: ok, token, exp}
  Web->>Web: keep token in memory
```

Standalone use (website opened directly in a browser) runs the same top-level PKCE flow with `oauth4webapi` and needs no bridge.

# Driving a full-page enterprise app as a Cowork plugin: what works, what doesn't

This is the field report behind this repo. It lists what the proof of concept (POC) proved in real Claude, what the docs promise but nobody tested, and what the platform does not allow. Use it to decide whether an existing enterprise web app can run inside Claude Cowork as an MCP App, and which patterns to copy.

Row numbers are stable ids. The README and other docs refer to them, so they never get renumbered. A row with a letter suffix (for example 12a) is one row of the plan split so each part carries exactly one status.

## 1. Summary verdict

1. A full-page web app can run inside Cowork. A small MCP App shell loads your real site in a nested iframe (`csp.frameDomains`). It rendered in the Claude side pane, signed in through a handoff token and loaded live data. All of that was seen live.
2. The host renders the view only after the tool result returns. A tool that waits for the view to confirm itself cannot succeed, so open fast and confirm later.
3. The model sees tool `content` text only. Keep UI data out of the context on purpose and give the model small tools that pull compact summaries.
4. Many embedded-site rules are documented, not tested here: no popups, no downloads, no `window.open`, no cookies without `Partitioned`. Design for them from day one.
5. Six items stay unverified live: calling view tools from the model, in-frame and link login, the plugin slash command, file upload in real Claude, `updateModelContext`, and a controlled cache test. Do not build on them before you test them.

## 2. Legend and test environment

Test environment: Windows Claude Desktop 1.34493.1.0, Cowork, custom connector installed from an uploaded plugin, 2026-12-13. Claude docs pages carry no publish date, so every "Per Claude docs" row names the day the page was read.

| Status | Meaning |
| --- | --- |
| `Verified live` | Seen in the environment above on 2026-12-13. The Evidence cell names a log timestamp, a commit, or says that no artifact is stored in this repo. |
| `Per spec` | Stated by the MCP Apps spec 2026-01-26 (or its draft). Not tested here. |
| `Per Claude docs` | Stated by a Claude docs page, read on the date in the row. Not tested here unless the row says so. |
| `Unverified` | Not observed live and not (clearly) documented. Treat as open. |
| `Repo fact` | A property of this POC, not of the platform. |
| `Not run` | A planned test that has not been run. |

Evidence names:

- Event log: `logs/mcp-events.jsonl` (one JSON line per tool call, UTC). Asset log: `logs/asset-requests.jsonl`. Browser resource timing: `logs/resource-timing.jsonl`. The `logs/` folder is git-ignored; the quoted lines are in [experiments.md](experiments.md).
- The event log holds calls from two users. Only the user whose view ids also appear in the resource timing log (UUID view ids, Windows browser User-Agent in the asset log) counts as live host evidence. Calls with view id `v1` come from the other user and are not counted as host evidence.

## 3. What works

| # | Item | Status | Finding and pattern | Evidence |
| --- | --- | --- | --- | --- |
| 5a | View renders in the Claude side pane | Verified live | Claude "fullscreen" is the side pane next to the chat ("Showing in another pane"). Plan for roughly half the chat width, minimum about 320 px. | Maintainer observation 2026-12-13; no screenshot stored in this repo. The event log shows the shell loaded inside the host: `report_ui_ready` `shell_ready` at 2026-12-13T04:44:15.180Z with `ancestorOrigins` = the sandbox host and `https://claude.ai`. |
| 6a | View-registered tools are listed by Claude | Verified live | Claude requests the view's tool list ("App view tool list") and finds tools registered with `App.registerTool`. Discovery only. Whether the model calls them is row 6b. | Claude's own "App view tool list" request for the view, seen by the maintainer in the live session 2026-12-13 (not stored in this repo). |
| 7 | Nested iframe of your own site via `csp.frameDomains` | Verified live | Works for a custom connector installed from an uploaded plugin. The shell sets `frameDomains` to your web origin and the site loads inside the shell. | Event log: `site_loaded` at 04:44:15.338Z and `data_ready` at 04:44:16.397Z for view `142763`. Asset log: 2026-12-13T04:32:14Z asset requests with `sec_fetch_dest` script, `sec_fetch_site` cross-site, referer = the sandbox host. |
| 10 | Connector sign-in with CIMD (client ID metadata document) | Verified live | Claude registered through CIMD against `oidc-provider` 9.16. Needs `client_id_metadata_document_supported`, auth method `none`, and redirect `https://claude.ai/api/mcp/auth_callback`. The consent page needs CSP `form-action 'self' https:`; with only `'self'` the redirect after "Allow" silently does nothing. | Commit `4f67d91` (fix and test). Live tool calls under the signed-in user in the event log from 04:41:08Z onward. |
| 12a | Sign-in of the embedded site by handoff token | Verified live | The shell asks an app-only tool (`mint_ui_token`) for a short-lived token and passes it to the iframe with `postMessage`. The site then loads its own data with that token. | Event log, live view `142763`: `mint_ui_token` 04:44:15.292Z, `site_loaded` 04:44:15.338Z, `data_ready` 04:44:16.397Z (`get_ui_status` returned ready in 185 ms). Resource timing 04:44:29Z shows `/api/me` and `/api/orders` fetched in the frame. |
| 15a | Site chunks served from browser cache on a later open | Verified live (one observation) | In the 04:44 view all 7 entry chunks had `transferSize` 0 with `encodedBodySize` above 0, which is a cache hit, and the origin asset log has no request after 04:35:03Z. The first views at 04:32 and 04:33 hit the origin for the same files. This is one uncontrolled observation. The same chat, new chat and server restart cases are row 15b. | `logs/resource-timing.jsonl` entries 04:33:47Z (network) and 04:44:15Z (cache); `logs/asset-requests.jsonl` last entry 04:35:03Z. Details: E6 in [experiments.md](experiments.md). |
| 18a | Long-poll tool calls keep running in a live view | Verified live | The view repeats an app-only `poll_ui_commands` call that holds for 20 s. In the live Cowork view the host let 130 calls through over 45 minutes, each 20.0 to 20.1 s, all with status `ok`. This proves the transport. It does not prove a model command reached the view (row 18b). | Event log, view `142763`: first call 04:44:36.417Z, last 05:30:16.451Z, durations 20002 to 20128 ms. |
| 18c | Model pulls UI state with a tool | Verified live | The view pushes a compact state with `sync_ui_state` and the model reads it with `get_ui_state`. Use this instead of hoping the model sees the screen. | Event log: `sync_ui_state` 04:44:16.893Z, then model tool `get_ui_state` 04:44:19.373Z. |

Open flow as it ran live (all times 2026-12-13, UTC):

```mermaid
sequenceDiagram
    participant M as Model
    participant S as MCP server
    participant V as Shell in host
    participant W as Your site in iframe
    M->>S: open_sales_console
    Note over S: 04:44:13.060 returned unconfirmed after a 20 s wait
    S-->>M: result (host now renders the view)
    V->>S: report_ui_ready shell_ready (04:44:15.180)
    V->>S: mint_ui_token (04:44:15.292)
    V->>W: handoff token via postMessage
    W->>S: report_ui_ready site_loaded (04:44:15.338)
    W->>S: report_ui_ready data_ready (04:44:16.397)
    M->>S: get_ui_status returns ready
    V->>S: sync_ui_state (04:44:16.893)
    M->>S: get_ui_state (04:44:19.373)
```

## 4. Limitations and workarounds

| # | Item | Status | Finding and workaround | Evidence |
| --- | --- | --- | --- | --- |
| 1 | The view renders only after the tool result | Verified live | A tool that blocks until the view confirms always times out its own wait. Workaround: the open tool returns within about 1.5 s (`OPEN_WAIT_MS`) and the model calls `get_ui_status(wait_ms)` afterwards. | Event log: `open_sales_console` returned `unconfirmed` at 04:44:13.060Z after 20030 ms. First view report at 04:44:15.180Z, `get_ui_status` ready in 185 ms at 04:44:16.397Z. |
| 2 | The model reads tool `content` text only, not `structuredContent` | Verified live | The spec says `structuredContent` is "not added to model context", and Claude behaved that way. Workaround: put a one-line summary plus compact JSON in the text and cap it (this POC caps at 4000 bytes for large tools and 1500 for others). Return the detail in a second tool call. | Maintainer observation 2026-12-13; no log line stored. Cap code: `integration/mcp-server/src/tools/model-text.ts`. Spec: https://github.com/modelcontextprotocol/ext-apps/blob/main/specification/2026-01-26/apps.mdx (read 2026-12-12). |
| 3a | `ui/message` is prefilled, not auto-sent | Verified live | The text lands in the composer with a caution banner and the user must press send. Never design a flow that needs the message to be sent without the user. | Maintainer observation 2026-12-13; no screenshot stored in this repo. Same behaviour in the docs, see row 3b. |
| 3b | `ui/message` accepts text blocks only | Per Claude docs | Claude "refuses a blank message, and can refuse a message that contains any other kind of block"; the docs list text only. An image or resource block is not accepted. Limits: 8,000 characters in total, at most 3 consecutive line breaks, at most 64 consecutive spaces or tabs. The POC "Send to Claude" therefore sends a text note with the upload id and the model reads the file with `get_uploaded_file`. The image or resource block is sent only when the host reports that capability, and Claude is not expected to. | https://claude.com/docs/connectors/building/mcp-apps/send-messages.md (read 2026-12-14). Fallback code: `integration/mcp-shell/src/attach.ts`. |
| 4a | `requestDisplayMode` needs a user gesture | Per Claude docs | Call it from a click or key handler. Without a recent press Claude refuses and returns the current mode. An undefined mode rejects the promise. | https://claude.com/docs/connectors/building/mcp-apps/display-modes.md (read 2026-12-13). |
| 5b | Display mode rules | Per Claude docs | Claude offers `inline` and `fullscreen` only; `pip` is not offered. `fullscreen` opens the side pane and the user can expand it to full screen from the pane title bar. `_meta.ui.preferredDisplayMode: "fullscreen"` is a Claude-only hint that Claude tries once. Re-layout on `hostcontextchanged` using `containerDimensions`. | https://claude.com/docs/connectors/building/mcp-apps/display-modes.md (read 2026-12-13); spec 2026-01-26 display modes https://github.com/modelcontextprotocol/ext-apps/blob/main/specification/2026-01-26/apps.mdx (read 2026-12-13). |
| 6c | View tool limits and approval | Per Claude docs | Per view: 64 tools at most, all definitions 1 MiB of JSON, names `[A-Za-z0-9._-]` up to 128 characters. The view must answer within 45 seconds (the user's approval time does not count). Claude asks the user to approve a view tool before it runs unless the user chose Always allow; changing a tool name, title, description or schema can ask again. Calls the view makes itself with `app.callServerTool` need no approval. | https://claude.com/docs/connectors/building/mcp-apps/app-tools.md (read 2026-12-14). |
| 8 | The site must allow the sandbox host to frame it | Per Claude docs | Send `Content-Security-Policy: frame-ancestors https://<hash>.claudemcpcontent.com https://claude.ai`. Never a wildcard on `claudemcpcontent.com`. Without it the frame stays empty. The POC builds this from `FRAME_ANCESTORS` and the computed host. | https://claude.com/docs/connectors/building/mcp-apps/embedded-sites.md (read 2026-12-13). Header code: `app/api/src/static.ts`. |
| 9 | `ui.domain` ties the sandbox host to the connector URL | Per Claude docs | The host is the first 32 hex characters of `sha256(connector URL)` plus `.claudemcpcontent.com`, hashed over the exact URL string. A trailing slash changes the hash. The POC derives it from `PUBLIC_MCP_URL`; `UI_DOMAIN` overrides. | https://claude.com/docs/connectors/building/mcp-apps/getting-started.md and https://claude.com/docs/connectors/building/mcp-apps/troubleshooting.md (both read 2026-12-12). |
| 11 | Token audience must equal the connector URL byte for byte | Per Claude docs | The audience of the connector token is checked against the URL users entered. The POC sets it from `PUBLIC_MCP_URL`, which must match `.mcp.json` exactly. | https://claude.com/docs/connectors/building/authentication.md (read 2026-12-12). Design: [auth.md](auth.md). |
| 12b | What the host does not pass to the embedded site | Per Claude docs | No session is passed to the site. `document.requestStorageAccess()` is rejected. Cookies need `SameSite=None; Secure; Partitioned`. No popups. Use the handoff token of row 12a instead of a cookie session. | https://claude.com/docs/connectors/building/mcp-apps/embedded-sites.md (read 2026-12-13). |
| 13 | Iframe restrictions | Per Claude docs | No `window.open` or `target=_blank`. `alert`, `prompt` and `print` do nothing, `confirm()` returns false, downloads are blocked, the site cannot navigate the Claude page. Camera, microphone, geolocation and `clipboardWrite` are lost in views that embed a site, and `requestFullscreen` may fail. Replace dialogs with in-app UI, and send downloads and external pages through `ui/open-link` (not tested, row 12c). | https://claude.com/docs/connectors/building/mcp-apps/embedded-sites.md (read 2026-12-13). |
| 14a | A CDN can hide repeat fetches | Verified live | Cloudflare cached `/assets/*.js` at the edge, so the origin saw no repeat requests and the cache test was blind. The origin now sends `Cloudflare-CDN-Cache-Control: no-store` (the browser keeps `max-age=31536000, immutable`). | Commit `c8e5461` (2026-12-12T21:27Z; "Edge cached /assets/*.js, so origin asset log missed repeat fetches"). Asset log 2026-12-12T21:27:01Z to 21:27:07Z: four requests for one chunk within six seconds all reached the origin. |
| 14b | Edge bot protection and edge-injected scripts | Verified live | Cloudflare Bot Fight returns error 1010 for the default python `urllib` User-Agent; set an explicit one in scripts. The resource timing also shows Cloudflare's injected `beacon.min.js` and a `/cdn-cgi/rum` call inside the frame: switch off automatic Web Analytics injection or allow it in your CSP. | Error 1010 seen on the public deploy 2026-12-13 (no log stored). Resource timing entries for views `d1e4d3` (04:33:47Z) and `142763` (04:44:15Z). |
| 19a | No server-to-view push | Per spec | The spec has no channel for the server or model to push to a view. Model-to-UI commands need a long-poll tool (as in row 18a) or view tools (row 6). | Spec 2026-01-26 https://github.com/modelcontextprotocol/ext-apps/blob/main/specification/2026-01-26/apps.mdx (read 2026-12-12). |
| 20 | Availability varies by plan and surface | Per Claude docs | Side pane, entry points, app tools and embedded sites for custom connectors are not in every organization. Cowork and chat are one unified experience on Pro, Max and Ultra; Team and Enterprise only where "Chat and Cowork unified" is on. Mobile docs conflict: the design guidelines describe full screen on mobile, the support article says interactive connectors are not on Claude Mobile yet. Test in the unified experience of your own organization. | https://support.claude.com/en/articles/13454812-use-interactive-connectors-in-claude and https://support.claude.com/en/articles/16761823-claude-cowork-and-chat-are-one-claude (both read 2026-12-13, undated "Updated this week"); https://claude.com/docs/connectors/building/mcp-apps/display-modes.md (read 2026-12-13). |
| 21a | Tool call timeout | Per Claude docs | 240 seconds per tool call on claude.ai and Claude Desktop. The 45 second limit in row 6c is a separate limit for view tools only. Longest call seen live in this POC: 20.1 s (see row 18a). | https://claude.com/docs/connectors/building/index.md (read 2026-12-14). |
| 22 | In-memory state, single process, demo identity provider | Repo fact | The POC keeps sessions, uploads and commands in memory in one process and ships a demo `oidc-provider`. These are POC limits, not platform limits. Use a shared store and your own IdP in production. | [architecture.md](architecture.md). |

## 5. Unverified and open

Do not build on these before you test them in your own organization.

| # | Item | Status | What is known | Evidence |
| --- | --- | --- | --- | --- |
| 4b | Display mode request by a real user gesture | Unverified | The gesture rule is documented (row 4a). The live run has no log of a refused or accepted request. | No log, and no experiment row covers it yet. |
| 6b | Does the model actually call view tools | Unverified | Discovery is verified (row 6a). The model calling `view_navigate` and the other three, including the approval prompt, was not recorded. Long-poll (row 18a) stays the fallback. | No log. Experiment E8. |
| 12c | Link login and in-frame redirect login | Unverified | Link login (`ui/open-link` to the system browser, then poll) is experiment E4. In-frame redirect login with partitioned cookies is E5. Neither was run live. | Experiments E4 and E5: `not run`. |
| 12d | A plugin-bundled connector counts as a custom connector | Unverified | The `frameDomains` iframe worked (row 7) for the connector installed from the uploaded plugin, so it was treated as allowed in this organization. The docs do not say whether a plugin install counts as "added by URL". Other organizations may differ. | https://claude.com/docs/plugins/build.md (read 2026-12-14) lists the connector under Connectors on the plugin page without calling it custom; https://claude.com/docs/connectors/building/mcp-apps/embedded-sites.md (read 2026-12-13). |
| 15b | Controlled cache matrix and `ui://` shell caching | Unverified | Same chat, new chat and server restart were not separated; the logs do not say which case the 04:44 view was. Whether Claude caches the `ui://` shell HTML is not stated in the docs. | Experiment E6 in [experiments.md](experiments.md). |
| 16a | Plugin slash command `/sales-console-poc:open-console` in Cowork | Unverified | The docs say plugin commands load in Cowork and the user types `/plugin-name:command`. The model still runs the tool. Not run live. | https://claude.com/docs/plugins/build.md and https://claude.com/docs/plugins/platform-support.md (both read 2026-12-13). |
| 16b | Global entry point tile | Per Claude docs | Tool `_meta["openai/ui"] = {"entrypoints":[{"type":"global"}]}` plus `_meta.ui.resourceUri` adds a tile on the Artifacts page and opens the view in a new conversation. Stated for web only; Cowork and Desktop are not stated. Changes can take about two hours, or use Refresh tools list. | https://claude.com/docs/connectors/building/mcp-apps/entry-points.md (read 2026-12-13). |
| 16c | Pin the app to the sidebar | Per Claude docs | Users pin through Library "+" then Pin to sidebar. Web and Desktop, new experience, "rolling out", not on Claude Mobile. Cowork is not named. | https://support.claude.com/en/articles/13454812-use-interactive-connectors-in-claude (read 2026-12-13). |
| 17 | File upload in real Claude | Unverified | File picker and drag-drop inside the nested frame, the upload to your own API, the model reading the file with `get_uploaded_file`, and "Send to Claude". Passes in the e2e test host only. Run it in Cowork before you rely on it. | `e2e/specs/upload.spec.ts` (test host). Experiment E9. |
| 18b | `set_ui_filters` command reaches the view | Unverified | The model-visible `set_ui_filters` queues a command, the long-poll returns it and the view acknowledges with `ack_ui_command`. The event log holds four such round trips (04:39:48Z, 04:40:18Z, 04:40:30Z, 04:41:08Z), but they come from the other user with view id `v1` (latency 0 to 45 ms), so they are not counted as Cowork evidence.  | Event log lines for `set_ui_filters` and `ack_ui_command`. |
| 18d | `updateModelContext` and prompt or tool buttons | Unverified | Whether the model sees a snapshot the view stores with `updateModelContext`, and whether the prompt and tool buttons work. Not run. | Experiment E7 empty. |
| 21b | Tool call timeout in Cowork | Unverified | The docs name claude.ai and Claude Desktop (row 21a). Cowork is not stated separately. Calls longer than about 20 s were not tried. | https://claude.com/docs/connectors/building/index.md (read 2026-12-14). |
| 23 | Desktop chat as control column | Not run | Every experiment ran in Cowork only. The Desktop chat column of the experiments is empty. | [experiments.md](experiments.md). |

## 6. Recommended patterns

For a team that wants to put an existing full-page enterprise app into Cowork. Each pattern points to its row.

**Architecture**

1. Keep the MCP App tiny. The `ui://` resource is a few-kilobyte shell. Your real app stays a normal site that you already deploy, loaded through `csp.frameDomains` (row 7). You change the site without changing the plugin.
2. Add a thin embed mode to the site: a second entry that boots without your normal router chrome, trusts only the shell origin, and talks over `postMessage`. See the "what your existing app must add" list in [architecture.md](architecture.md#what-your-existing-app-must-add).
3. Ship the plugin with the connector URL only. Secrets, users and data stay on your server, and the zip carries no credentials. See [plugin.md](plugin.md).
4. Offer an inline fallback. If the host refuses the frame (the shell reports `iframe_no_hello`), render a reduced inline view (rows 7 and 12d).

**Opening and state**

5. Open fast, confirm later (row 1). The open tool returns at once with a status, and a second tool `get_ui_status(wait_ms)` waits for readiness. Tell the model in the tool text which one to call.
6. Keep the model context small (row 2). Return a one-line summary and compact JSON in `content`, cap it, and expose one query tool for detail. Never rely on `structuredContent`.
7. Let the model read the screen through a tool, not by magic (row 18c). The view pushes a compact state with an app-only tool and the model reads it with a model-visible tool.
8. For model-to-UI commands there are two options. View tools are cleaner, but the model calling them is unverified (row 6b) and they bring the 64 tool limit, the 45 s window and the approval prompt (row 6c). A long-poll tool works on the transport level today (row 18a): a 20 s hold, an acknowledge call, and stop polling when the view is torn down. Each poll is a real tool call; the live view made about three per minute for as long as it stayed open.

**Sign-in**

9. Use two layers. Claude signs in to your MCP server with OAuth (CIMD works, row 10). Your site inside the frame gets a short-lived token from an app-only tool and the shell passes it with `postMessage` (row 12a). Check the origin on both sides, bind the audience, keep the lifetime to minutes, and remember that tool visibility `app` hides a tool from the model but is not secrecy.
10. Do not depend on cookies, `requestStorageAccess` or popups (rows 12b and 13). Treat link login and in-frame redirect login as experiments until E4 and E5 pass.
11. Match URLs exactly. `PUBLIC_MCP_URL`, the URL in `.mcp.json`, the token audience and the `ui.domain` hash must be the same string (rows 9 and 11). Set `frame-ancestors` from the computed host (row 8). Set the consent page CSP to `form-action 'self' https:` (row 10).

**Your site inside the frame**

12. Replace browser dialogs and navigation with in-app UI (row 13): your own confirm dialog instead of `confirm()`, in-page preview instead of print, `ui/open-link` for external pages. Test each against the table in row 13.
13. Design for the side pane (row 5a): half of a chat window, 320 px minimum. Declare `availableDisplayModes: ["inline","fullscreen"]`, read `containerDimensions`, and use the expand control instead of your own full screen call.
14. Write back to chat as text only (row 3b). Include ids the model can pass to a tool, such as the upload id, and expect the user to press send (row 3a).
15. Treat uploads as your own API plus a model tool (row 17). The model reads the file with `get_uploaded_file`; "Send to Claude" is only a text note with the id. Test the picker and drop zone in real Claude first.

**Caching and hosting**

16. Hash every static chunk and serve it `Cache-Control: public, max-age=31536000, immutable`. Keep HTML revalidated and frame-restricted. The first view in the log fetched 10 files from the origin (asset log 2026-12-13T04:32:14Z to 04:32:15Z), and a later view loaded the 7 entry chunks from cache (row 15a). Do not promise cache hits in your own org before you run the matrix in row 15b.
17. While you measure caching, send `Cloudflare-CDN-Cache-Control: no-store` so the origin sees every fetch (row 14a). Remove it when you want the edge cache. Turn off injected analytics or allow it in CSP, and give scripts an explicit User-Agent (row 14b).
18. Log tool calls with view id, stage and duration (the event log used for this report), and log the `ancestorOrigins` the shell sees. It is the cheapest proof that the host framed you.
19. Plan the first-use flow for organization gating (rows 16b, 16c and 20): custom connector origins may need a per-conversation allow, entry points need a refresh, and not every organization has side pane or app tools. Write the "if it does not show up" help text before the pilot.

## 7. Sources

All Claude docs pages are undated; "read" is the day the page was fetched.

| Source | URL | Read |
| --- | --- | --- |
| MCP Apps spec 2026-01-26 (identifier, MIME type, `_meta.ui`, CSP, display modes, methods) | https://github.com/modelcontextprotocol/ext-apps/blob/main/specification/2026-01-26/apps.mdx | 2026-12-12; display modes 2026-12-13 |
| MCP Apps overview and client support | https://modelcontextprotocol.io/extensions/apps/overview | 2026-12-12 |
| Claude: display modes, side pane | https://claude.com/docs/connectors/building/mcp-apps/display-modes.md | 2026-12-13 |
| Claude: embedded sites (`frameDomains`, iframe limits) | https://claude.com/docs/connectors/building/mcp-apps/embedded-sites.md | 2026-12-13 |
| Claude: design guidelines | https://claude.com/docs/connectors/building/mcp-apps/design-guidelines.md | 2026-12-13 |
| Claude: getting started (`ui.domain`) | https://claude.com/docs/connectors/building/mcp-apps/getting-started.md | 2026-12-12 |
| Claude: troubleshooting (`ui.domain` hash) | https://claude.com/docs/connectors/building/mcp-apps/troubleshooting.md | 2026-12-12 |
| Claude: entry points | https://claude.com/docs/connectors/building/mcp-apps/entry-points.md | 2026-12-13 |
| Claude: app tools (view tools, limits, approval) | https://claude.com/docs/connectors/building/mcp-apps/app-tools.md | 2026-12-14 |
| Claude: send messages (`ui/message`) | https://claude.com/docs/connectors/building/mcp-apps/send-messages.md | 2026-12-14 |
| Claude: connector authentication | https://claude.com/docs/connectors/building/authentication.md | 2026-12-12 |
| Claude: building connectors (tool call timeout) | https://claude.com/docs/connectors/building/index.md | 2026-12-14 |
| Claude: build plugins, platform support | https://claude.com/docs/plugins/build.md and https://claude.com/docs/plugins/platform-support.md | 2026-12-13 (build.md again 2026-12-14) |
| Support: interactive connectors, pin to sidebar | https://support.claude.com/en/articles/13454812-use-interactive-connectors-in-claude | 2026-12-13 |
| Support: Cowork and chat are one Claude | https://support.claude.com/en/articles/16761823-claude-cowork-and-chat-are-one-claude | 2026-12-14 |
| ext-apps releases (latest `v2.1.0`, 2026-11-10; no later release and no spec commit since) | https://github.com/modelcontextprotocol/ext-apps/releases | 2026-12-14 |
| First-hand live test | Event, asset and resource timing logs of this POC, commits `4f67d91`, `c8e5461`, `0782a03` | 2026-12-13 |

Next review of the docs rows: 2027-01-13.

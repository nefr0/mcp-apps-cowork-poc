# Experiments

Results of the live run on 2026-12-13 in Windows Claude Desktop 1.34493.1.0, Cowork, with the plugin uploaded as a custom connector. Every row also has a Desktop chat control column; none of those were run (`not run`, [limitations.md](limitations.md) row 23). Procedure and prompts: [test-guide.md](test-guide.md). What each result means for your own app: [limitations.md](limitations.md).

Result values: `pass`, `fail`, `partial`, `not run`, plus a short note. Evidence: log path with UTC timestamp, commit, or a note that no artifact is stored in this repo. `logs/` is git-ignored; the event log is `logs/mcp-events.jsonl`, the asset log `logs/asset-requests.jsonl`, browser resource timing `logs/resource-timing.jsonl`. The event log holds calls from two users; only the user with UUID view ids (the Cowork user) counts as host evidence. Calls with view id `v1` are not host evidence.

| ID | Question | Pass condition | Cowork result | Cowork evidence | Desktop chat result | Desktop chat evidence |
| --- | --- | --- | --- | --- | --- | --- |
| E1 | Does `open_sales_console` return `ready`, or only `unconfirmed`? Does the host render the view before the tool result? | `ready` within `OPEN_WAIT_MS`. If `unconfirmed`, `get_ui_status` later returns `ready` | pass (fallback path): `unconfirmed`, view renders after the result. The host does not render during the call, so `OPEN_WAIT_MS` default is now 1500. `get_ui_status` then returned `ready`. | Event log 2026-12-13 (UTC): `open_sales_console` returned `unconfirmed` at 04:44:13.060 after a 20030 ms wait; `report_ui_ready` `shell_ready` 04:44:15.180, `site_loaded` 04:44:15.338, `data_ready` 04:44:16.397; `get_ui_status` returned `ready` at 04:44:16.397 (185 ms). Screenshot of the view only after the result: not stored in this repo. [limitations.md](limitations.md) row 1 | not run | - |
| E2 | Does the website iframe render (`frameDomains`), or does the shell report `iframe_no_hello`? | Hello arrives within 8 s | pass: The site rendered in the nested iframe; `site_loaded` arrived 158 ms after `shell_ready`, far inside the 8 s limit. No `iframe_no_hello`. | Event log, view `142763`: `shell_ready` 04:44:15.180 (`ancestorOrigins` = sandbox host and `https://claude.ai`), `site_loaded` 04:44:15.338. Asset log 04:32:14Z: assets requested with the sandbox host as referer. Row 7 | not run | - |
| E3 | Does token handoff login reach `authed` and `data_ready`? | `/api/me` and first `/api/orders` succeed with the handoff token | pass: Handoff token reached the site and the site loaded its data. | Event log, view `142763`: `mint_ui_token` 04:44:15.292, `data_ready` 04:44:16.397. Resource timing 04:44:29Z: `/api/me` and `/api/orders?page=1&page_size=10` fetched in the frame (HTTP status not in the timing entry). Row 12a | not run | - |
| E4 | Does link login work (`openLink` to the default browser, then poll)? | Iframe receives a token after browser sign-in | not run | No log. Row 12c | not run | - |
| E5 | Does in-frame redirect login work (`ALLOW_INFRAME_LOGIN`, partitioned cookies)? | Sign-in completes inside the frame and the session survives a reload | not run | No log. Row 12c | not run | - |
| E6 | Are website chunks cached when reopening: same chat, new chat, after server restart? | Per chunk, network vs cache (asset log plus `transferSize` 0). Hashed chunks should hit cache on reopen | partial: One uncontrolled observation, not the matrix: the 04:32 and 04:33 views fetched the chunks from the origin, a later view at 04:44 loaded all of them from cache. Same chat, new chat and server restart are not separated. | See [E6 detail](#e6-detail). Rows 15a and 15b | not run | - |
| E7 | Does the model see UI state and can it act on the UI? Four checks: `updateModelContext` visible to the model, prompt button, tool button, `set_ui_filters` | Model quotes the snapshot. Prompt appears in chat. Tool button result appears in state. Filters change in the UI | partial: Only the long-poll transport is shown live: 130 `poll_ui_commands` calls of about 20 s each in one live view. `updateModelContext`, both buttons and a command delivered by `set_ui_filters` were not seen in Cowork. | Event log, view `142763`: 04:44:36.417 to 05:30:16.451, durations 20002 to 20128 ms, all `ok`. Four `set_ui_filters` round trips exist (04:39:48 to 04:41:08) but belong to the other user with view id `v1`. Rows 18a, 18b, 18d | not run | - |
| E8 | Does the host list and call the view tools the app registers (`tools/list`, `tools/call` over the app bridge)? | Model sees `view_navigate`, `view_set_filters`, `view_get_state`, `view_click_action` and a call changes the visible UI | partial: Claude discovered the view tools ("App view tool list"). Whether the model lists and calls them was not recorded. | Maintainer observation 2026-12-13; not stored in this repo. Rows 6a and 6b | not run | - |
| E9 | Upload: does the picker open, does drag-drop work, which `host.message` / `updateModelContext` modalities are reported, does the model read the file via tool / attach? | Chip appears after pick and after drop. `host` capabilities are in `logs/mcp-events.jsonl`. The model reads the file through `get_uploaded_file`, and the attach message reaches the composer | not run: Passes in the e2e test host only. The live event log of this run has no `host` capabilities entry and no upload call. | `e2e/specs/upload.spec.ts` (test host). Row 17 | not run | - |
| CIMD | Does Claude register through CIMD, or fall back to DCR? | Auth log shows a CIMD metadata fetch, or a `/register` call | partial: Sign-in with Claude's client ID metadata document (CIMD) worked after the consent page `form-action` fix. The auth log does not record the metadata fetch, so the pass condition is not met literally. | Commit `4f67d91`. Live calls under the signed-in user from 04:41:08.673 in the event log. Row 10 | not run | - |

## E6 detail

One uncontrolled sequence of views, all in Cowork on 2026-12-13 (UTC). Sources: asset log (origin saw the request) and resource timing (`transferSize` 0 with `encodedBodySize` above 0 = served from cache).

| View | Time | Chunks from network | Chunks from cache | Notes |
| --- | --- | --- | --- | --- |
| `c841c9` first open | 04:32:14Z to 04:32:15Z | 10 files requested at the origin (embed, bootstrap js and css, rolldown-runtime, react, api, view, format, Dashboard, OrdersTable) | unknown | Resource timing for this view shows `transferSize` 0 and `encodedBodySize` 0 for everything, including API calls, so the sizes were not readable. All asset-log requests are `200` and none carries `If-None-Match`. |
| `d1e4d3` second view | 04:33:44Z to 04:33:45Z | 10 files requested at the origin (same set, `main` instead of `embed`) | 0 | Resource timing shows `transferSize` above 0 for all chunks (for example `react` 86594 bytes, `api` 40179). |
| `142763` later view | 04:44:15Z, lazy chunks 04:44:29Z | 0. The asset log has no request after 04:35:03Z. | 10 (7 entry chunks at 04:44:15Z, Dashboard, format and OrdersTable at 04:44:29Z) | `transferSize` 0 with `encodedBodySize` above 0 for each. API calls in the same view still transferred (`transferSize` 300). |

| Scenario | Chunks from network | Chunks from cache | Notes |
| --- | --- | --- | --- |
| First open | 10 (view `c841c9`) | unknown | See the first table row. |
| Reopen in same chat | not separated | not separated | The logs do not record which chat a view belonged to. |
| Open in a new chat | not separated | not separated | As above. |
| Open after server restart | not run | not run | The auth log has 9 start lines without timestamps, so no restart can be tied to the view timeline above. |

Not tested: why view `d1e4d3` fetched again after `c841c9`, and whether Claude caches the `ui://` shell. Rows 15a and 15b in [limitations.md](limitations.md).

## E7 detail

| Check | Cowork | Desktop chat |
| --- | --- | --- |
| `updateModelContext` snapshot visible to model | not run | not run |
| "Ask Claude about this view" posts a prompt | not run | not run |
| "Save snapshot" and "Server recalculation" call tools | not run | not run |
| `set_ui_filters` changes the UI and returns `applied` | partial: the long-poll loop ran live (130 polls of about 20 s, 04:44:36Z to 05:30:16Z). A command reaching the view was not seen in Cowork. The four `applied` round trips in the log belong to the other user (view id `v1`). | not run |

## E8 detail

| Check | Cowork | Desktop chat |
| --- | --- | --- |
| Model lists the four `view_*` tools | not run (discovery by Claude seen, model listing not recorded) | not run |
| `view_navigate` orders switches the tab | not run | not run |
| `view_set_filters` with `apply` changes the filter controls | not run | not run |
| `view_get_state` returns `route` and filters of the live screen | not run | not run |
| `view_click_action` `save_snapshot` saves a snapshot | not run | not run |

## E9 detail

Nothing in this table was run in real Claude. The e2e test host covers it (`e2e/specs/upload.spec.ts`).

| Check | Cowork | Desktop chat |
| --- | --- | --- |
| "Choose file" opens the picker in the nested frame | not run | not run |
| Drag-drop onto the box uploads | not run | not run |
| `report_ui_ready` `host` capabilities (`message`, `updateModelContext`) | not run (the live event log has no `host` entry) | not run |
| `file_uploaded` appears in the model context | not run | not run |
| Model reads the csv through `get_uploaded_file` `summary` | not run | not run |
| Model sees the png through `get_uploaded_file` `image` | not run | not run |
| "Send to Claude" fills the composer (text note) | not run. Docs: composer accepts text blocks only | not run |
| Image block accepted in the composer (if host reports `image`) | not run. Docs: not accepted ([limitations.md](limitations.md) row 3b) | not run |
| Chips are still there after Orders and back to Dashboard | not run | not run |

## Open questions after the live run

| Question going in | State now |
| --- | --- |
| Does Cowork render MCP Apps at all? | Yes. The view rendered in the side pane (row 5a). |
| May a plugin-bundled connector use `frameDomains`? | It worked in the tested organization (row 7). Docs do not say if this is guaranteed (row 12d). |
| Does the host render the view before or after the tool result? | After (row 1). |
| Does the host accept view `tools/call` while the originating call is in flight? | Not tested (row 6b). |
| What is the remote tool call timeout? | Docs: 240 s per call on claude.ai and Desktop; Cowork not stated; longest call seen live 20.1 s (rows 21a, 21b). |
| Do `<input type=file>` and drag-drop work in the nested sandbox, and does the composer take image or resource blocks? | Not tested live (row 17). Docs: the composer takes text blocks only (row 3b). |
| Third-party cookie behavior inside the frame | Not tested. Docs: cookies need `Partitioned`; the handoff token avoids them (rows 12b, 12a). |

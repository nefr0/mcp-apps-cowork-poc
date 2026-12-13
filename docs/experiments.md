# Experiments

Fill in the Result and Evidence cells during the laptop run. Cells stay empty until then. Run every row in Claude Cowork and in Claude Desktop chat (control). Procedure and prompts: [test-guide.md](test-guide.md).

Result values: `pass`, `fail`, `partial`, `not run`, plus a short note. Evidence: screenshot file, log path or tool output reference.

| ID | Question | Pass condition | Cowork result | Cowork evidence | Desktop chat result | Desktop chat evidence |
| --- | --- | --- | --- | --- | --- | --- |
| E1 | Does `open_sales_console` return `ready`, or only `unconfirmed`? Does the host render the view before the tool result? | `ready` within `OPEN_WAIT_MS`. If `unconfirmed`, `get_ui_status` later returns `ready` | `unconfirmed`, view renders after the result. Host does not render during the call, so `OPEN_WAIT_MS` default is now 1500 | MCP event log 2026-12-13 (UTC): `open_sales_console` returned `unconfirmed` at 04:44:13 after a 20030 ms wait; first `report_ui_ready` (`shell_ready`) at 04:44:15.180, `site_loaded` 04:44:15.338, `data_ready` 04:44:16.397; `get_ui_status` returned `ready` at 04:44:16. User screenshot shows the view only after the result | | |
| E2 | Does the website iframe render (`frameDomains`), or does the shell report `iframe_no_hello`? | Hello arrives within 8 s | | | | |
| E3 | Does token handoff login reach `authed` and `data_ready`? | `/api/me` and first `/api/orders` succeed with the handoff token | | | | |
| E4 | Does link login work (`openLink` to the default browser, then poll)? | Iframe receives a token after browser sign-in | | | | |
| E5 | Does in-frame redirect login work (`ALLOW_INFRAME_LOGIN`, partitioned cookies)? | Sign-in completes inside the frame and the session survives a reload | | | | |
| E6 | Are website chunks cached when reopening: same chat, new chat, after server restart? | Per chunk, network vs cache (asset log plus `transferSize` 0). Hashed chunks should hit cache on reopen | | | | |
| E7 | Does the model see UI state and can it act on the UI? Four checks: `updateModelContext` visible to the model, prompt button, tool button, `set_ui_filters` | Model quotes the snapshot. Prompt appears in chat. Tool button result appears in state. Filters change in the UI | | | | |
| E8 | Does the host list and call the view tools the app registers (`tools/list`, `tools/call` over the app bridge)? | Model sees `view_navigate`, `view_set_filters`, `view_get_state`, `view_click_action` and a call changes the visible UI | | | | |
| E9 | Upload: does the picker open, does drag-drop work, which `host.message` / `updateModelContext` modalities are reported, does the model read the file via tool / attach? | Chip appears after pick and after drop. `host` capabilities are in `logs/mcp-events.jsonl`. The model reads the file through `get_uploaded_file`, and the attach message reaches the composer | | | | |
| CIMD | Does Claude register through CIMD, or fall back to DCR? | Auth log shows a CIMD metadata fetch, or a `/register` call | | | | |

## E6 detail

| Scenario | Chunks from network | Chunks from cache | Notes |
| --- | --- | --- | --- |
| First open | | | |
| Reopen in same chat | | | |
| Open in a new chat | | | |
| Open after server restart | | | |

## E7 detail

| Check | Cowork | Desktop chat |
| --- | --- | --- |
| `updateModelContext` snapshot visible to model | | |
| "Ask Claude about this view" posts a prompt | | |
| "Save snapshot" and "Server recalculation" call tools | | |
| `set_ui_filters` changes the UI and returns `applied` | | |

## E8 detail

| Check | Cowork | Desktop chat |
| --- | --- | --- |
| Model lists the four `view_*` tools | | |
| `view_navigate` orders switches the tab | | |
| `view_set_filters` with `apply` changes the filter controls | | |
| `view_get_state` returns `route` and filters of the live screen | | |
| `view_click_action` `save_snapshot` saves a snapshot | | |

## E9 detail

| Check | Cowork | Desktop chat |
| --- | --- | --- |
| "Choose file" opens the picker in the nested frame | | |
| Drag-drop onto the box uploads | | |
| `report_ui_ready` `host` capabilities (`message`, `updateModelContext`) | | |
| `file_uploaded` appears in the model context | | |
| Model reads the csv through `get_uploaded_file` `summary` | | |
| Model sees the png through `get_uploaded_file` `image` | | |
| "Send to Claude" fills the composer (text note) | | |
| Image block accepted in the composer (if host reports `image`) | | |
| Chips are still there after Orders and back to Dashboard | | |

## Known unknowns going in

- Whether Cowork renders MCP Apps at all. No source names it.
- Whether a plugin-bundled connector may use `frameDomains` (custom-connector gating).
- Whether the host renders the view before or after the tool result.
- Whether the host accepts view `tools/call` while the originating call is in flight.
- The remote tool call timeout. Docs state 45 s only for view-registered app tools.
- Whether `<input type=file>` and drag-drop work inside the nested sandbox, and whether the composer takes image or resource blocks.
- Third-party cookie behavior inside the frame, per browser.

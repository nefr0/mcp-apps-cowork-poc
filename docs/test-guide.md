# Test guide

## 1. Local automated tests

Run from the repo root.

| Command | What it covers |
| --- | --- |
| `npm install` | Installs all workspaces |
| `npm run build --workspaces --if-present` | Builds every package. Check at least 6 hashed `.js` files in `app/web/dist/assets` and one `integration/mcp-shell/dist/index.html` |
| `npm test --workspaces --if-present` | Unit and component tests (vitest) in each package |
| `npm run typecheck --workspaces --if-present` | `tsc --noEmit` per package, sources and tests |
| `npm run e2e` | Playwright specs against the test host in `e2e/` (host built on `ext-apps/app-bridge` plus an MCP client). Covers open (ready, failed, unconfirmed), state sync, `set_ui_filters`, handoff login, view tools (`listViewTools`/`callViewTool` through the app bridge, spec `view-tools.spec.ts`), upload and attach (`upload.spec.ts`; the test host reports `message: {text, image}`) |
| `npm run tools:list -w @poc/e2e` | Starts the stack, gets a token by scripted PKCE, lists tools with `@modelcontextprotocol/client`. Exits 0 only with 8 model-visible and 5 app-only tools |
| `bash deploy/run-local.sh` then `bash deploy/smoke.sh local` | Starts the three services (needs `.env.local`, logs and pids in `logs/`) and checks health on 8811, 8812, 8813, the `/mcp` 401 challenge, PRM and issuer. `bash deploy/stop-local.sh` stops them |
| `bash deploy/smoke.sh public` | Same checks against the `PUBLIC_*` URLs through your tunnel or reverse proxy |

Key expectations:

- `npm test -w @poc/shared`: a 5000-row summary is under 1500 bytes.
- MCP server tests: open resolves on `report_ui_ready`, returns `unconfirmed` at timeout, propagates `failed`. `set_ui_filters` acks and times out. App-only tools have visibility `["app"]`. A request without a token gets 401 with `resource_metadata`.
- API tests: 401 with no token, 200 for each issuer, 401 for a wrong audience. `/assets/*.js` is `immutable`. Each asset request writes a log line.

## 2. MCP Inspector

Pinned: `@modelcontextprotocol/inspector` 2.18.0.

1. `deploy/run-local.sh`.
2. Start the Inspector and connect to `http://127.0.0.1:8812/mcp` (streamable HTTP). Complete OAuth against the auth service.
3. Open the tool list. Expect 8 model-visible tools: `open_sales_console`, `get_ui_status`, `get_ui_state`, `query_sales_data`, `set_ui_filters`, `save_snapshot`, `get_asset_fetch_log`, `get_uploaded_file`. The 5 app-only tools (`report_ui_ready`, `mint_ui_token`, `sync_ui_state`, `poll_ui_commands`, `ack_ui_command`) must not appear in the model list.
4. Read `ui://sales-console/shell.html` and check `_meta.ui` (csp, domain, `prefersBorder`).

`npm run tools:list -w @poc/e2e` is the scripted version of step 3.

The Inspector is only a partial MCP Apps host. It cannot answer host-behavior questions.

## 3. Run in real Claude

Claude Cowork and Claude Desktop reach your server over public HTTPS, so the three services need public hostnames (tunnel or reverse proxy, see [getting-started.md](getting-started.md)). The machine running Claude and the machine running the services can differ.

Setup on the server machine:

1. `npm install`
2. `PUBLIC_WEB_URL=... PUBLIC_MCP_URL=... PUBLIC_AUTH_URL=... bash deploy/gen-secrets.sh` (the three URLs are your public hostnames)
3. `bash deploy/run-local.sh`
4. Expose the three ports: `bash deploy/tunnel.sh` or your own reverse proxy.
5. `bash deploy/smoke.sh public`, then from the Claude machine: all three public hosts answer health 200, `/mcp` returns 401 with `resource_metadata`, auth discovery shows the public issuer.
6. `PUBLIC_MCP_URL=https://<your-domain>/mcp bash cowork-plugin/build.sh`. Check the zip has one `.claude-plugin/plugin.json`, no secrets, and the `.mcp.json` URL equals `PUBLIC_MCP_URL`. Details: [plugin.md](plugin.md).

Who drives Claude:

| Mode | How |
| --- | --- |
| Manual | You upload the zip (Customize > Plugins > Add > Upload plugin), connect the connector, sign in as `alice`, paste the test prompts, note what happens and take screenshots |
| Agent-assisted | An agent copies the zip over, drives the app where automation allows, and reads logs on the server machine (`LOG_DIR`). Any step that needs a visual check or a sign-in click stays with a human |

Run every prompt in Cowork first, then repeat in Desktop chat as the control. Record results in [experiments.md](experiments.md). Tested status per claim: [limitations.md](limitations.md).

### Restart note

State is in memory and the tunnel may change. After any restart: rerun `deploy/run-local.sh` and the tunnel or proxy, then reconnect the connector in Claude. If a public URL changed, rebuild and re-upload the plugin, because the audience, `ui.domain` and `.mcp.json` all derive from `PUBLIC_MCP_URL`.

## 4. Test prompts

Use after the connector is connected. Each maps to experiments in [experiments.md](experiments.md).

| # | Prompt | Checks | Experiment |
| --- | --- | --- | --- |
| 1 | "Open the sales console." | View renders. Tool result says `ready`, or `unconfirmed` followed by a `get_ui_status` call | E1, E2 |
| 2 | "Open the sales console, then tell me which stage it reached and what user I am signed in as." | Handoff login reached `authed` and `data_ready` | E3 |
| 3 | "What am I looking at in the console right now?" | Model answers from `updateModelContext` or `get_ui_state` without the 5000 rows in context | E7 |
| 4 | "Show only EMEA software orders that are paid, then tell me the total revenue." | `set_ui_filters` applies, then `query_sales_data` with `use_ui_filters` returns a server-side total | E7 |
| 4b | "Go to the orders tab and filter to EMEA." | If the host lists the `view_*` tools, the model uses `view_navigate` and `view_set_filters` and the live UI changes. Otherwise it falls back to `set_ui_filters` | E8 |
| 4c | Upload a csv with "Choose file" (then drag a png onto the box). Ask: "What is in the file I uploaded?" Then press "Send to Claude" on the png chip. | Chip appears. Model reads the file with `get_uploaded_file`. The composer gets a text note, and an image if the host takes it. `host` capabilities are in `logs/mcp-events.jsonl` | E9 |
| 5 | "Show the asset fetch log and say which chunks came from cache." | `get_asset_fetch_log`: network vs cache per chunk | E6 |
| 6 | Click "Ask Claude about this view", then "Save snapshot", then "Server recalculation" in the UI. | Prompt button posts into chat. Tool buttons call the server | E7 |
| 7 | "Close this and open the sales console again." Repeat in a new chat and after a server restart. | Reopen behavior and chunk caching | E6 |

For E4 and E5 (login variants), the agent or user sets the experiment flags in env, restarts, and reruns prompt 2. E5 needs `ALLOW_INFRAME_LOGIN`.

## 5. What to capture

- Screenshot of the rendered view (or the error text).
- The tool result JSON of `open_sales_console`.
- Asset log lines (`LOG_DIR`) for the run, and the output of `get_asset_fetch_log`.
- Which Claude app, which chat type, date and time.

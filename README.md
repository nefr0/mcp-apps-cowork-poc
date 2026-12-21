# mcp-apps-cowork-poc

Proof of concept: put a full-page enterprise web app inside Claude Cowork as an MCP App, with sign-in, and keep the app, the MCP integration, and the Cowork upload artifact in separate places.

The repo ships a sales console as the stand-in "existing app". Around it sits an MCP server that opens the app in a Claude view, lets the model drive it through tools, and keeps the big UI out of the model context. A small plugin zip is the only thing you upload to Cowork.

Tested host: Windows Claude Desktop 1.34493.1.0, Cowork, custom connector via uploaded plugin, 2026-12-13. Other hosts and versions are untested. Every finding carries a status in [docs/limitations.md](docs/limitations.md).

## What the POC tests

| # | Question | How the POC answers it |
| --- | --- | --- |
| 1 | Sync UI open: can a tool call block until the UI is really on screen? | `open_sales_console` waits for the view to report ready, or returns `unconfirmed` after `OPEN_WAIT_MS`. |
| 2 | Context pollution: can a big UI stay out of the model context? | The model sees 1.5 KB summaries only. It asks for details through tools (`get_ui_state`, `query_sales_data`). |
| 3 | Bundle caching: does the host or browser cache the website chunks between opens? | 6+ hashed chunks, immutable cache headers, asset log on the server, resource timing from the page. |
| 4 | Sign-in inside MCP Apps in Cowork: can a user sign in to the embedded site? | Token handoff (primary), link login in the default browser (fallback), in-frame redirect (experiment only). |

Also tested: `frameDomains` iframe vs inline mode, CIMD vs DCR client registration, model-driven UI commands (`set_ui_filters`), view-registered tools (`view_navigate`, `view_set_filters`, `view_get_state`, `view_click_action`), and file upload with `get_uploaded_file` or "Send to Claude". Results go in [docs/experiments.md](docs/experiments.md).

## What works and what does not

Status legend: **Verified live** = observed on the tested host above. **Per docs** = taken from Claude or MCP Apps documentation, not observed here. **Unverified** = not observed live. Full table, evidence and workarounds: [docs/limitations.md](docs/limitations.md).

| Capability | Status | Note |
| --- | --- | --- |
| Open the console and confirm it is on screen | Verified live, with a limit | The view renders only after the tool result, so a blocking open cannot confirm. Use a fast open plus `get_ui_status(wait_ms)`. |
| Model reads view data | Verified live | The model gets tool `content` text only, not `structuredContent`. Keep compact JSON in the text and cap its size. |
| View sends a message to the chat (`ui/message`) | Verified live | Text only. It is prefilled in the composer with a caution banner and is not auto-sent. |
| Full website in a nested iframe (`frameDomains`) | Verified live | Works for the custom connector. Org gating and the directory Community block are Per docs. |
| Connector sign-in with CIMD (OAuth) | Verified live | Needs the consent-page CSP `form-action 'self' https:`. |
| Sign-in to the embedded site | Handoff token: Verified live. Link login and in-frame redirect: Unverified | No session is passed into the frame, no popups, cookies need `Partitioned`. |
| Display mode | Side pane: Verified live. Rest: Per docs | Claude "fullscreen" is a side panel. `pip` is not offered. |
| View-registered tools | Discovery: Verified live. Model calling them: Unverified | Per docs: max 64 tools, 45 s response limit, approval prompt. |
| File upload from the site | Passes in the e2e test host. Live Cowork: Unverified | The model reads files with `get_uploaded_file`. |
| One-click open | Plugin command in Cowork: Unverified. Global tile and sidebar pin: Per docs | The global entry tile is web only per docs. Pin is rolling out for web and Desktop. |

Known limits you should plan for: no server-to-view push (use long-poll or view tools), iframe restrictions (no `window.open`, no downloads), and state is in memory in a single process with a demo identity provider. These are POC limits, not platform limits.

## Repo layout

Five groups, five top-level places. Only the plugin zip goes to Cowork.

| Group | Path | What it is | Ships to Cowork? |
| --- | --- | --- | --- |
| (a) Enterprise web app (stand-in) | `app/web`, `app/api`, `app/auth` | React site, REST API with JWT middleware, demo OIDC issuer. Replace with your own app. | No, runs on your servers |
| (b) MCP integration layer | `integration/mcp-server`, `integration/mcp-shell`, `packages/shared` | MCP server at `/mcp` (tools, state, token minter), the single-file `ui://` shell, and the shared contract (types, zod schemas, bridge protocol, env loader). | No, runs on your servers |
| (c) Cowork upload artifact | `cowork-plugin/` | Plugin source (`.claude-plugin/plugin.json`, `.mcp.json` template, skill, command), `build.sh`, and the built zip at `cowork-plugin/dist/sales-console-poc.zip`. | **Yes, the only thing uploaded** |
| (d) Deploy | `deploy/` | Local run scripts, secrets generator, tunnel, smoke checks. | No |
| (e) End-to-end tests | `e2e/` | Test host (app-bridge) and Playwright specs. Unit tests live beside each package. | No |

The groups depend one way: the plugin points at the MCP server URL, the MCP server calls the app API, and the app does not know about Claude except through a few documented touchpoints. `app/web` and `app/api` do contain those touchpoints (iframe and inline transports, command bridge, upload and link endpoints). They are listed in [docs/architecture.md](docs/architecture.md#what-your-existing-app-must-add).

## Architecture

```mermaid
flowchart LR
  Host["Claude host<br/>(Cowork or Desktop chat)"]
  PLUGIN["(c) cowork-plugin zip<br/>.mcp.json = connector URL"]
  subgraph B["(b) integration"]
    MCP["mcp-server :8812<br/>/mcp"]
    SHELL["mcp-shell<br/>ui://sales-console/shell.html"]
  end
  subgraph A["(a) app, stand-in for your app"]
    W["web iframe<br/>(app/web)"]
    API["api + web dist :8811"]
    AUTH["auth :8813<br/>OIDC issuer"]
  end
  PLUGIN -->|installs connector| Host
  Host -->|MCP over HTTP, Bearer aud=MCP URL| MCP
  Host --- SHELL
  SHELL <-->|postMessage bridge| W
  SHELL -->|callServerTool| MCP
  SHELL -->|updateModelContext, sendMessage, openLink| Host
  W -->|fetch, Bearer aud=API| API
  MCP -->|fetch, self-minted token| API
  MCP -->|JWKS| AUTH
  API -->|JWKS| AUTH
  API -->|JWKS /.well-known/jwks.json| MCP
```

Details: [docs/architecture.md](docs/architecture.md), [docs/sequences.md](docs/sequences.md), [docs/auth.md](docs/auth.md).

## Quickstart (local, about 5 minutes)

Needs Node 24.

```sh
npm install
npm run dev     # builds web and shell, starts auth, api, mcp-server on 127.0.0.1:8811-8813
npm test        # unit tests in every workspace
npm run e2e     # Playwright against a test host, own stack on ports 18811-18813
```

`npm run dev` uses localhost URLs and ephemeral dev keys. It is enough to browse the site and test the MCP server with an MCP client such as the Inspector. A real Claude host needs public HTTPS URLs.

## Deploy and plugin

1. Run the stack on public HTTPS hostnames: [docs/getting-started.md](docs/getting-started.md) (env vars, secrets, Cloudflare tunnel or any reverse proxy) and [deploy/README.md](deploy/README.md) (script order).
2. Build the upload zip and add it in Claude (Customize > Plugins > Add > Upload plugin): [docs/plugin.md](docs/plugin.md).

```sh
PUBLIC_MCP_URL=https://<your-domain>/mcp bash cowork-plugin/build.sh
# output: cowork-plugin/dist/sales-console-poc.zip
```

3. Connect the connector, sign in as `alice` or `bob`, then follow [docs/test-guide.md](docs/test-guide.md).

## Docs

- [docs/getting-started.md](docs/getting-started.md): prerequisites, env vars, run, expose, smoke, troubleshooting
- [docs/plugin.md](docs/plugin.md): what is in the zip, build, upload, connect, update
- [docs/limitations.md](docs/limitations.md): what works and what does not, with status and evidence
- [docs/architecture.md](docs/architecture.md): components, tools, bridge, state, caching, decisions, risks
- [docs/sequences.md](docs/sequences.md): sequence diagrams for every flow
- [docs/auth.md](docs/auth.md): issuers, audiences, tokens, validation rules
- [docs/test-guide.md](docs/test-guide.md): local tests, Inspector, test prompts
- [docs/experiments.md](docs/experiments.md): experiment matrix with results

Each workspace also has its own README.

## Security and license

Report vulnerabilities privately: see [SECURITY.md](SECURITY.md). This is a POC with a demo identity provider; do not expose it with real data.

Licensed under the MIT License: see [LICENSE](LICENSE).

## License

[![License: MITNC-1.0](https://img.shields.io/badge/License-MITNC--1.0-red.svg)](LICENSE)

Licensed under [MITNC-1.0](LICENSE) (MIT + NO CLAUDE License).

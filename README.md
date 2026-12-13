# mcp-apps-cowork-poc

Proof of concept: an MCP Apps iframe UI plus OAuth/JWT, packaged as a Claude Cowork plugin.

Status: design contract. Docs describe the intended behavior. Code lands in the other packages. Where a doc and the code disagree, fix the doc.

## What the POC tests

| # | Question | How the POC answers it |
| --- | --- | --- |
| 1 | Sync UI open: can a tool call block until the UI is really on screen? | `open_sales_console` waits for the view to report ready, or returns `unconfirmed` after `OPEN_WAIT_MS`. |
| 2 | Context pollution: can a big UI stay out of the model context? | The model sees 1.5 KB summaries only. It asks for details through tools (`get_ui_state`, `query_sales_data`). |
| 3 | Bundle caching: does the host or browser cache the website chunks between opens? | 6+ hashed chunks, immutable cache headers, asset log on the server, resource timing from the page. |
| 4 | Sign-in inside MCP Apps in Cowork: can a user sign in to the embedded site? | Token handoff (primary), link login in the default browser (fallback), in-frame redirect (experiment only). |

Also tested: `frameDomains` iframe vs inline mode, CIMD vs DCR client registration, model-driven UI commands (`set_ui_filters`). The view also registers its own tools (`view_navigate`, `view_set_filters`, `view_get_state`, `view_click_action`) that the host lists and calls over the app bridge; see [docs/architecture.md](docs/architecture.md#view-tools). The website also takes file uploads (csv, txt, json, pdf, png, jpeg) that the model reads with `get_uploaded_file`, or the user sends to the composer with "Send to Claude" (experiment E9). Results go in [docs/experiments.md](docs/experiments.md).

## Architecture

```mermaid
flowchart LR
  Host["Claude host<br/>(Cowork or Desktop chat)"]
  subgraph Shell["ui://sales-console/shell.html (sandboxed)"]
    S["mcp-shell"]
    W["web iframe<br/>(packages/web)"]
    S <-->|postMessage bridge| W
  end
  MCP["mcp-server :8812<br/>/mcp"]
  AUTH["auth :8813<br/>OIDC issuer"]
  API["api + web dist :8811"]
  Host -->|MCP over HTTP, Bearer aud=MCP URL| MCP
  Host --- Shell
  S -->|callServerTool| MCP
  S -->|updateModelContext, sendMessage, openLink| Host
  W -->|fetch, Bearer aud=API| API
  MCP -->|fetch, self-minted token| API
  MCP -->|JWKS| AUTH
  API -->|JWKS| AUTH
  API -->|JWKS /.well-known/jwks.json| MCP
```

Hosting: local Node processes on the coder box, exposed through a tunnel. No Docker, no VPS Caddy. Public URLs come from env only.

## Packages

| Path | Role | Port |
| --- | --- | --- |
| `packages/shared` | Types, zod schemas, bridge protocol, `summarize()`, env loader | - |
| `packages/auth` | OIDC issuer (`oidc-provider`), login and consent views | 8813 |
| `packages/api` | Express REST API, serves built website, asset log, JWT middleware | 8811 |
| `packages/web` | React app: standalone, iframe and inline entries | served by api (8811) |
| `packages/mcp-shell` | Single-file `ui://` shell: App, iframe relay, bridge | built into mcp-server |
| `packages/mcp-server` | MCP server at `/mcp`, tools, state store, token minter | 8812 |
| `plugin/` | Cowork plugin: manifest, `.mcp.json`, skill | - |
| `deploy/` | Local run scripts, tunnel, secrets, plugin zip | - |
| `e2e/` | Test host (app-bridge) and Playwright specs | - |
| `docs/` | This documentation | - |

## Quickstart

Needs Node 24.

```sh
npm install
deploy/gen-secrets.sh     # writes .env.local (mode 0600, git-ignored), prints nothing secret
deploy/run-local.sh       # builds, starts 3 Node processes on 127.0.0.1:8811-8813
deploy/tunnel.sh          # public HTTPS hostnames for the 3 services, see deploy/tunnel.sh
deploy/build-plugin.sh    # zip with .mcp.json URL = PUBLIC_MCP_URL
```

Set `PUBLIC_WEB_URL`, `PUBLIC_MCP_URL` and `PUBLIC_AUTH_URL` to the tunnel hostnames before building the plugin. The tunnel tool is still open: see `deploy/tunnel.sh`.

Then upload the zip in Claude: Customize > Plugins > Add > Upload plugin. Open the plugin page, connect the connector (sign in as `alice` or `bob`), then follow [docs/test-guide.md](docs/test-guide.md).

Stop everything with `deploy/stop-local.sh`. Check health with `deploy/smoke.sh`.

## Docs

- [docs/architecture.md](docs/architecture.md): components, tools, bridge, state, caching, env, decisions, risks
- [docs/sequences.md](docs/sequences.md): sequence diagrams for every flow
- [docs/auth.md](docs/auth.md): issuers, audiences, tokens, validation rules
- [docs/test-guide.md](docs/test-guide.md): local tests, Inspector, laptop steps, test prompts
- [docs/experiments.md](docs/experiments.md): experiment matrix E1-E7 with result columns

Each package also has its own README.

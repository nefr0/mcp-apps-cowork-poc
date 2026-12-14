# Getting started

Self-host the sales console on your own domain, then connect it to Claude with the [plugin](plugin.md). Three services run on your machine; Claude reaches them over public HTTPS.

## Prerequisites

- Node.js 24 or newer and npm.
- `curl`, `jq` and `zip` for the helper scripts.
- A domain you control and three public HTTPS hostnames on it, one per service. Claude cannot reach `localhost`.
- A way to expose three local ports: a Cloudflare tunnel (script included) or any reverse proxy.

| Service | Local port | Public hostname (example) | What it is |
| --- | --- | --- | --- |
| web + API (`@poc/api`) | 8811 | `mcpapps-web.<your-domain>` | Website, `/api/*`, uploads |
| MCP server (`@poc/mcp-server`) | 8812 | `mcpapps-mcp.<your-domain>` | `/mcp`, OAuth resource metadata, view resource |
| auth (`@poc/auth`) | 8813 | `mcpapps-auth.<your-domain>` | OIDC issuer, demo users |

All services listen on `127.0.0.1` only. Layer overview: [architecture.md](architecture.md#layers).

## Environment variables

Values come from the process environment. `deploy/gen-secrets.sh` writes most of them to `.env.local` (mode 0600, gitignored) and the other `deploy/` scripts load it. Names only are in [`.env.example`](../.env.example). Outside production (`NODE_ENV` not `production`) missing keys are generated at each start and URLs default to localhost. In production a missing required variable stops startup, and the error lists the names.

| Variable | Used by | Required in production | Default |
| --- | --- | --- | --- |
| `NODE_ENV` | all | set to `production` | `development` |
| `PUBLIC_WEB_URL` | all | yes | `http://localhost:8811` |
| `PUBLIC_MCP_URL` | all | yes | `http://localhost:8812/mcp` |
| `PUBLIC_AUTH_URL` | all | yes | `http://localhost:8813` |
| `OIDC_JWKS_PRIVATE` | auth | yes | ephemeral RS256 key |
| `OIDC_COOKIE_KEYS` | auth | yes | ephemeral random key |
| `DEMO_USER_PASSWORD` | auth | yes | `demo` |
| `MCP_MINT_JWK_PRIVATE` | mcp | yes | ephemeral ES256 key |
| `PORT` | all | no | web 8811, mcp 8812, auth 8813 |
| `HOST` | all | no | `127.0.0.1` |
| `API_INTERNAL_URL` | mcp | no | `PUBLIC_WEB_URL` |
| `FRAME_ANCESTORS` | api, auth | no | `https://claude.ai https://<UI_DOMAIN>` |
| `UI_DOMAIN` | api, mcp, auth | no | first 32 hex of sha256(`PUBLIC_MCP_URL`) + `.claudemcpcontent.com` |
| `OPEN_WAIT_MS` | mcp | no | `1500` |
| `ALLOW_INFRAME_LOGIN` | auth | no | `false` (only the value `true` enables it) |
| `LOG_DIR` | all | no | `./logs` (the `deploy/` scripts use `<repo>/logs`) |

Rules for the three URLs:

- `PUBLIC_WEB_URL` and `PUBLIC_AUTH_URL`: origin only, no trailing slash.
- `PUBLIC_MCP_URL`: includes `/mcp`. It is the token audience, so the plugin's `.mcp.json` must carry the same string byte for byte ([plugin.md](plugin.md#build)).

Build-time variables, read by the web bundle during `npm run build`, not at runtime:

| Variable | Default | When to set |
| --- | --- | --- |
| `VITE_WEB_URL` | page origin | Only when the bundle is served from a different origin than the API |
| `VITE_AUTH_URL` | page origin | Same |

Cloudflare helper variables, only for `deploy/cloudflare-setup.sh` and `deploy/tunnel.sh`. Do not store the first two in `.env.local`:

| Variable | Meaning |
| --- | --- |
| `CF_ACCOUNT_EMAIL` | Cloudflare account email |
| `CLOUDFLARE_GLOBAL_KEY` | Cloudflare global API key |
| `ZONE_NAME` | Your zone, for example `<your-domain>`. Required, no default |
| `HOST_PREFIX` | Prefix for the three hostnames. Default `mcpapps` |
| `TUNNEL_NAME` | Tunnel name. Default `mcpapps-poc` |
| `MCPAPPS_CONFIG_DIR` | Where the tunnel token file is kept. Default `~/.config/mcpapps` |

## Run locally (no public hostnames)

Good for trying the web app and running the tests. Claude cannot connect to this.

```sh
npm install
npm run dev     # builds web and shell, starts auth, api, mcp-server
npm test
npm run e2e
```

Open `http://localhost:8811`. Sign in as `alice` or `bob` with password `demo`. Stop `npm run dev` with Ctrl-C.

## Run for Claude: Cloudflare tunnel path

The script uses the Cloudflare API, so the zone must be on your Cloudflare account. It creates a named tunnel and proxied DNS records for `$HOST_PREFIX-web`, `$HOST_PREFIX-mcp` and `$HOST_PREFIX-auth` under your zone.

1. Set up the tunnel once. The script is safe to repeat.

   ```sh
   export CF_ACCOUNT_EMAIL=<account-email> CLOUDFLARE_GLOBAL_KEY=<global-key>
   export ZONE_NAME=<your-domain> HOST_PREFIX=mcpapps
   bash deploy/cloudflare-setup.sh
   ```

   It finds or creates the tunnel, sets ingress for the three ports (final rule 404), upserts the CNAMEs and writes the tunnel token to `~/.config/mcpapps/tunnel-token` (file 0600). Other DNS records stay as they are. Keep the key out of shell history and out of the repo.

2. Generate secrets. The public URLs are read from your environment:

   ```sh
   export PUBLIC_WEB_URL=https://mcpapps-web.<your-domain>
   export PUBLIC_MCP_URL=https://mcpapps-mcp.<your-domain>/mcp
   export PUBLIC_AUTH_URL=https://mcpapps-auth.<your-domain>
   bash deploy/gen-secrets.sh
   ```

   This writes `.env.local` with signing keys, cookie keys and a random demo password. It refuses to overwrite an existing file without `--force` and prints no secret.

3. Build and start the three services:

   ```sh
   bash deploy/run-local.sh
   ```

   Pids and logs go to `logs/`. Stop with `bash deploy/stop-local.sh`.

4. Start the tunnel:

   ```sh
   bash deploy/tunnel.sh start    # also: stop, status
   ```

5. Check it, locally and then through the public hostnames:

   ```sh
   bash deploy/smoke.sh local
   bash deploy/smoke.sh public
   ```

   Every line must print `PASS`. The script checks `/healthz` on all three, a 401 with `resource_metadata` on an unauthenticated `POST /mcp`, and that the discovered `resource` and `issuer` match your env.

6. Build the plugin and install it: [plugin.md](plugin.md).

## Run for Claude: any reverse proxy

Skip steps 1 and 4 above. Do steps 2, 3 and 5, with your own proxy in front.

Route three public HTTPS hostnames to the local ports:

| Upstream | Notes |
| --- | --- |
| `127.0.0.1:8811` | Web + API |
| `127.0.0.1:8812` | MCP over streamable HTTP. Do not buffer responses, and let requests stay open for minutes |
| `127.0.0.1:8813` | Auth |

Required behavior:

- Terminate TLS and forward the original `Host`, `X-Forwarded-For` and `X-Forwarded-Proto`. The services set `trust proxy`, so wrong forwarded headers produce wrong issuer and redirect URLs.
- Pass the `Authorization` header and all response headers unchanged, including `Content-Security-Policy`. The consent page and the embedded view depend on them.
- No edge caching of assets or HTML. The app already sends `Cloudflare-CDN-Cache-Control: no-store` for Cloudflare; on another CDN turn caching off for these hosts. A cache hides repeat fetches from the asset log (`get_asset_fetch_log`).
- Use the public hostnames in `PUBLIC_*_URL`, not the upstream addresses.

## After a restart

Run `stop-local.sh`, then `run-local.sh`. The tunnel can keep running; it answers 502 until the services are back. Sessions and tokens live in memory, so reconnect the connector in Claude after every restart.

## Troubleshooting

| Symptom | Cause and fix |
| --- | --- |
| Sign-in works, then every tool call returns 401 | `PUBLIC_MCP_URL` and the URL in the plugin's `.mcp.json` differ by a character (slash, case, scheme). Make them identical and rebuild the plugin |
| Consent page does nothing after you approve | The consent page needs CSP `form-action 'self' https:` to redirect to Claude's callback. The server sets it. A proxy that rewrites or strips the CSP header breaks it |
| View area stays empty or shows a frame-blocked error | `FRAME_ANCESTORS` must list `https://claude.ai` and `https://<UI_DOMAIN>`. The default is right when `UI_DOMAIN` is unset. If you set `UI_DOMAIN`, use the same value in both places |
| Cloudflare error 1010 when scripting against your hosts | Cloudflare blocks the default user agent of some HTTP libraries. Send an explicit `User-Agent` |
| `smoke.sh public` fails, `local` passes | Tunnel down or wrong ingress (`tunnel.sh status`), or hostnames do not match `PUBLIC_*_URL` |
| `Missing required env in production` | The error names the variables. Add them to `.env.local` or run `gen-secrets.sh` |
| `/healthz` returns 502 through the tunnel | Services not running, or still starting. Check `logs/*.log` |
| The view opens as `unconfirmed` | Normal in Claude. See [plugin.md](plugin.md#open-the-console) |

More on what works in Cowork: [limitations.md](limitations.md). Script details: [deploy/README.md](../deploy/README.md).

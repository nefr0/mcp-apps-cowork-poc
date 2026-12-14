# deploy

Run the three services locally and expose them publicly over HTTPS. Claude (claude.ai, Claude Desktop) connects to your MCP server from Anthropic's side, so the MCP, auth and web hosts must be reachable on the public internet.

Three public hostnames map to three loopback ports:

| Hostname | Local | Service | Env var |
| --- | --- | --- | --- |
| `<prefix>-web.<your-domain>` | 127.0.0.1:8811 | `@poc/api` (web + API) | `PUBLIC_WEB_URL` |
| `<prefix>-mcp.<your-domain>` | 127.0.0.1:8812 | `@poc/mcp-server` | `PUBLIC_MCP_URL` (ends in `/mcp`) |
| `<prefix>-auth.<your-domain>` | 127.0.0.1:8813 | `@poc/auth` | `PUBLIC_AUTH_URL` |

`<prefix>` is `HOST_PREFIX` (default `mcpapps`) when you use the Cloudflare script. Any other naming works as long as the three `PUBLIC_*` URLs match what your proxy serves.

## Order

1. Expose the three ports publicly. Pick one:
   - Cloudflare named tunnel (scripted below, steps 1 and 4).
   - Any reverse proxy or tunnel (see [Any reverse proxy](#any-reverse-proxy)); then skip steps 1 and 4.
2. `PUBLIC_WEB_URL=https://<web-host> PUBLIC_MCP_URL=https://<mcp-host>/mcp PUBLIC_AUTH_URL=https://<auth-host> bash deploy/gen-secrets.sh`
   Writes `.env.local` in the repo root (0600, gitignored): production mode, your public URLs, auth signing keys (RS256 JWKS), cookie keys, MCP handoff key (ES256 JWK), a random demo user password. The three `PUBLIC_*` variables are required; the script prints usage and exits nonzero if one is missing, and writes nothing. Refuses to overwrite an existing file without `--force`. Prints nothing secret. Read the demo password from `.env.local`.
3. `bash deploy/run-local.sh`
   Loads `.env.local`, builds `@poc/web` and `@poc/mcp-shell`, starts auth, api and mcp-server detached, then waits for ports 8813, 8811, 8812. Pids and logs go to `logs/` in this checkout (override only by exporting `LOG_DIR` before the call; a `LOG_DIR` in `.env.local` is ignored, so `stop-local.sh` finds the pids): `auth|api|mcp.pid`, `auth|api|mcp.log`, `build.log`.
4. `bash deploy/tunnel.sh start` (Cloudflare path only)
   Downloads `cloudflared` to `~/.local/bin` if missing, then runs the tunnel detached. The token goes to the child process through the environment, never on the command line. Pid in `logs/cloudflared.pid`, log in `logs/cloudflared.log`. Also `tunnel.sh stop` and `tunnel.sh status`.
5. `bash deploy/smoke.sh [local|public]`
   Checks `/healthz` on all three, `POST /mcp` without a token gives 401 with `resource_metadata` in `WWW-Authenticate`, the protected resource metadata `resource` equals `PUBLIC_MCP_URL`, and the auth discovery `issuer` equals `PUBLIC_AUTH_URL`. `local` hits loopback, `public` goes through your public hostnames. Prints PASS/FAIL lines, exits nonzero on any failure.
6. Build and install the Cowork plugin against your MCP URL: see [docs/plugin.md](../docs/plugin.md).

`bash deploy/stop-local.sh` stops the three services (whole process group per pid file) and removes the pid files. It does not touch the tunnel.

## Cloudflare named tunnel

Needs a domain whose DNS zone is on Cloudflare, plus the account email and Global API key.

```bash
export ZONE_NAME=<your-domain>
export CF_ACCOUNT_EMAIL=<cloudflare-account-email>
export CLOUDFLARE_GLOBAL_KEY=<global-api-key>
# optional: HOST_PREFIX=mcpapps (default), TUNNEL_NAME=mcpapps-poc (default)
bash deploy/cloudflare-setup.sh
```

One time, safe to repeat. Finds or creates tunnel `mcpapps-poc`, sets the three ingress rules (final rule is 404), upserts proxied CNAME records for `$HOST_PREFIX-{web,mcp,auth}.$ZONE_NAME` (other records untouched), and writes the tunnel token to `~/.config/mcpapps/tunnel-token` (file 0600, dir 0700; override the directory with `MCPAPPS_CONFIG_DIR`). Prints only a tunnel id prefix and the hostnames. `ZONE_NAME` has no default; the script fails if it is unset.

Use the generated hostnames for the `PUBLIC_*` URLs in step 2, for example `PUBLIC_WEB_URL=https://mcpapps-web.<your-domain>`.

## Any reverse proxy

The services only need three public HTTPS origins forwarding to loopback. Requirements for any proxy or tunnel (nginx, Caddy, ngrok, Tailscale Funnel, and so on):

- TLS terminates at the proxy with a certificate valid for each hostname; the services themselves speak plain HTTP on 127.0.0.1.
- Forward each hostname to its port from the table above, passing the path through unchanged (`/mcp` on the MCP host).
- Do not buffer or time out streamed MCP responses early; tool calls can last tens of seconds.
- Keep the `PUBLIC_*` URLs byte-identical to what clients see. The MCP URL is the token audience, and the auth issuer must equal `PUBLIC_AUTH_URL`.

Then run steps 2, 3 and 5 only.

## Restart

Services restart with `stop-local.sh` then `run-local.sh`. A running tunnel or proxy can stay up meanwhile (502 until services are back). After a restart, reconnect the connector in Claude, because in-memory sessions and tokens are gone.

## Notes

- Never commit `.env.local`, `logs/` or the tunnel token.
- Cloudflare credentials come from environment variables only; they are passed to curl through a config pipe on stdin, not argv. Avoid putting the key in shell history: export it from a password manager or a file you source.
- Rebuilding the web app with different `VITE_AUTH_URL` or `VITE_WEB_URL` values is build-time configuration; see `.env.example`.

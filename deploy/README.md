# deploy

Local run plus public exposure through a Cloudflare named tunnel. No Docker, no reverse proxy.

Public hostnames (zone nefro.dev) map to loopback ports:

| Hostname | Local | Service |
| --- | --- | --- |
| mcpapps-web.nefro.dev | 127.0.0.1:8811 | `@poc/api` (web + API) |
| mcpapps-mcp.nefro.dev | 127.0.0.1:8812 | `@poc/mcp-server` |
| mcpapps-auth.nefro.dev | 127.0.0.1:8813 | `@poc/auth` |

## Order

1. `secret run CLOUDFLARE_GLOBAL_KEY,CLAUDE_SUNNY_EMAIL -- bash deploy/cloudflare-setup.sh`
   One time, safe to repeat. Finds or creates tunnel `mcpapps-poc`, sets the three ingress rules (final rule is 404), upserts proxied CNAME records for the three hostnames (other records untouched), and writes the tunnel token to `~/.config/mcpapps/tunnel-token` (file 0600, dir 0700). Prints only a tunnel id prefix and the hostnames.
2. `bash deploy/gen-secrets.sh`
   Writes `.env.local` in the repo root (0600, gitignored): production mode, public URLs, auth signing keys (RS256 JWKS), cookie keys, MCP handoff key (ES256 JWK), a random demo user password. Refuses to overwrite without `--force`. Prints nothing secret. The demo password stays in `.env.local` only, because the `secret` CLI cannot store values.
3. `bash deploy/run-local.sh`
   Loads `.env.local`, builds `@poc/web` and `@poc/mcp-shell`, starts auth, api and mcp-server detached, then waits for ports 8813, 8811, 8812. Pids and logs go to `logs/` in this checkout (override only by exporting LOG_DIR before the call; a LOG_DIR in `.env.local` is ignored, so stop-local.sh finds the pids): `auth|api|mcp.pid`, `auth|api|mcp.log`, `build.log`.
4. `bash deploy/tunnel.sh start`
   Downloads `cloudflared` to `~/.local/bin` if missing, then runs the tunnel detached. The token goes to the child process through the environment, never on the command line. Pid in `logs/cloudflared.pid`, log in `logs/cloudflared.log`. Also `tunnel.sh stop` and `tunnel.sh status`.
5. `bash deploy/smoke.sh [local|public]`
   Checks `/healthz` on all three, `POST /mcp` without a token gives 401 with `resource_metadata` in `WWW-Authenticate`, the protected resource metadata `resource` equals `PUBLIC_MCP_URL`, and the auth discovery `issuer` equals `PUBLIC_AUTH_URL`. `local` hits loopback, `public` goes through the tunnel. Prints PASS/FAIL lines, exits nonzero on any failure.

`bash deploy/stop-local.sh` stops the three services (whole process group per pid file) and removes the pid files. It does not touch the tunnel.

## Restart

Services restart with `stop-local.sh` then `run-local.sh`. The tunnel can keep running meanwhile (502 until services are back). After a restart, reconnect the connector in Claude, because in-memory sessions and tokens are gone.

## Notes

- Never commit `.env.local`, `logs/` or the tunnel token.
- Tunnel credentials (Cloudflare global key and email) only come from env via `secret run`; they are passed to curl on stdin, not argv.

# @poc/auth

Layer (a), existing app: stand-in for your identity provider. Your own IdP replaces it. See [Layers](../../docs/architecture.md#layers) and [auth.md](../../docs/auth.md).

OIDC issuer for the PoC (issue #1). Wraps `oidc-provider` 9.16.0 in an Express 5 host. Listens on PORT (default 8813). Issuer is `PUBLIC_AUTH_URL`.

## Files
- `src/main.ts`: starts the server from `loadEnv("auth")`.
- `src/provider.ts`: `createAuthApp(env)` (Express app, used by tests and main), `createProvider(env)`, all provider config.
- `src/interactions.ts`: server-rendered login and consent routes under `/interaction/:uid`.
- `src/views.ts`: HTML templates; every dynamic value is escaped.
- `src/accounts.ts`: demo users alice ("Alice Analyst") and bob ("Bob Buyer"), password `DEMO_USER_PASSWORD`; `findAccount` returns `sub`, `name`.
- `src/provider.test.ts`: end to end tests against a real listening server.

## What it serves
- Discovery, `/jwks`, `/auth`, `/token`, `/reg` (DCR, no initial access token), `/healthz`.
- Client ID Metadata Documents (`draft-03`, https client ids only; the library rejects http ids, so no localhost CIMD in dev).
- Static public client `web-spa`: redirect `${PUBLIC_WEB_URL}/auth/callback` (plus localhost:8811 outside production), `authorization_code` + `refresh_token`.
- PKCE S256 required for every client. `none` token auth allowed. Refresh tokens are issued to any client allowed the `refresh_token` grant, rotated, and do not expire with the session.
- Scopes: `openid profile offline_access`.
- Resource indicators: only `PUBLIC_WEB_URL` and `PUBLIC_MCP_URL`, exact string match (a trailing slash is rejected). Access tokens are JWT (RS256), `aud` = the resource. `web-spa` defaults to `PUBLIC_WEB_URL`. The granted resource is reused at the token endpoint when the token request omits `resource`.
- No allow-list on redirect URIs: `https://claude.ai/api/mcp/auth_callback` works for DCR and CIMD clients.
- CORS: discovery and `/jwks` are open (library default); `/token` only allows the `PUBLIC_WEB_URL` origin.

## Env (from `@poc/shared` loadEnv)
`PUBLIC_WEB_URL`, `PUBLIC_MCP_URL`, `PUBLIC_AUTH_URL`, `OIDC_JWKS_PRIVATE` (JWKS with private RSA keys), `OIDC_COOKIE_KEYS` (comma list), `DEMO_USER_PASSWORD`, `PORT`, `ALLOW_INFRAME_LOGIN`, `FRAME_ANCESTORS`. Outside production missing keys are generated at start.

## Cookies and proxy
`proxy = true` and Express `trust proxy`, so `X-Forwarded-Proto: https` from the tunnel marks requests secure. Cookies use `SameSite=None`; the library adds `Secure` automatically on secure requests (so plain http dev works, production behind the tunnel is Secure). `Partitioned` (CHIPS) is not supported by the library and is not set.

Login pages send `frame-ancestors 'none'` unless `ALLOW_INFRAME_LOGIN=true`, then `FRAME_ANCESTORS`.

## Run and test
- `npm run start -w @poc/auth`
- `npm test -w @poc/auth`: discovery fields, full PKCE login and consent as alice for `web-spa` (web audience and MCP audience, verified against `/jwks`), refresh rotation, bad resource, bad password, DCR client with the Claude redirect.

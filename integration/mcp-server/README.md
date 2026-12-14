# @poc/mcp-server

Layer (b), MCP integration: new code you add next to your app. See [Layers](../../docs/architecture.md#layers).

The MCP server of the cowork POC. It exposes the model tools and the app-only UI tools over stateless
streamable HTTP at `PUBLIC_MCP_URL` (default `http://localhost:8812/mcp`), checks the caller's OAuth
access token, and mints the short-lived tokens the embedded website uses against the API.

## Layout

| Directory | Owner | What it holds |
| --- | --- | --- |
| `src/http/` | T05a | Express app, bearer auth against the IdP, token issuer, `subFromContext` helper. |
| `src/coordination/` | T05b | `createCoordinator()`: pending-open handshake and per-view command queue with long-poll. |
| `src/state/` | T05d | `createStateStore()`: in-memory UI state and event ring per user and view. |
| `src/tools/` | T05c | Tool registration, shell resource, API client. Calls `subFromContext(ctx)` for the user. |

The glue that wires these into one process (`src/main.ts`) belongs to the integrator.

## HTTP behaviour (`src/http`)

- `POST /mcp` is stateless: each request builds a new `McpServer`, runs the `register` callback on it and
  hands the request to a fresh transport. `GET` and `DELETE /mcp` return 405.
- Every `/mcp` request needs `Authorization: Bearer <jwt>` issued by the IdP (`PUBLIC_AUTH_URL`) with
  `aud` exactly `PUBLIC_MCP_URL`. Failure returns 401 with
  `WWW-Authenticate: Bearer resource_metadata="<origin>/.well-known/oauth-protected-resource"`.
  Signing keys come from the `jwks_uri` in the IdP discovery document (falls back to `/jwks`).
- The verified user id is stored in `req.auth.extra.sub`, so tool handlers read it with
  `subFromContext(ctx)` (it throws `AuthError` when missing).
- `GET /.well-known/oauth-protected-resource` (also the `/mcp` suffixed path) returns the protected
  resource metadata. `GET /.well-known/jwks.json` returns the public key for handoff tokens. All
  `/.well-known/*` routes allow GET from any origin. `GET /healthz` returns `{"ok":true}`.
- `createTokenIssuer(env)` signs ES256 tokens with `MCP_MINT_JWK_PRIVATE`: issuer `PUBLIC_MCP_URL`,
  audience `PUBLIC_WEB_URL`. UI tokens carry a `view_id` claim and live 5 minutes; API tokens live 2 minutes.
  `UiToken.exp` is in seconds since epoch.
- The server trusts the proxy headers (`trust proxy`) because it sits behind the Cloudflare tunnel.

## Uploaded files (`src/tools`)

`get_uploaded_file` (model only) calls `GET /api/uploads/<id|latest>` as the user. `register.ts` `splitBlocks()` removes the bulky `text` and `image` fields from the result before `structuredContent`, the model text and the event log, then appends them as their own content blocks (`text`, or `image` with `data` and `mimeType`). The first text block always holds the summary and file meta. An unknown id (API 404) becomes `status: "not_found"`. `get_ui_state` adds `uploads` (list from `GET /api/uploads`) and drops it when the API fails. `report_ui_ready` logs the optional `host` capabilities in `logs/mcp-events.jsonl`.

## Run

`npm run start -w @poc/mcp-server` runs `src/main.ts` (added at integration). Without `NODE_ENV=production`
missing keys are generated at start-up and URLs default to localhost.

## Environment

Read through `loadEnv("mcp")` from `@poc/shared`: `PUBLIC_WEB_URL`, `PUBLIC_MCP_URL`, `PUBLIC_AUTH_URL`,
`MCP_MINT_JWK_PRIVATE` (ES256 private JWK), `PORT` (default 8812).

## Tests

`npm test -w @poc/mcp-server` (HTTP tests only: `npm test -w @poc/mcp-server -- test/http`). They use
supertest against the Express app with a locally generated IdP key, plus a small fake IdP to cover
discovery. `npm run typecheck -w @poc/mcp-server` type checks `src`.

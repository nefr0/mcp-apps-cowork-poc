# Authentication

Two separate sign-ins exist: the host signs in to the MCP server (connector OAuth), and the website inside the view gets its own token. Both end in JWTs checked with `jose`.

## Issuers

| Issuer (`iss`) | Signs | Key source | JWKS location |
| --- | --- | --- | --- |
| `PUBLIC_AUTH_URL` (auth, `oidc-provider`) | Connector tokens (aud MCP), standalone website tokens (aud API) | `OIDC_JWKS_PRIVATE` | Auth discovery `jwks_uri` |
| `PUBLIC_MCP_URL` (mcp-server minter) | Handoff tokens, self-minted API tokens | `MCP_MINT_JWK_PRIVATE` | MCP origin `/.well-known/jwks.json` |

The API trusts both issuers. The MCP server trusts only the IdP.

## Audiences

| Audience (`aud`) | Value | Checked by |
| --- | --- | --- |
| API | `PUBLIC_WEB_URL`, no trailing slash | `api` |
| MCP | `PUBLIC_MCP_URL`, full URL including `/mcp`, byte-identical to the URL in the `.mcp.json` that `cowork-plugin/build.sh` generates | `mcp-server` |

Claude sends `resource` equal to the MCP URL exactly as entered, so any difference (trailing slash, case) breaks the audience check.

## Token types

| Token | Issuer | Audience | Lifetime | Where held | Used for |
| --- | --- | --- | --- | --- | --- |
| Connector access token (JWT) | IdP | MCP URL | short, refresh rotated | Claude host | Host calls to `/mcp` |
| Refresh token | IdP | - | rotating | Claude host | Renew connector token |
| Handoff token (JWT) | MCP minter | `PUBLIC_WEB_URL` | 5 minutes | Website memory only | Iframe calls to the API |
| Self-minted API token (JWT) | MCP minter | `PUBLIC_WEB_URL` | short | MCP server, not stored | `query_sales_data` calls to the API |
| Standalone website token (JWT) | IdP | `PUBLIC_WEB_URL` | short, refresh rotated | Website memory | Website opened outside Claude |
| Link-login token | IdP | `PUBLIC_WEB_URL` | short | Handed to the iframe once through the poll endpoint | Iframe fallback |

Handoff tokens carry the validated user `sub` from the connector token. `mint_ui_token` is app-only, so the model cannot call it.

## JWT validation rules

Applied with `jose` on every request:

1. `Authorization: Bearer` header only. Tokens in query strings are rejected.
2. Signature checked against the JWKS of the issuer named in `iss`. API: IdP JWKS or MCP JWKS. Unknown `iss` is rejected.
3. `aud` must equal the service audience exactly (see table).
4. `exp` must be in the future. `nbf` is honored when present.
5. `sub` required. It keys the state store and identifies `alice` or `bob`.
6. Failure: `401`. The MCP server returns `WWW-Authenticate: Bearer resource_metadata="..."` so Claude starts sign-in. Claude ignores that header on a 200.

## Client registration: CIMD vs DCR

Claude's order (MCP spec 2025-11-25 and 2026-07-28): pre-registered client, then CIMD, then DCR, then ask the user.

| | CIMD (Client ID Metadata Document) | DCR (Dynamic Client Registration) |
| --- | --- | --- |
| How | `client_id` is a URL to a metadata document the IdP fetches | Client POSTs to `registration_endpoint` |
| Spec status | Preferred (2025-11-25) | Deprecated in 2026-07-28, kept for compatibility |
| Claude picks it when | AS metadata has `client_id_metadata_document_supported: true` and `none` in `token_endpoint_auth_methods_supported` | `registration_endpoint` exists and CIMD is not usable |
| POC setting | `features.clientIdMetadataDocument` on (needs ack and `allowFetch`) | On as fallback |
| Risk | Experimental in `oidc-provider`. Whether Claude actually uses it here is an experiment | Needs `/register` to accept JSON |

The consent page sets CSP `form-action 'self' https:`. Without `https:` the browser drops the redirect to `https://claude.ai/api/mcp/auth_callback` after the form post and sign-in dies silently.

Other IdP rules that Claude requires: PKCE S256, `resource` parameter honored (JWT access tokens with `aud` from `resource`), token endpoint accepts `application/x-www-form-urlencoded`, redirect URI `https://claude.ai/api/mcp/auth_callback` allowed, refresh failure returns `invalid_grant`, refresh tokens rotate for public clients, discovery and token calls answer within 10 s. Only the first entry of `authorization_servers` is used.

## Why no popups and no cookies in the iframe

- `window.open()` and `target="_blank"` do not open in Claude views. Only `ui/open-link` (default browser) works.
- `alert`, `prompt`, `print` do nothing. `confirm()` returns false.
- No session is passed into the frame. `document.requestStorageAccess()` is rejected.
- Cookies need `_meta.ui.domain` and `SameSite=None; Secure; Partitioned`. Third-party cookie blocking depends on the browser and is not documented further.
- Claude docs show no OAuth popup or redirect flow inside the frame. Redirect chains also need every origin in the chain allowed.
- The documented sign-in pattern is a short-lived token from an app-only server tool, passed to the site by postMessage to an exact origin. That is the POC primary path.

The in-frame redirect login stays as experiment E5 only, behind `ALLOW_INFRAME_LOGIN`, with `SameSite=None; Secure; Partitioned` cookies.

## Demo users

`alice` and `bob`. Both use `DEMO_USER_PASSWORD`. The password lives only in the local env file and is never printed or committed.

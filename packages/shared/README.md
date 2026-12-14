# @poc/shared

Cross-cutting contract used by layers (a) and (b). See [Layers](../../docs/architecture.md#layers).

Contract package. Consumed as TypeScript source, no build step. Two entries: `@poc/shared` (`src/index.ts`, everything, node only) and `@poc/shared/browser` (`src/browser.ts`, everything except `env.ts`, so browser bundles do not pull `node:crypto`). Web and mcp-shell import `@poc/shared/browser`.

| module | content |
| --- | --- |
| `schemas.ts` | zod schemas + same-name types: enums, Filters, Order, REST payloads, upload schemas (`UploadKind`, `UploadInfo`, `UploadDetail`), 13 tool Input/Result pairs (incl. `get_uploaded_file`), `TOOL_NAMES`, `APP_ONLY_TOOLS`, `TOOL_VISIBILITY`, `TOOL_INPUT_SCHEMAS`, `TOOL_RESULT_SCHEMAS`, `OIDC_SCOPES` |
| `bridge.ts` | iframe postMessage protocol: `BRIDGE_VER`, `BridgeMessage` (incl. web to shell `ui:attach`: file id, note, optional excerpt or image block), `makeEnvelope`, `parseEnvelope` (exact origin check, null on mismatch) |
| `summarize.ts` | `summarize(kind, data, maxBytes = 1500)`: compact model-context description |
| `env.ts` | `loadEnv(service)`: host, ports, public URLs, keys, `uiDomain`. Ephemeral keys outside production; throws on missing in production |
| `ports.ts` | interfaces between packages: `UiCoordinator`, `UiStateStore`, `TokenIssuer`, `McpAuth` (+ `AuthError`), `ToolDeps`, `Transport` (incl. `attach(payload)`) |

Audiences: API token `aud` = `PUBLIC_WEB_URL` (no trailing slash). MCP token `aud` = `PUBLIC_MCP_URL` (full, includes `/mcp`).

```
npm test -w @poc/shared
npm run typecheck -w @poc/shared
```

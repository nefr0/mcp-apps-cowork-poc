# @poc/shared

Contract package. Consumed as TypeScript source (`exports: ./src/index.ts`), no build step.

| module | content |
| --- | --- |
| `schemas.ts` | zod schemas + same-name types: enums, Filters, Order, REST payloads, 12 tool Input/Result pairs, `TOOL_NAMES`, `APP_ONLY_TOOLS`, `TOOL_VISIBILITY`, `TOOL_INPUT_SCHEMAS`, `TOOL_RESULT_SCHEMAS` |
| `bridge.ts` | iframe postMessage protocol: `BRIDGE_VER`, `BridgeMessage`, `makeEnvelope`, `parseEnvelope` (exact origin check, null on mismatch) |
| `summarize.ts` | `summarize(kind, data, maxBytes = 1500)`: compact model-context description |
| `env.ts` | `loadEnv(service)`: ports, public URLs, keys, `uiDomain`. Ephemeral keys outside production; throws on missing in production |
| `ports.ts` | interfaces between packages: `UiCoordinator`, `UiStateStore`, `TokenIssuer`, `McpAuth` (+ `AuthError`), `ToolDeps`, `Transport` |

Audiences: API token `aud` = `PUBLIC_WEB_URL` (no trailing slash). MCP token `aud` = `PUBLIC_MCP_URL` (full, includes `/mcp`).

```
npm test -w @poc/shared
npm run typecheck -w @poc/shared
```

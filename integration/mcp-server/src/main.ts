import type { McpServer } from "@modelcontextprotocol/server";
import { loadEnv, OIDC_SCOPES, type ToolDeps } from "@poc/shared";
import { createCoordinator } from "./coordination/index";
import { createApp, createMcpAuth, createTokenIssuer } from "./http/index";
import { createStateStore } from "./state/index";
import { registerShellResource, registerTools } from "./tools/index";

const env = loadEnv("mcp");
const issuer = createTokenIssuer(env);
// One coordinator and store for the process: each stateless
// McpServer is per request, but pending opens and commands span requests.
const deps: ToolDeps = { coordinator: createCoordinator(), store: createStateStore(), issuer, env };

function register(server: McpServer): void {
  registerTools(server, deps);
  registerShellResource(server, { webOrigin: env.webOrigin, uiDomain: env.uiDomain });
}

const app = createApp({ env, auth: createMcpAuth(env), issuer, register, scopes: [...OIDC_SCOPES] });
app.listen(env.port, env.host, () => {
  console.log(`mcp listening on ${env.host}:${env.port} resource=${env.publicMcpUrl}`);
});

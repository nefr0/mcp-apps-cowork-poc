// Inspector-style check: start the local stack, list tools as a real MCP client
// and verify visibility. Run: npx tsx e2e/stack/list-tools.ts
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import startStack from "./start.js";
import { getAccessToken } from "./token.js";
import { MCP_URL } from "./urls.js";

const EXPECTED_MODEL = 7;
const EXPECTED_APP_ONLY = 5;

function visibilityOf(meta: Record<string, unknown> | undefined): string[] {
  const uiMeta = meta?.ui as { visibility?: string[] } | undefined;
  return uiMeta?.visibility ?? ["model", "app"];
}

async function listTools(): Promise<number> {
  const client = new Client({ name: "list-tools", version: "0.0.0" });
  const transport = new StreamableHTTPClientTransport(new URL(MCP_URL), {
    requestInit: { headers: { Authorization: `Bearer ${await getAccessToken()}` } },
  });
  await client.connect(transport);
  const { tools } = await client.listTools();
  await client.close();
  const modelTools = tools.filter((tool) => visibilityOf(tool._meta).includes("model"));
  const appOnly = tools.filter((tool) => !visibilityOf(tool._meta).includes("model"));
  for (const tool of tools) console.log(`${tool.name}\t${visibilityOf(tool._meta).join(",")}`);
  console.log(`model-visible: ${modelTools.length}, app-only: ${appOnly.length}`);
  return modelTools.length === EXPECTED_MODEL && appOnly.length === EXPECTED_APP_ONLY ? 0 : 1;
}

const teardown = await startStack();
let exitCode = 1;
try {
  exitCode = await listTools();
} finally {
  await teardown();
}
process.exit(exitCode);

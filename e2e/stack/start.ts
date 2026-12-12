import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { mkdtempSync, openSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DEFAULT_PORTS, type Service } from "@poc/shared";
import { AUTH_URL, DEMO_PASSWORD, MCP_URL, WEB_URL } from "./urls.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const HEALTH_TIMEOUT_MS = 60_000;
const HEALTH_INTERVAL_MS = 250;

const PACKAGES: Record<Service, { workspace: string; port: number }> = {
  auth: { workspace: "@poc/auth", port: DEFAULT_PORTS.auth },
  web: { workspace: "@poc/api", port: DEFAULT_PORTS.web },
  mcp: { workspace: "@poc/mcp-server", port: DEFAULT_PORTS.mcp },
};

function buildArtifacts(): void {
  execFileSync("npm", ["run", "build", "-w", "@poc/web", "-w", "@poc/mcp-shell"], {
    cwd: ROOT,
    stdio: "inherit",
  });
}

function serviceEnv(logDir: string, port: number): NodeJS.ProcessEnv {
  return {
    ...process.env,
    NODE_ENV: "test",
    PORT: String(port),
    PUBLIC_WEB_URL: WEB_URL,
    PUBLIC_MCP_URL: MCP_URL,
    PUBLIC_AUTH_URL: AUTH_URL,
    DEMO_USER_PASSWORD: DEMO_PASSWORD,
    OPEN_WAIT_MS: "15000",
    // Test host and its sandbox origin use random local ports.
    FRAME_ANCESTORS: "http://localhost:* http://127.0.0.1:*",
    LOG_DIR: logDir,
  };
}

function spawnService(service: Service, logDir: string): ChildProcess {
  const { workspace, port } = PACKAGES[service];
  const logFd = openSync(join(logDir, `${service}.log`), "a");
  return spawn("npm", ["run", "start", "-w", workspace], {
    cwd: ROOT,
    env: serviceEnv(logDir, port),
    stdio: ["ignore", logFd, logFd],
    detached: true,
  });
}

async function healthy(port: number): Promise<boolean> {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/healthz`);
    return response.ok;
  } catch {
    return false;
  }
}

async function waitHealthy(service: Service, child: ChildProcess): Promise<void> {
  const { port } = PACKAGES[service];
  const deadline = Date.now() + HEALTH_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`${service} exited with code ${child.exitCode}`);
    if (await healthy(port)) return;
    await new Promise((resolve) => setTimeout(resolve, HEALTH_INTERVAL_MS));
  }
  throw new Error(`${service} not healthy on port ${port} after ${HEALTH_TIMEOUT_MS} ms`);
}

function killGroup(child: ChildProcess): void {
  if (child.pid === undefined || child.exitCode !== null) return;
  try {
    process.kill(-child.pid, "SIGTERM");
  } catch {
    // group already gone
  }
}

/** Playwright globalSetup: build, start the three services, return the teardown. */
export default async function globalSetup(): Promise<() => Promise<void>> {
  const logDir = mkdtempSync(join(tmpdir(), "mcpapps-e2e-"));
  buildArtifacts();
  const children = (Object.keys(PACKAGES) as Service[]).map((service) => ({
    service,
    child: spawnService(service, logDir),
  }));
  const teardown = async (): Promise<void> => {
    for (const { child } of children) killGroup(child);
  };
  try {
    await Promise.all(children.map(({ service, child }) => waitHealthy(service, child)));
  } catch (error) {
    await teardown();
    throw new Error(`${(error as Error).message} (logs in ${logDir})`);
  }
  return teardown;
}

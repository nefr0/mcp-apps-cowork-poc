function port(name: string, fallback: number): number {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1 || value > 65535) throw new Error(`${name} must be a port number, got ${raw}`);
  return value;
}

/** Test-stack ports. Defaults differ from the 8811-8813 service ports so e2e never collides with a running deployment. */
export const E2E_PORTS = {
  web: port("E2E_WEB_PORT", 18811),
  mcp: port("E2E_MCP_PORT", 18812),
  auth: port("E2E_AUTH_PORT", 18813),
};

export const WEB_URL = `http://localhost:${E2E_PORTS.web}`;
export const MCP_URL = `http://localhost:${E2E_PORTS.mcp}/mcp`;
export const AUTH_URL = `http://localhost:${E2E_PORTS.auth}`;
export const DEMO_USER = "alice";
export const DEMO_PASSWORD = "demo";

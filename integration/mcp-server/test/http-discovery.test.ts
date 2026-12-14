import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { afterAll, beforeAll, expect, it } from "vitest";
import { loadEnv } from "@poc/shared";
import { createMcpAuth } from "../src/http";

let idp: Server;
let authUrl = "";
let signToken: () => Promise<string>;

beforeAll(async () => {
  const pair = await generateKeyPair("RS256");
  const jwk = { ...(await exportJWK(pair.publicKey)), kid: "k1", alg: "RS256", use: "sig" };
  idp = createServer((req, res) => {
    res.setHeader("Content-Type", "application/json");
    if (req.url === "/.well-known/openid-configuration") res.end(JSON.stringify({ jwks_uri: `${authUrl}/custom-keys` }));
    else if (req.url === "/custom-keys") res.end(JSON.stringify({ keys: [jwk] }));
    else res.writeHead(404).end("{}");
  });
  await new Promise<void>((done) => idp.listen(0, "127.0.0.1", done));
  authUrl = `http://127.0.0.1:${(idp.address() as AddressInfo).port}`;
  signToken = () =>
    new SignJWT({})
      .setProtectedHeader({ alg: "RS256", kid: "k1" })
      .setIssuer(authUrl)
      .setAudience("https://mcp.example.test/mcp")
      .setSubject("user-2")
      .setExpirationTime("5m")
      .sign(pair.privateKey);
});

afterAll(() => new Promise<void>((done) => idp.close(() => done())));

it("resolves signing keys through the jwks_uri from discovery", async () => {
  const env = loadEnv("mcp", {
    NODE_ENV: "test",
    PUBLIC_MCP_URL: "https://mcp.example.test/mcp",
    PUBLIC_AUTH_URL: authUrl,
  });
  const auth = createMcpAuth(env);
  await expect(auth.verify(`Bearer ${await signToken()}`)).resolves.toMatchObject({ sub: "user-2" });
  await expect(auth.verify(undefined)).rejects.toMatchObject({ status: 401 });
});

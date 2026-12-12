import { loadEnv } from "@poc/shared";
import { createAuthApp } from "./provider.js";

const env = loadEnv("auth");
const app = createAuthApp(env);
app.listen(env.port, env.host, () => {
  console.log(`auth listening on ${env.host}:${env.port} issuer=${env.publicAuthUrl}`);
});

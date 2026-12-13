import { loadEnv } from "@poc/shared";
import { createApp } from "./app";
import { createDataRouter } from "./routes/index";

const env = loadEnv("web");
const app = createApp({ env, dataRouter: createDataRouter() });
app.listen(env.port, env.host, () => {
  console.log(`api listening on ${env.host}:${env.port} web=${env.publicWebUrl}`);
});

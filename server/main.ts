import { resolve } from "node:path";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { createRelay, parseServerUrl } from "./relay.js";

try {
  process.loadEnvFile();
} catch {
  // WHY: The .env file is optional.
}

const { HEBBIAN_RUA_SERVER_URL, RUA_API_TOKEN, SKYFALL_PORT } = process.env;
const serverUrl = parseServerUrl(
  HEBBIAN_RUA_SERVER_URL || "http://127.0.0.1:8792",
  RUA_API_TOKEN || undefined,
);

let port = Number(SKYFALL_PORT || 8795);
const app = createRelay({
  serverUrl,
  token: RUA_API_TOKEN || undefined,
  authorities: () => [`127.0.0.1:${port}`, `localhost:${port}`],
});
app.use("*", serveStatic({ root: resolve(import.meta.dirname, "../dist") }));

// ROBOT-SAFETY: Loopback only. Whoever can open this page can move the arms.
const server = serve(
  { fetch: app.fetch, hostname: "127.0.0.1", port },
  (address) => {
    port = address.port;
    console.log(`Skyfall on http://127.0.0.1:${port}, robot at ${serverUrl}`);
  },
);

for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.on(signal, () => {
    server.close();
    process.exit(0);
  });

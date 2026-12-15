import { randomBytes } from "node:crypto";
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

// WHY: Vite opens its own port in development and would hand the key to anyone.
const key = process.argv.includes("--without-key")
  ? undefined
  : randomBytes(24).toString("base64url");
let port = Number(SKYFALL_PORT || 8795);
const app = createRelay({
  serverUrl,
  token: RUA_API_TOKEN || undefined,
  key,
  authorities: () => [`127.0.0.1:${port}`, `localhost:${port}`],
});
app.use("*", serveStatic({ root: resolve(import.meta.dirname, "../dist") }));

// ROBOT-SAFETY: Loopback only. Whoever opens this link can move the arms.
const server = serve(
  { fetch: app.fetch, hostname: "127.0.0.1", port },
  (address) => {
    port = address.port;
    console.log(`Robot at ${serverUrl}`);
    console.log(
      `Open http://127.0.0.1:${port}/${key === undefined ? "" : `?key=${key}`}`,
    );
  },
);

for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.on(signal, () => {
    server.close();
    process.exit(0);
  });

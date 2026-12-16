import { randomBytes } from "node:crypto";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { createRelay } from "./relay.js";
import { connect } from "./robot.js";

try {
  process.loadEnvFile();
} catch {
  // WHY: The .env file is optional.
}

const { values: flags } = parseArgs({
  options: {
    "api-url": { type: "string" },
    robot: { type: "string" },
    "without-key": { type: "boolean" },
  },
});
const { RUA_API_URL, RUA_API_TOKEN, RUA_ROBOT, SKYFALL_PORT } = process.env;
const { robot, robotUrl, token } = await connect(
  flags["api-url"] || RUA_API_URL || "http://127.0.0.1:8792",
  { robot: flags.robot || RUA_ROBOT, token: RUA_API_TOKEN || undefined },
).catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});

// WHY: Vite opens its own port in development and would hand the key to anyone.
const key = flags["without-key"]
  ? undefined
  : randomBytes(24).toString("base64url");
let port = Number(SKYFALL_PORT || 8795);
const app = createRelay({
  robotUrl,
  token,
  key,
  authorities: () => [`127.0.0.1:${port}`, `localhost:${port}`],
});
app.use("*", serveStatic({ root: resolve(import.meta.dirname, "../dist") }));

// ROBOT-SAFETY: Loopback only. Whoever opens this link can move the arms.
const server = serve(
  { fetch: app.fetch, hostname: "127.0.0.1", port },
  (address) => {
    port = address.port;
    const name = robot.alias ?? robot.location_name ?? robot.id;
    console.log(`Robot ${name} at ${robotUrl.origin}`);
    if (!robot.can_control)
      console.log("Your account can watch this robot but not move it.");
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

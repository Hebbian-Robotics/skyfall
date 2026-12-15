import { type Context, Hono } from "hono";
import { proxy } from "hono/proxy";

export interface RelayOptions {
  /** The RUA server, or a controller URL behind a gateway. May carry a path prefix. */
  serverUrl: URL;
  /** Kept here so the page, and the agent looking at it, never sees it. */
  token?: string | undefined;
  /** The `host:port` values this site is opened on. */
  authorities: () => readonly string[];
}

const FORWARDED_HEADERS = ["accept", "content-type", "last-event-id"];
const LOOPBACK_NAMES = ["127.0.0.1", "localhost", "[::1]"];

function isLoopback(url: URL): boolean {
  return LOOPBACK_NAMES.includes(url.hostname);
}

export function parseServerUrl(value: string, token?: string): URL {
  const url = URL.parse(value);
  if (!url || (url.protocol !== "http:" && url.protocol !== "https:"))
    throw new Error("HEBBIAN_RUA_SERVER_URL must be an http or https URL.");
  if (token !== undefined) {
    if (!/^[A-Za-z0-9._~+/-]+=*$/.test(token))
      throw new Error("RUA_API_TOKEN must contain a valid bearer token.");
    if (url.protocol !== "https:" && !isLoopback(url))
      throw new Error(
        "RUA_API_TOKEN needs an https server URL, or a server on this machine.",
      );
  }
  return url;
}

/**
 * Forwards the few RUA routes the page uses.
 *
 * ROBOT-SAFETY: Anything that reaches these routes can move an arm. Any website
 * open in the same browser can send requests to a local port, so requests must
 * come from this site's own address and origin.
 */
export function createRelay({
  serverUrl,
  token,
  authorities,
}: RelayOptions): Hono {
  const relay = new Hono();

  relay.use("*", async (context, next) => {
    const host = context.req.header("host") ?? "";
    const origin = context.req.header("origin");
    const site = context.req.header("sec-fetch-site");
    const ownHost = authorities().includes(host);
    const ownOrigin = origin === undefined || origin === `http://${host}`;
    if (!ownHost || !ownOrigin || site === "cross-site" || site === "same-site")
      return context.json({ detail: "Open Skyfall on its own address." }, 403);
    return next();
  });

  async function forward(context: Context): Promise<Response> {
    const incoming = new URL(context.req.url);
    const target = new URL(serverUrl);
    const path = incoming.pathname.slice("/rua".length);
    target.pathname = `${target.pathname.replace(/\/+$/, "")}${path}`;
    target.search = incoming.search;
    const headers = new Headers();
    for (const name of FORWARDED_HEADERS) {
      const value = context.req.header(name);
      if (value !== undefined) headers.set(name, value);
    }
    if (token !== undefined) headers.set("Authorization", `Bearer ${token}`);
    try {
      return await proxy(target, {
        raw: context.req.raw,
        headers,
        redirect: token === undefined ? "manual" : "error",
      });
    } catch {
      return context.json({ detail: "The RUA server did not answer." }, 502);
    }
  }

  relay.get("/rua/events", forward);
  relay.get("/rua/instance", forward);
  relay.get("/rua/state", forward);
  relay.post("/rua/commands", forward);
  relay.post("/rua/operations/:id/completion", forward);
  relay.post("/rua/pose_previews", forward);
  relay.post("/rua/job-runs", forward);
  relay.get("/rua/job-runs/:id", forward);
  relay.get("/rua/job-runs/:id/completion", forward);
  relay.post("/rua/job-runs/:id/cancel", forward);
  relay.get("/rua/cameras", forward);
  relay.get("/rua/cameras/:name", forward);
  relay.get("/rua/model/*", forward);
  relay.get("/rua/media/access-token", forward);
  relay.post("/rua/media/phone-invites", forward);
  relay.all("/rua/*", (context) =>
    context.json({ detail: "Skyfall does not forward this route." }, 404),
  );
  return relay;
}

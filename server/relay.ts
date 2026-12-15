import { timingSafeEqual } from "node:crypto";
import { type Context, Hono } from "hono";
import { getCookie, setCookie } from "hono/cookie";
import { proxy } from "hono/proxy";

export interface RelayOptions {
  /** The RUA server, or a controller URL behind a gateway. May carry a path prefix. */
  serverUrl: URL;
  /** Kept here so the page, and the agent looking at it, never sees it. */
  token?: string | undefined;
  /** Opens the site. Only the link printed at startup carries it. */
  key?: string | undefined;
  /** The `host:port` values this site is opened on. */
  authorities: () => readonly string[];
}

const FORWARDED_HEADERS = ["accept", "content-type", "last-event-id"];
/** The page sends no others. Approving a recovery needs a person at the arm. */
const COMMAND_KINDS = ["stop", "enable", "disable", "clear_fault"];
const KEY_COOKIE = "skyfall_key";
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

function isKey(value: string | undefined, key: string): boolean {
  const given = Buffer.from(value ?? "");
  const expected = Buffer.from(key);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/**
 * Forwards the few RUA routes the page uses.
 *
 * ROBOT-SAFETY: Anything that reaches these routes can move an arm. Any website
 * open in the same browser can send requests to a local port, so requests must
 * come from this site's own address and origin. Other programs and people on
 * this computer can send any header they like, so they need the key as well.
 */
export function createRelay({
  serverUrl,
  token,
  key,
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

  if (key !== undefined)
    relay.use("*", async (context, next) => {
      if (context.req.path === "/" && isKey(context.req.query("key"), key)) {
        // The redirect takes the key out of the address bar, where an agent
        // watching the screen would see it.
        setCookie(context, KEY_COOKIE, key, {
          httpOnly: true,
          sameSite: "Strict",
        });
        return context.redirect("/");
      }
      if (!isKey(getCookie(context, KEY_COOKIE), key)) {
        const detail = "Open the link that Skyfall printed when it started.";
        return context.req.path.startsWith("/rua/")
          ? context.json({ detail }, 401)
          : context.text(detail, 401);
      }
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
  relay.post("/rua/commands", async (context) => {
    const body = await context.req.raw
      .clone()
      .json()
      .catch(() => null);
    if (!COMMAND_KINDS.includes(body?.command?.kind))
      return context.json(
        { detail: "Skyfall does not send this command." },
        403,
      );
    return forward(context);
  });
  relay.post("/rua/operations/:id/completion", forward);
  relay.post("/rua/pose_previews", forward);
  relay.post("/rua/job-runs", forward);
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

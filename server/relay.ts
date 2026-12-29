import { timingSafeEqual } from "node:crypto";
import { clientVersion } from "hebbian-rua";
import { type Context, Hono } from "hono";
import { getCookie, setCookie } from "hono/cookie";
import { proxy } from "hono/proxy";

export interface RelayOptions {
  /** The robot's own URL at the RUA API, such as `…/v1/robots/{id}`. */
  robotUrl: URL;
  /** Kept here so the page, and the agent looking at it, never sees it. */
  token?: (() => Promise<string>) | undefined;
  /** Opens the site. Only the link printed at startup carries it. */
  key?: string | undefined;
  /** The `host:port` values this site is opened on. */
  authorities: () => readonly string[];
}

const FORWARDED_HEADERS = [
  "accept",
  "content-type",
  "last-event-id",
  "x-rua-connection",
  "x-rua-client-version",
  "traceparent",
  "tracestate",
  "x-rua-run-cursor",
];
/** The page sends no others. Approving a recovery needs a person at the arm. */
const COMMAND_KINDS = ["stop", "enable", "disable", "clear_fault"];
const KEY_COOKIE = "skyfall_key";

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
  robotUrl,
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

  // The browser talks to localhost. Only the relay measures the remote hop.
  let inFlightTimings = 0;
  async function reportTiming(
    parent: string,
    elapsed: number,
    authorization: string | null,
  ) {
    if (
      inFlightTimings >= 4 ||
      process.env.OTEL_SDK_DISABLED?.toLowerCase() === "true" ||
      process.env.OTEL_TRACES_EXPORTER === "none"
    )
      return;
    inFlightTimings++;
    try {
      const headers = new Headers({
        "x-rua-client-version": clientVersion,
        traceparent: parent,
        "content-type": "application/json",
      });
      if (authorization) headers.set("authorization", authorization);
      const result = await fetch(new URL("/v1/client-timings", robotUrl), {
        method: "POST",
        headers,
        body: JSON.stringify({
          elapsed_ms: Math.min(600000, Math.round(elapsed)),
        }),
        redirect: "error",
        signal: AbortSignal.timeout(2000),
      });
      await result.body?.cancel();
    } catch {
      // A dropped timing must never interrupt controls.
    } finally {
      inFlightTimings--;
    }
  }

  async function forward(context: Context): Promise<Response> {
    const incoming = new URL(context.req.url);
    const target = new URL(robotUrl);
    const path = incoming.pathname.slice("/rua".length);
    target.pathname = `${target.pathname.replace(/\/+$/, "")}${path}`;
    target.search = incoming.search;
    const headers = new Headers({ "x-rua-client-version": clientVersion });
    for (const name of FORWARDED_HEADERS) {
      const value = context.req.header(name);
      if (value !== undefined) headers.set(name, value);
    }
    if (token !== undefined) {
      try {
        headers.set("Authorization", `Bearer ${await token()}`);
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        return context.json({ detail }, 502);
      }
    }
    try {
      const started = performance.now();
      const response = await proxy(target, {
        raw: context.req.raw,
        headers,
        redirect: token === undefined ? "manual" : "error",
      });
      const parent = response.headers.get("x-rua-timing-parent");
      if (parent && /^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/.test(parent)) {
        response.headers.delete("x-rua-timing-parent");
        void reportTiming(
          parent,
          performance.now() - started,
          headers.get("authorization"),
        );
      }
      return response;
    } catch {
      return context.json({ detail: "The RUA server did not answer." }, 502);
    }
  }

  relay.get("/rua/events", forward);
  relay.post("/rua/session/connect", forward);
  relay.post("/rua/session/disconnect", forward);
  relay.get("/rua/session/connections/:id/live", forward);
  relay.post("/rua/job-runs/:id/input", forward);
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
  relay.post("/rua/job-runs", forward);
  relay.get("/rua/job-runs/:id/completion", forward);
  relay.post("/rua/job-runs/:id/cancel", forward);
  relay.get("/rua/cameras", forward);
  relay.get("/rua/cameras/:name", forward);
  relay.get("/rua/model/*", forward);
  relay.get("/rua/media/access-token", forward);
  relay.post("/rua/media/camera-invites", forward);
  relay.all("/rua/*", (context) =>
    context.json({ detail: "Skyfall does not forward this route." }, 404),
  );
  return relay;
}

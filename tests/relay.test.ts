import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { text } from "node:stream/consumers";
import { clientVersion } from "hebbian-rua";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { createRelay } from "../server/relay.js";

const HOST = "127.0.0.1:8795";
const STOP = JSON.stringify({
  control_group: "left",
  command: { kind: "stop" },
});
let robot: Server;
let received: Pick<IncomingMessage, "method" | "url" | "headers">[] = [];
let bodies: string[] = [];
let robotUrl: URL;

beforeAll(async () => {
  robot = createServer(async (request, response) => {
    received.push(request);
    bodies.push(await text(request));
    if (request.url?.endsWith("/instance"))
      response.setHeader(
        "x-rua-timing-parent",
        "00-1234567890abcdef1234567890abcdef-0123456789abcdef-01",
      );
    response.setHeader("content-type", "application/json").end('{"ok":true}');
  });
  await new Promise<void>((resolve) => robot.listen(0, "127.0.0.1", resolve));
  const { port } = robot.address() as AddressInfo;
  robotUrl = new URL(`http://127.0.0.1:${port}/v1/robots/one`);
});
afterAll(() => robot.close());
beforeEach(() => {
  received = [];
  bodies = [];
});

function ask(
  path: string,
  init: RequestInit & { headers?: Record<string, string> } = {},
  token?: string,
  key?: string,
) {
  const relay = createRelay({
    robotUrl,
    token: token === undefined ? undefined : async () => token,
    key,
    authorities: () => [HOST],
  });
  return relay.request(`http://${HOST}${path}`, {
    ...init,
    headers: { host: HOST, ...init.headers },
  });
}

test("passes the page's own command on, with the token added", async () => {
  const response = await ask(
    "/rua/commands",
    { method: "POST", body: STOP, headers: { origin: `http://${HOST}` } },
    "secret",
  );
  expect(response.status).toBe(200);
  expect(received).toHaveLength(1);
  expect(received[0]?.url).toBe("/v1/robots/one/commands");
  expect(received[0]?.headers.authorization).toBe("Bearer secret");
  expect(received[0]?.headers["x-rua-client-version"]).toBe(clientVersion);
});

test.each([
  ["another website", { origin: "https://evil.example" }],
  ["another local site", { origin: "http://127.0.0.1:3000" }],
  [
    "a cross-site page that hides its origin",
    { "sec-fetch-site": "cross-site" },
  ],
  ["a name rebound to this computer", { host: "evil.example:8795" }],
])("refuses a command from %s", async (_, headers) => {
  const response = await ask("/rua/commands", {
    method: "POST",
    body: STOP,
    headers: headers as Record<string, string>,
  });
  expect(response.status).toBe(403);
  expect(received).toHaveLength(0);
});

test("forwards only the routes the page needs", async () => {
  expect((await ask("/rua/model/left/robot.urdf")).status).toBe(200);
  expect((await ask("/rua/recordings")).status).toBe(404);
  expect((await ask("/rua/cameras", { method: "POST" })).status).toBe(404);
  expect(received.map(({ url }) => url)).toEqual([
    "/v1/robots/one/model/left/robot.urdf",
  ]);
});

test("says so when the robot server is away", async () => {
  const relay = createRelay({
    robotUrl: new URL("http://127.0.0.1:1"),
    authorities: () => [HOST],
  });
  const response = await relay.request(`http://${HOST}/rua/cameras`, {
    headers: { host: HOST },
  });
  expect(response.status).toBe(502);
});

test("sends nothing without a token when the sign-in has ended", async () => {
  const relay = createRelay({
    robotUrl,
    token: () => Promise.reject(new Error("Run: rua auth login")),
    authorities: () => [HOST],
  });
  const response = await relay.request(`http://${HOST}/rua/cameras`, {
    headers: { host: HOST },
  });
  expect(response.status).toBe(502);
  expect(await response.json()).toEqual({ detail: "Run: rua auth login" });
  expect(received).toHaveLength(0);
});

test("passes a command on unchanged", async () => {
  await ask("/rua/commands", { method: "POST", body: STOP });
  expect(bodies).toEqual([STOP]);
});

test("never approves a recovery, which needs a person at the arm", async () => {
  const body = JSON.stringify({ command: { kind: "approve_recovery" } });
  const response = await ask("/rua/commands", { method: "POST", body });
  expect(response.status).toBe(403);
  expect(received).toHaveLength(0);
});

test("the printed link opens the site, and nothing else does", async () => {
  const open = (path: string, cookie = "") =>
    ask(path, { headers: { cookie } }, undefined, "the-key");
  expect((await open("/rua/events")).status).toBe(401);
  expect((await open("/rua/events", "skyfall_key=wrong")).status).toBe(401);
  expect((await open("/?key=wrong")).status).toBe(401);
  expect(received).toHaveLength(0);

  const opened = await open("/?key=the-key");
  expect(opened.headers.get("location")).toBe("/");
  const cookie = opened.headers.get("set-cookie") ?? "";
  expect(cookie).toMatch(/HttpOnly.*SameSite=Strict/);
  const response = await open("/rua/events", cookie.split(";")[0]);
  expect(response.status).toBe(200);
  expect(received[0]?.headers.cookie).toBeUndefined();
});

test("the relay reports the remote hop once when the server requests timing", async () => {
  const response = await ask("/rua/instance", {}, "test-token");
  expect(response.status).toBe(200);
  expect(response.headers.has("x-rua-timing-parent")).toBe(false);
  await vi.waitFor(() => expect(bodies).toHaveLength(2));
  expect(received[1]?.url).toBe("/v1/client-timings");
  expect(received[1]?.headers.authorization).toBe("Bearer test-token");
  expect(JSON.parse(bodies[1] ?? "")).toEqual({
    elapsed_ms: expect.any(Number),
  });
});

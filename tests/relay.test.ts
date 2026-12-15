import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import { createRelay, parseServerUrl } from "../server/relay.js";

const HOST = "127.0.0.1:8795";
let robot: Server;
let received: Pick<IncomingMessage, "method" | "url" | "headers">[] = [];
let serverUrl: URL;

beforeAll(async () => {
  robot = createServer((request, response) => {
    received.push(request);
    response.setHeader("content-type", "application/json").end('{"ok":true}');
  });
  await new Promise<void>((resolve) => robot.listen(0, "127.0.0.1", resolve));
  const { port } = robot.address() as AddressInfo;
  serverUrl = new URL(`http://127.0.0.1:${port}/controllers/one/`);
});
afterAll(() => robot.close());
beforeEach(() => {
  received = [];
});

function ask(
  path: string,
  init: RequestInit & { headers?: Record<string, string> } = {},
  token?: string,
) {
  const relay = createRelay({ serverUrl, token, authorities: () => [HOST] });
  return relay.request(`http://${HOST}${path}`, {
    ...init,
    headers: { host: HOST, ...init.headers },
  });
}

test("passes the page's own command on, with the token added", async () => {
  const response = await ask(
    "/rua/commands",
    { method: "POST", body: "{}", headers: { origin: `http://${HOST}` } },
    "secret",
  );
  expect(response.status).toBe(200);
  expect(received).toHaveLength(1);
  expect(received[0]?.url).toBe("/controllers/one/commands");
  expect(received[0]?.headers.authorization).toBe("Bearer secret");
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
    body: "{}",
    headers: headers as Record<string, string>,
  });
  expect(response.status).toBe(403);
  expect(received).toHaveLength(0);
});

test("forwards only the routes the page needs", async () => {
  expect((await ask("/rua/model/left/robot.urdf")).status).toBe(200);
  expect((await ask("/rua/recordings")).status).toBe(404);
  expect((await ask("/rua/state", { method: "POST" })).status).toBe(404);
  expect(received.map(({ url }) => url)).toEqual([
    "/controllers/one/model/left/robot.urdf",
  ]);
});

test("says so when the robot server is away", async () => {
  const relay = createRelay({
    serverUrl: new URL("http://127.0.0.1:1"),
    authorities: () => [HOST],
  });
  const response = await relay.request(`http://${HOST}/rua/state`, {
    headers: { host: HOST },
  });
  expect(response.status).toBe(502);
});

test("never sends a token in the clear to another computer", () => {
  expect(() => parseServerUrl("http://robot.example", "secret")).toThrow(
    /https/,
  );
  expect(parseServerUrl("https://robot.example", "secret").host).toBe(
    "robot.example",
  );
  expect(parseServerUrl("http://localhost:8792", "secret").port).toBe("8792");
});

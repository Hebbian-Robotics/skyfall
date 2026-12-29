import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { connect } from "../server/robot.js";
import { savedSignIn } from "../server/sign-in.js";

const FIRST = "11111111-1111-4111-8111-111111111111";
const SECOND = "22222222-2222-4222-8222-222222222222";
const robot = (id: string, alias: string) => ({
  id,
  alias,
  control_groups: [],
  can_control: true,
  readiness: "ready",
  reservation: "available",
  workspace_id: "bench",
});

let api: Server;
let apiUrl: string;
let robots = [robot(FIRST, "picker")];
let wantsToken = false;

beforeEach(async () => {
  robots = [robot(FIRST, "picker")];
  wantsToken = false;
  api = createServer((request, response) => {
    response.setHeader("content-type", "application/json");
    if (wantsToken && request.headers.authorization !== "Bearer mine")
      response.writeHead(401).end('{"detail":"Sign in."}');
    else response.end(JSON.stringify(robots));
  });
  await new Promise<void>((resolve) => api.listen(0, "127.0.0.1", resolve));
  const { port } = api.address() as AddressInfo;
  apiUrl = `http://127.0.0.1:${port}`;
});
afterEach(() => {
  api.close();
  vi.useRealTimers();
});

test("takes the only robot, and asks which when there are more", async () => {
  expect((await connect(apiUrl)).robotUrl.pathname).toBe(`/v1/robots/${FIRST}`);
  robots.push(robot(SECOND, "sorter"));
  await expect(connect(apiUrl)).rejects.toThrow(/picker.*sorter/);
  const { robotUrl } = await connect(apiUrl, { robot: "sorter" });
  expect(robotUrl.pathname).toBe(`/v1/robots/${SECOND}`);
});

test("uses the saved sign-in only when the server asks for one", async () => {
  const signIn = vi.fn(() => async () => "mine");
  expect((await connect(apiUrl, { signIn })).token).toBeUndefined();
  expect(signIn).not.toHaveBeenCalled();
  wantsToken = true;
  const { token } = await connect(apiUrl, { signIn });
  expect(await token?.()).toBe("mine");
});

test.each([
  ["http://robot.example", /https/],
  ["https://robot.example/v1/robots/one", /RUA_ROBOT/],
  ["robot.example", /https/],
])("never signs in to %s", async (address, message) => {
  const signIn = vi.fn(() => async () => "mine");
  await expect(connect(address, { signIn })).rejects.toThrow(message);
  expect(signIn).not.toHaveBeenCalled();
});

test("keeps a working token in use while the next one loads", async () => {
  const folder = await mkdtemp(join(tmpdir(), "skyfall-"));
  const command = join(folder, "rua");
  const calls = join(folder, "calls");
  const now = Math.floor(Date.now() / 1000);
  // Prints token 1, then 2, each lasting an hour from the last.
  await writeFile(
    command,
    `#!/bin/sh
echo "$@" >> '${calls}'
n=$(wc -l < '${calls}')
echo "{\\"access_token\\":\\"token-$((n))\\",\\"expires_at\\":$((${now} + 3600 * n))}"
`,
  );
  await chmod(command, 0o755);
  const asked = async () => (await readFile(calls, "utf8")).trim().split("\n");
  try {
    const token = savedSignIn("https://robot.example", command);
    expect(await Promise.all([token(), token()])).toEqual([
      "token-1",
      "token-1",
    ]);
    expect(await asked()).toEqual([
      "auth token --api-url https://robot.example",
    ]);

    vi.useFakeTimers({ toFake: ["Date"], now: (now + 3600 - 30) * 1000 });
    expect(await token()).toBe("token-1");
    await vi.waitFor(async () => expect(await token()).toBe("token-2"));
    expect(await asked()).toHaveLength(2);
  } finally {
    await rm(folder, { recursive: true });
  }
});

test("says how to sign in when the RUA command cannot", async () => {
  const token = savedSignIn("https://robot.example", "/no/such/rua");
  await expect(token()).rejects.toThrow("rua auth login");
});

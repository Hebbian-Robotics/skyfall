import {
  createRuaApi,
  parseRobotSelection,
  type RobotSchemaType,
  RuaHttpError,
} from "hebbian-rua";
import { savedSignIn } from "./sign-in.js";

const LOOPBACK_NAMES = ["127.0.0.1", "localhost", "[::1]"];
const RETRY_MILLISECONDS = 500;

export interface Connection {
  robot: RobotSchemaType;
  /** Where this robot's own routes live. */
  robotUrl: URL;
  /** Kept in the relay, so the page and the agent looking at it never see it. */
  token?: (() => Promise<string>) | undefined;
}

function parseApiUrl(value: string): URL {
  const url = URL.parse(value);
  const loopback =
    url?.protocol === "http:" && LOOPBACK_NAMES.includes(url.hostname);
  if (!url || (url.protocol !== "https:" && !loopback))
    throw new Error(
      "RUA_API_URL must be an https address, or a server on this machine.",
    );
  if (url.href !== `${url.origin}/`)
    throw new Error(
      "RUA_API_URL must be an address without a path. Choose the robot with RUA_ROBOT.",
    );
  return url;
}

/** Finds the robot by ID, alias or location, or takes the only one there is. */
export async function connect(
  address: string,
  options: {
    robot?: string | undefined;
    token?: string | undefined;
    signIn?: (apiUrl: string) => () => Promise<string>;
  } = {},
): Promise<Connection> {
  const { robot: wanted, token: fixed, signIn = savedSignIn } = options;
  const apiUrl = parseApiUrl(address);
  const local = apiUrl.protocol === "http:";
  let token = fixed === undefined ? undefined : async () => fixed;
  if (!token && !local) token = signIn(apiUrl.origin);

  for (let waiting = false; ; ) {
    const api = createRuaApi(
      apiUrl.origin,
      token ? { bearerToken: token } : {},
    );
    try {
      const robot = await api.findRobot(parseRobotSelection(wanted));
      return { robot, robotUrl: new URL(api.robotUrl(robot.id)), token };
    } catch (error) {
      if (!token && error instanceof RuaHttpError && error.status === 401) {
        token = signIn(apiUrl.origin);
        continue;
      }
      // The SDK passes on fetch's TypeError when nothing answers.
      if (!local || !(error instanceof TypeError)) throw error;
      if (!waiting) console.log(`Waiting for RUA at ${apiUrl.origin}`);
      waiting = true;
      await new Promise((resolve) => setTimeout(resolve, RETRY_MILLISECONDS));
    }
  }
}

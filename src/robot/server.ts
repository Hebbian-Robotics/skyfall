import { clientVersion, createRuaHttpClient } from "hebbian-rua";

export interface RobotEndpoint {
  serverUrl: string;
  bearerToken?: () => Promise<string>;
}

// ROBOT-SAFETY: One page owns one connection. Never retarget pending commands.
export let endpoint: RobotEndpoint;
export function configureRobot(robot: RobotEndpoint) {
  if (endpoint) throw new Error("Reload before choosing another robot.");
  endpoint = Object.freeze({ ...robot });
}

export async function cameraClient() {
  const bearerToken = await endpoint.bearerToken?.();
  return createRuaHttpClient({
    serverUrl: endpoint.serverUrl,
    ...(bearerToken && { bearerToken }),
    telemetry: !endpoint.bearerToken,
  });
}

export async function robotHeaders() {
  const headers = new Headers({ "X-Rua-Client-Version": clientVersion });
  if (endpoint.bearerToken)
    headers.set("Authorization", `Bearer ${await endpoint.bearerToken()}`);
  return headers;
}

export async function modelAsset(
  group: string,
  file: string,
  signal: AbortSignal,
) {
  if (
    !file
      .split("/")
      .every((part) => /^[a-zA-Z0-9_-]+(?:[.][a-zA-Z0-9_-]+)*$/.test(part))
  )
    throw new Error("Invalid model path");
  const response = await fetch(
    `${endpoint.serverUrl}/model/${encodeURIComponent(group)}/${file}`,
    { signal, redirect: "error", headers: await robotHeaders() },
  );
  if (!response.ok) throw new Error("Could not load robot model");
  return response;
}

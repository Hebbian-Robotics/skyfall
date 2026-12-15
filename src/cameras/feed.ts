import type { TrackReference } from "@livekit/components-react";

/** One camera: live LiveKit video, or snapshots from the RUA server. */
export type Feed =
  | { kind: "video"; name: string; track: TrackReference }
  | { kind: "snapshots"; name: string };

/** What it takes to watch a LiveKit room. */
export interface RoomGrant {
  server_url: string;
  token: string;
}

/** Opens on a camera that shows the whole scene when the names give one away. */
function overviewFirst(a: Feed, b: Feed): number {
  const isWrist = ({ name }: Feed) => Number(/wrist|gripper|hand/i.test(name));
  return isWrist(a) - isWrist(b) || a.name.localeCompare(b.name);
}

/** One entry per camera name, earlier groups winning, in a fixed order. */
export function arrangeFeeds(groups: readonly (readonly Feed[])[]): Feed[] {
  const byName = new Map<string, Feed>();
  for (const feed of groups.flat())
    if (!byName.has(feed.name)) byName.set(feed.name, feed);
  return [...byName.values()].sort(overviewFirst);
}

export function cameraTitle(name: string): string {
  const words = name
    .replace(/^phone_/, "")
    .replaceAll("_", " ")
    .trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * Reads a room from a server address and token, or from a livekit-cameras
 * viewer link, which carries both after its `#`.
 */
export function readRoomGrant(address: string, token: string): RoomGrant {
  const url = new URL(address.trim());
  const link = new URLSearchParams(url.hash.slice(1));
  const grant = {
    server_url: link.get("url") ?? url.href,
    token: link.get("token") ?? token.trim(),
  };
  if (!/^wss?:$/.test(new URL(grant.server_url).protocol))
    throw new Error("The server address should start with wss://.");
  if (!grant.token) throw new Error("Enter a token for the room.");
  return grant;
}

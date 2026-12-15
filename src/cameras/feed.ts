import type { TrackReference } from "@livekit/components-react";

/**
 * One camera: live LiveKit video, snapshots from the RUA server, or a camera
 * that was here and stopped sending.
 */
export type Feed =
  | { kind: "video"; name: string; track: TrackReference }
  | { kind: "snapshots"; name: string }
  | { kind: "lost"; name: string };

/** What it takes to watch a LiveKit room. */
export interface RoomGrant {
  server_url: string;
  token: string;
}

/** Puts first a camera that shows the whole scene when the names give one away. */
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

/** Adds cameras not seen before at the end, so the others keep their number. */
export function addPlaces(
  places: readonly string[],
  feeds: readonly Feed[],
): readonly string[] {
  const added = feeds
    .map(({ name }) => name)
    .filter((name) => !places.includes(name));
  return added.length > 0 ? [...places, ...added] : places;
}

/** Every camera in its place, with a gap marked where one stopped sending. */
export function fillPlaces(
  places: readonly string[],
  feeds: readonly Feed[],
): Feed[] {
  return places.map(
    (name) =>
      feeds.find((feed) => feed.name === name) ?? { kind: "lost", name },
  );
}

/** The camera to open on. */
export function firstChoice(feeds: readonly Feed[]): Feed | undefined {
  const live = feeds.filter(({ kind }) => kind !== "lost");
  return [...(live.length > 0 ? live : feeds)].sort(overviewFirst)[0];
}

export function cameraTitle(name: string): string {
  const words = name
    .replace(/^phone_/, "")
    .replaceAll("_", " ")
    .trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * Unencrypted addresses are for this computer only, since the token would cross
 * the network in the clear. Same rule as `liveKitServerUrl` in livekit-cameras.
 */
function liveKitServerUrl(value: string): URL {
  const url = new URL(value.trim());
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.protocol !== "wss:" && !(url.protocol === "ws:" && local))
    throw new Error(
      "The server address should start with wss://. Only this computer can use ws://.",
    );
  return url;
}

/**
 * Takes apart a livekit-cameras viewer link, which carries a room's address and
 * token after its `#`. Null for anything else.
 */
export function readViewerLink(text: string): RoomGrant | null {
  const link = new URLSearchParams(URL.parse(text.trim())?.hash.slice(1));
  const server_url = link.get("url");
  const token = link.get("token");
  return server_url && token ? { server_url, token } : null;
}

export function readRoomGrant(address: string, token: string): RoomGrant {
  const server_url = liveKitServerUrl(address).href;
  if (!token.trim()) throw new Error("Enter a token for the room.");
  return { server_url, token: token.trim() };
}

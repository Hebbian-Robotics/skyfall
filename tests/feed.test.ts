import { expect, test } from "vitest";
import {
  addPlaces,
  arrangeFeeds,
  cameraTitle,
  type Feed,
  fillPlaces,
  firstChoice,
  readRoomGrant,
  readViewerLink,
} from "../src/cameras/feed.js";

const snapshots = (name: string): Feed => ({ kind: "snapshots", name });
const video = (name: string) =>
  ({ kind: "video", name, track: {} }) as unknown as Feed;

test("live video replaces the snapshots of the same camera", () => {
  const feeds = arrangeFeeds([
    [video("wrist")],
    [snapshots("wrist"), snapshots("overhead")],
  ]);
  expect(feeds.map(({ kind, name }) => `${name} ${kind}`)).toEqual([
    "overhead snapshots",
    "wrist video",
  ]);
});

test("a wrist camera comes first only when it is alone", () => {
  expect(arrangeFeeds([[snapshots("wrist")]])[0]?.name).toBe("wrist");
  expect(
    arrangeFeeds([[snapshots("left_wrist"), snapshots("table")]])[0]?.name,
  ).toBe("table");
});

test("names cameras in plain words", () => {
  expect(cameraTitle("phone_over_head")).toBe("Over head");
});

test("joins a room from an address and token", () => {
  expect(readRoomGrant(" wss://lab.livekit.cloud ", " abc ")).toEqual({
    server_url: "wss://lab.livekit.cloud/",
    token: "abc",
  });
});

test("takes a livekit-cameras viewer link apart", () => {
  const link = `https://cameras.example/#url=${encodeURIComponent("wss://lab.livekit.cloud")}&token=abc&view=room`;
  expect(readViewerLink(link)).toEqual({
    server_url: "wss://lab.livekit.cloud",
    token: "abc",
  });
  expect(readViewerLink("wss://lab.livekit.cloud")).toBeNull();
  expect(readViewerLink("wss://la")).toBeNull();
});

test("a server on this computer may be unencrypted", () => {
  expect(readRoomGrant("ws://127.0.0.1:7880", "abc").server_url).toBe(
    "ws://127.0.0.1:7880/",
  );
});

test.each([
  ["https://lab.livekit.cloud", "abc", /wss/],
  ["ws://lab.livekit.cloud", "abc", /wss/],
  ["wss://lab.livekit.cloud", " ", /token/],
  ["lab", "abc", /URL/],
])("refuses %s with token %j", (address, token, problem) => {
  expect(() => readRoomGrant(address, token)).toThrow(problem);
});

test("cameras keep their number when one drops out or joins", () => {
  const before = [snapshots("table"), snapshots("left_wrist"), video("wrist")];
  const places = addPlaces([], before);
  const after = [snapshots("door"), snapshots("table"), video("wrist")];
  const feeds = fillPlaces(addPlaces(places, after), after);
  expect(feeds.map(({ name, kind }) => `${name} ${kind}`)).toEqual([
    "table snapshots",
    "left_wrist lost",
    "wrist video",
    "door snapshots",
  ]);
});

test("opens on an overview that still sends", () => {
  const feeds: Feed[] = [
    { kind: "lost", name: "table" },
    snapshots("wrist"),
    snapshots("ceiling"),
  ];
  expect(firstChoice(feeds)?.name).toBe("ceiling");
});

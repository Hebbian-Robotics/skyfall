import { expect, test } from "vitest";
import {
  arrangeFeeds,
  cameraTitle,
  type Feed,
  readRoomGrant,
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

test("joins a room from a livekit-cameras viewer link", () => {
  const link = `https://cameras.example/#url=${encodeURIComponent("wss://lab.livekit.cloud")}&token=abc&view=room`;
  expect(readRoomGrant(link, "")).toEqual({
    server_url: "wss://lab.livekit.cloud",
    token: "abc",
  });
});

test.each([
  ["https://lab.livekit.cloud", "abc", /wss/],
  ["wss://lab.livekit.cloud", " ", /token/],
  ["lab", "abc", /URL/],
])("refuses %s with token %j", (address, token, problem) => {
  expect(() => readRoomGrant(address, token)).toThrow(problem);
});

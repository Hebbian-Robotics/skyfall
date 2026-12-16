import { expect, test } from "vitest";
import {
  addPlaces,
  arrangeFeeds,
  cameraTitle,
  type Feed,
  fillPlaces,
  firstChoice,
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

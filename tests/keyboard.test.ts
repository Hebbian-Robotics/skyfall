// @vitest-environment happy-dom

import { afterEach, expect, test, vi } from "vitest";
import { heldTarget } from "../src/motion/targets.js";
import {
  HeldMovement,
  type KeyRequest,
  keepsDefault,
  readKey,
} from "../src/ui/keyboard.js";
import { armState } from "./arm.js";

const arms = [
  { side: "left", arm: armState(), mode: "move" },
  { side: "right", arm: armState({ arm: "right" }), mode: "turn" },
] as const;

/** Presses a key with the focus in `html`, as the page would see it. */
function press(key: string, init: KeyboardEventInit = {}, html = "<p></p>") {
  document.body.innerHTML = html;
  const target = document.querySelector("[data-focus]") ?? document.body;
  let request: KeyRequest | null = null;
  let kept = true;
  const listener = (event: KeyboardEvent) => {
    request = readKey(event, { arms });
    kept = keepsDefault(event);
  };
  window.addEventListener("keydown", listener, { capture: true, once: true });
  target.dispatchEvent(
    new KeyboardEvent("keydown", { key, bubbles: true, ...init }),
  );
  return { request: request as KeyRequest | null, kept };
}
afterEach(() => {
  document.body.innerHTML = "";
});

const move = (arm: string, direction: string) => ({
  kind: "press",
  arm,
  action: { kind: "move", direction },
});
const turn = (arm: string, direction: string) => ({
  kind: "press",
  arm,
  action: { kind: "turn", direction },
});

test("each arm has its own keys and follows its own switch", () => {
  expect(press("w").request).toEqual(move("left", "forward"));
  expect(press("i").request).toEqual(turn("right", "tilt up"));
  expect(press("z").request).toMatchObject({ arm: "left" });
  expect(press("b").request).toBeNull();
});

test("Shift turns instead of moving", () => {
  expect(press("W", { shiftKey: true }).request).toEqual(
    turn("left", "tilt up"),
  );
});

test("keyboard auto-repeat never submits additional work", () => {
  for (const key of ["w", "z", "x", "1", "=", " "])
    expect(press(key, { repeat: true }).request).toBeNull();
});

test("tap commits once, hold releases once and blur cancels a pending tap", () => {
  vi.useFakeTimers();
  try {
    const held = new HeldMovement();
    const events: string[] = [];
    const down = () =>
      held.press(
        "arm",
        "KeyW",
        { kind: "move", direction: "forward" },
        () => events.push("tap"),
        () => {
          events.push("hold");
          return () => events.push("release");
        },
      );
    down();
    held.release("KeyW");
    down();
    vi.advanceTimersByTime(200);
    held.release("KeyA");
    expect(events).toEqual(["tap", "hold"]);
    held.release("KeyW");
    down();
    held.clear();
    vi.advanceTimersByTime(200);
    held.release("KeyW");
    expect(events).toEqual(["tap", "hold", "release"]);
  } finally {
    vi.useRealTimers();
  }
});

test("browser shortcuts are left alone", () => {
  expect(press("w", { metaKey: true }).request).toBeNull();
  expect(press("w", { ctrlKey: true }).request).toBeNull();
});

test("Space and Escape stop, and Space does not press a button", () => {
  const space = press(" ", {}, "<button data-focus>Open</button>");
  expect(space).toEqual({ request: { kind: "stop" }, kept: false });
  expect(press("Escape").request).toEqual({ kind: "stop" });
});

test.each([
  ["editable text", "<div contenteditable><span data-focus></span></div>"],
  ["a custom text field", "<div role=textbox data-focus></div>"],
  ["a field", "<input data-focus>"],
  ["a list", "<select data-focus></select>"],
  ["a dialog", "<div role=dialog><button data-focus>Join</button></div>"],
])("keys typed in %s move nothing, but Escape still stops", (_, html) => {
  expect(press("w", {}, html).request).toBeNull();
  expect(press(" ", {}, html)).toEqual({ request: null, kept: true });
  expect(press("Escape", {}, html).request).toEqual({ kind: "stop" });
});

test("composing text cannot issue a movement", () => {
  expect(press("w", { isComposing: true }).request).toBeNull();
});

test("holding Enter cannot repeatedly activate a focused button", () => {
  const button = "<button data-focus>Move</button>";
  expect(press("Enter", {}, button).kept).toBe(true);
  expect(press("Enter", { repeat: true }, button).kept).toBe(false);
});

test("rolling between held keys steers one gesture at constant reach", () => {
  const held = new HeldMovement();
  const arm = armState();
  const finish = vi.fn();
  const starts = vi.fn();
  let position = (): number[] => [];
  const pressDirection = (direction: "forward" | "right" | "back") =>
    held.press(
      "arm",
      direction,
      { kind: "move", direction },
      () => {
        throw Error("Unexpected tap");
      },
      (actions) => {
        starts();
        position = () =>
          heldTarget(
            arm,
            { position: [0, 0, 0], quaternion: [0, 0, 0, 1] },
            actions(),
            { millimeters: 10, degrees: 10, gripPercent: 10 },
          ).position;
        return finish;
      },
    );
  pressDirection("forward");
  pressDirection("right");
  expect(position()[0]).toBeCloseTo(0.01 / Math.sqrt(2), 7);
  expect(position()[1]).toBeCloseTo(-0.01 / Math.sqrt(2), 7);
  held.release("right");
  expect(position()).toEqual([0.01, 0, 0]);
  pressDirection("back");
  expect(position()).toEqual([0, 0, 0]);
  held.release("forward");
  expect(position()).toEqual([-0.01, 0, 0]);
  expect(starts).toHaveBeenCalledTimes(1);
  expect(finish).not.toHaveBeenCalled();
  held.release("back");
  expect(finish).toHaveBeenCalledTimes(1);
});

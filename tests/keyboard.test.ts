// @vitest-environment happy-dom
import { afterEach, expect, test } from "vitest";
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

test("only movement keys repeat", () => {
  expect(press("w", { repeat: true }).request).toEqual(move("left", "forward"));
  for (const key of ["z", "x", "1", "=", " "])
    expect(press(key, { repeat: true }).request).toBeNull();
});

test("holds repeat after success and stop after a refusal or release", async () => {
  const held = new HeldMovement();
  let attempts = 0;
  const submit = async () => ++attempts < 2;
  await held.press("up", true, submit);
  expect(attempts).toBe(0);
  await held.press("up", false, submit);
  await held.press("up", true, submit);
  await held.press("up", true, submit);
  expect(attempts).toBe(2);
  await held.press("up", false, submit);
  held.clear();
  await held.press("up", true, submit);
  expect(attempts).toBe(3);
});

test("repeats during a move are discarded and late success cannot restart a released key", async () => {
  const held = new HeldMovement();
  let finish = () => {};
  const pending = held.press(
    "up",
    false,
    () =>
      new Promise<boolean>((resolve) => {
        finish = () => resolve(true);
      }),
  );
  const unexpected = async (): Promise<boolean> => {
    throw new Error("unexpected repeat");
  };
  await held.press("up", true, unexpected);
  held.clear();
  finish();
  await pending;
  await held.press("up", true, unexpected);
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

import type { ArmState } from "hebbian-rua";
import type { Action, Mode } from "../motion/actions.js";
import { directionKeys, gripKeys, keycap, type Side } from "../motion/keys.js";

/** What a key asks for, or null when it is not for Skyfall. */
export type KeyRequest =
  | { kind: "stop" }
  | { kind: "press"; arm: string; action: Action }
  | { kind: "camera"; index: number }
  | { kind: "step size"; change: -1 | 1 };

export interface KeyTargets {
  arms: readonly { side: Side; arm: ArmState; mode: Mode }[];
}

/** Whether a key belongs to a form or dialog and not to the arms. */
function isTyping(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    target.closest(
      'input, textarea, select, dialog, [role=dialog], [role=textbox], [role=combobox], [contenteditable]:not([contenteditable="false"])',
    ) !== null
  );
}

/** Whether the browser should leave this key alone. */
export function keepsDefault(event: KeyboardEvent): boolean {
  if (event.isComposing || isTyping(event.target)) return true;
  // A held Enter would keep clicking the focused movement or power button.
  if (
    event.key === "Enter" &&
    event.repeat &&
    event.target instanceof Element &&
    event.target.closest("button")
  )
    return false;
  return event.key !== " ";
}

export function readKey(
  event: KeyboardEvent,
  { arms }: KeyTargets,
): KeyRequest | null {
  if (event.repeat) return null;
  // ROBOT-SAFETY: Escape stops whatever has focus, and still closes a dialog.
  if (event.key === "Escape") return { kind: "stop" };
  // ROBOT-SAFETY: Keys meant for a form must never move an arm.
  if (event.isComposing || isTyping(event.target)) return null;
  if (event.key === " ") return { kind: "stop" };
  if (event.metaKey || event.ctrlKey || event.altKey) return null;
  const key = keycap(event);
  if (/^[1-9]$/.test(key)) return { kind: "camera", index: Number(key) - 1 };
  if (key === "-" || key === "_") return { kind: "step size", change: -1 };
  if (key === "=" || key === "+") return { kind: "step size", change: 1 };
  for (const { side, arm, mode } of arms) {
    const binding = [
      ...directionKeys(side, event.shiftKey ? "turn" : mode, arm),
      ...gripKeys(side),
    ].find((candidate) => candidate?.key === key);
    if (binding) return { kind: "press", arm: arm.arm, action: binding.action };
  }
  return null;
}

// A short press commits on release. Holding never queues a sequence of jobs.
type DirectionAction = Exclude<Action, { kind: "grip" }>;
interface Gesture {
  keys: Map<string, DirectionAction>;
  timer: ReturnType<typeof setTimeout>;
  start: () => void;
  finish?: () => void;
  tap: () => void;
}

export class HeldMovement {
  #gestures = new Map<string, Gesture>();

  clear() {
    for (const gesture of this.#gestures.values()) {
      clearTimeout(gesture.timer);
      gesture.finish?.();
    }
    this.#gestures.clear();
  }

  release(code: string) {
    for (const [arm, gesture] of this.#gestures) {
      if (!gesture.keys.delete(code) || gesture.keys.size) continue;
      this.#gestures.delete(arm);
      clearTimeout(gesture.timer);
      if (gesture.finish) gesture.finish();
      else gesture.tap();
    }
  }

  press(
    arm: string,
    code: string,
    action: DirectionAction,
    tap: () => void,
    hold: (actions: () => DirectionAction[]) => () => void,
  ) {
    const existing = this.#gestures.get(arm);
    if (existing) {
      if (existing.keys.has(code)) return;
      existing.keys.set(code, action);
      existing.start();
      return;
    }
    const keys = new Map([[code, action]]);
    const start = () => {
      clearTimeout(gesture.timer);
      gesture.finish ??= hold(() => Array.from(keys.values()));
    };
    const gesture: Gesture = {
      keys,
      start,
      timer: setTimeout(start, 120),
      tap,
    };
    this.#gestures.set(arm, gesture);
  }
}

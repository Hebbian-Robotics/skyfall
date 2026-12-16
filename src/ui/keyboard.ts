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
export class HeldMovement {
  #active: { code: string; cancel: () => void; release: () => void } | null =
    null;

  clear() {
    this.#active?.cancel();
    this.#active = null;
  }

  release(code: string) {
    if (this.#active?.code !== code) return;
    const active = this.#active;
    this.#active = null;
    active.release();
  }

  press(code: string, tap: () => void, hold: () => () => void) {
    this.clear();
    let finish: (() => void) | undefined;
    const timer = setTimeout(() => {
      finish = hold();
    }, 120);
    const cancel = () => {
      clearTimeout(timer);
      finish?.();
    };
    this.#active = {
      code,
      cancel,
      release: () => {
        cancel();
        if (!finish) tap();
      },
    };
  }
}

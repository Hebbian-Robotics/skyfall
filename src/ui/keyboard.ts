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
    target instanceof HTMLElement &&
    target.closest("input, textarea, select, [role=dialog]") !== null
  );
}

/** Whether the browser should leave this key alone. */
export function keepsDefault(event: KeyboardEvent): boolean {
  // Space would otherwise press the last clicked button.
  return event.key !== " " || isTyping(event.target);
}

export function readKey(
  event: KeyboardEvent,
  { arms }: KeyTargets,
): KeyRequest | null {
  // ROBOT-SAFETY: A held key is still one press.
  if (event.repeat) return null;
  // ROBOT-SAFETY: Escape stops whatever has focus, and still closes a dialog.
  if (event.key === "Escape") return { kind: "stop" };
  // ROBOT-SAFETY: Keys meant for a form must never move an arm.
  if (isTyping(event.target)) return null;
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

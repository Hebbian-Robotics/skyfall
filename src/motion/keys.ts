import type { ControlGroupState } from "hebbian-rua";
import type { Action, Grip, Mode, Move, Turn } from "./actions.js";
import { canYaw } from "./targets.js";

export type Side = "left" | "right";

/** Two rows of three, laid out like the keyboard and like the chart. */
const DIRECTION_KEYS: Record<Side, readonly string[]> = {
  left: ["Q", "W", "E", "A", "S", "D"],
  right: ["U", "I", "O", "J", "K", "L"],
};
const GRIP_KEYS: Record<Side, readonly string[]> = {
  left: ["Z", "X", "C", "V"],
  right: ["N", "M", ",", "."],
};
const MOVES: readonly Move[] = [
  "up",
  "forward",
  "down",
  "left",
  "back",
  "right",
];
const TURNS: readonly Turn[] = [
  "roll left",
  "tilt up",
  "roll right",
  "yaw left",
  "tilt down",
  "yaw right",
];
const GRIPS: readonly { change: Grip; label: string }[] = [
  { change: "close", label: "Close" },
  { change: "narrower", label: "Narrower" },
  { change: "wider", label: "Wider" },
  { change: "open", label: "Open" },
];

export interface KeyBinding {
  key: string;
  label: string;
  action: Action;
}

/** Null leaves a gap, where this arm has no such turn. */
export function directionKeys(
  side: Side,
  mode: Mode,
  arm: Pick<ControlGroupState, "measured_joints">,
): (KeyBinding | null)[] {
  return DIRECTION_KEYS[side].map((key, index) => {
    if (mode === "move") {
      const direction = MOVES[index];
      return direction
        ? { key, label: direction, action: { kind: "move", direction } }
        : null;
    }
    const direction = TURNS[index];
    if (!direction || (direction.startsWith("yaw") && !canYaw(arm)))
      return null;
    return { key, label: direction, action: { kind: "turn", direction } };
  });
}

export function gripKeys(side: Side, percent?: number): KeyBinding[] {
  return GRIPS.map(({ change, label }, index) => ({
    key: GRIP_KEYS[side][index] ?? "",
    label:
      percent !== undefined && (change === "narrower" || change === "wider")
        ? `${change === "wider" ? "+" : "−"}${percent}%`
        : label,
    action: { kind: "grip", change },
  }));
}

export function moveKey(side: Side, direction: Move): string {
  return DIRECTION_KEYS[side][MOVES.indexOf(direction)] ?? "";
}

/** The letter on the keycap, whatever Shift does to it. */
export function keycap(event: Pick<KeyboardEvent, "key">): string {
  if (event.key === "<") return ",";
  if (event.key === ">") return ".";
  return event.key.length === 1 ? event.key.toUpperCase() : event.key;
}

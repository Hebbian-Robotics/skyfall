import type { ArmState } from "hebbian-rua";
import type { Side } from "../motion/keys.js";
import { swingCenter } from "../motion/targets.js";

/** Puts arms on the side they stand on. +Y is the robot's left. */
export function chooseArms(
  arms: readonly ArmState[],
  chosen: Partial<Record<Side, string>>,
): Partial<Record<Side, ArmState>> {
  const byPosition = [...arms].sort(
    (a, b) => swingCenter(b)[1] - swingCenter(a)[1],
  );
  const named = (side: Side) =>
    arms.find(({ arm }) => arm === chosen[side]) ??
    arms.find(({ arm }) => arm.toLowerCase() === side);
  if (byPosition.length < 2) {
    const only = byPosition[0];
    return only ? { left: only } : {};
  }
  const left = named("left");
  const right = named("right");
  const rest = byPosition.filter((arm) => arm !== left && arm !== right);
  const pair: Partial<Record<Side, ArmState>> = {};
  pair.left = left ?? rest.shift() ?? byPosition[0];
  pair.right = right ?? rest.pop() ?? byPosition.at(-1);
  return pair;
}

export function armTitle(name: string): string {
  const words = name.replaceAll(/[_-]+/g, " ").trim();
  const title = words.charAt(0).toUpperCase() + words.slice(1);
  return /^(left|right)$/i.test(words) ? `${title} arm` : title;
}

/** What keeps this arm from moving, if anything. */
export function armProblem(arm: ArmState): string | null {
  if (arm.mode === "disconnected")
    return "Disconnected. Check the arm's power and cable.";
  const approval = arm.interlocks.some(
    ({ kind }) => kind === "recovery_approval_required",
  );
  if (approval)
    return "A person must check and support this arm, then approve recovery with the rua CLI.";
  if (arm.fault) return arm.fault;
  if (arm.mode === "faulted") return "The arm reported a fault.";
  if (arm.recovery_issue) return arm.recovery_issue.detail;
  if (arm.interlocks.length > 0)
    return "The server is holding this arm until it reconnects.";
  return null;
}

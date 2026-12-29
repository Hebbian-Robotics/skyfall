import type { ControlGroupState } from "hebbian-rua";
import type { Side } from "../motion/keys.js";
import { swingCenter } from "../motion/targets.js";

/** Puts arms on the side they stand on. +Y is the robot's left. */
export function chooseArms(
  arms: readonly ControlGroupState[],
  chosen: Partial<Record<Side, string>>,
): Partial<Record<Side, ControlGroupState>> {
  const byPosition = [...arms].sort(
    (a, b) => swingCenter(b)[1] - swingCenter(a)[1],
  );
  const named = (side: Side) =>
    arms.find(({ control_group }) => control_group === chosen[side]) ??
    arms.find(({ control_group }) => control_group.toLowerCase() === side);
  if (byPosition.length < 2) {
    const only = byPosition[0];
    return only ? { left: only } : {};
  }
  const left = named("left");
  const right = named("right");
  const rest = byPosition.filter((arm) => arm !== left && arm !== right);
  const pair: Partial<Record<Side, ControlGroupState>> = {};
  pair.left = left ?? rest.shift() ?? byPosition[0];
  pair.right = right ?? rest.pop() ?? byPosition.at(-1);
  return pair;
}

export function armTitle(name: string): string {
  const words = name.replaceAll(/[_-]+/g, " ").trim();
  const title = words.charAt(0).toUpperCase() + words.slice(1);
  return /^(left|right)$/i.test(words) ? `${title} arm` : title;
}

/** Powered and able to hold itself up. Every other mode may let the arm drop. */
export function hasTorque({ mode }: Pick<ControlGroupState, "mode">): boolean {
  return mode === "holding" || mode === "moving";
}

function describeInterlock(
  interlock: ControlGroupState["interlocks"][number],
): string {
  switch (interlock.kind) {
    case "recovery_approval_required":
      return "A person must check and support this arm, then approve recovery with the rua CLI.";
    case "control_group_disconnected":
      return "The server is holding this arm until it reconnects.";
    case "control_ledger_unavailable":
      return "The server cannot record commands, so it refuses movement. Check its disk and log.";
  }
}

/** What keeps this arm from moving, if anything. */
export function armProblem(arm: ControlGroupState): string | null {
  if (arm.mode === "disconnected")
    return "Disconnected, and it may have dropped. Check the arm's power and cable.";
  const approval = arm.interlocks.find(
    ({ kind }) => kind === "recovery_approval_required",
  );
  if (approval) return describeInterlock(approval);
  if (arm.mode === "faulted")
    return `Motors cut out, so the arm may have dropped. ${arm.fault ?? ""}`.trim();
  if (arm.fault) return arm.fault;
  if (arm.recovery_issue) return arm.recovery_issue.detail;
  if (arm.active_trip) return `Protective stop. ${arm.active_trip}`;
  const [interlock] = arm.interlocks;
  return interlock ? describeInterlock(interlock) : null;
}

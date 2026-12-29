import type { ControlGroupState } from "hebbian-rua";
import type { Action, Grip, Move, StepSize, Turn } from "./actions.js";

import {
  aboutAxis,
  along,
  type Quaternion,
  radians,
  rotate,
  toVector,
  UP,
  type Vector,
  wrapAngle,
} from "./geometry.js";

export interface Pose {
  position: Vector;
  quaternion: Quaternion;
}

/** RUA's robot frame: +X forward, +Y left, +Z up. */
export const DIRECTIONS: Record<Move, Vector> = {
  forward: [1, 0, 0],
  back: [-1, 0, 0],
  left: [0, 1, 0],
  right: [0, -1, 0],
  up: [0, 0, 1],
  down: [0, 0, -1],
};

/** An arm needs six joints to hold any heading at any position. */
const FULL_POSE_JOINTS = 6;

export function canYaw(
  arm: Pick<ControlGroupState, "measured_joints">,
): boolean {
  return arm.measured_joints.length >= FULL_POSE_JOINTS;
}

/** The vertical axis the arm swings around, or its base when unreported. */
export function swingCenter(
  arm: Pick<ControlGroupState, "fixed_joint_origins" | "base_pose">,
): Vector {
  return toVector(
    arm.fixed_joint_origins[0]?.origin_meters ??
      arm.base_pose?.position_meters ?? [0, 0, 0],
  );
}

function bearing(from: Vector, to: Vector): number {
  return Math.atan2(to[1] - from[1], to[0] - from[0]);
}

/**
 * The target of one step.
 *
 * WHY: With fewer than six joints the gripper's heading follows the arm as it
 * swings, so holding the old heading is unreachable for any sideways step.
 * Turning the heading by the same swing keeps the tilt and roll instead.
 */
export function moveTarget(
  arm: Pick<
    ControlGroupState,
    "fixed_joint_origins" | "base_pose" | "measured_joints"
  >,
  from: Pose,
  direction: Move | Vector,
  step: StepSize,
): Pose {
  const position = along(
    from.position,
    typeof direction === "string" ? DIRECTIONS[direction] : direction,
    step.millimeters / 1000,
  );
  const center = swingCenter(arm);
  const swing = wrapAngle(
    bearing(center, position) - bearing(center, from.position),
  );
  const following = rotate(aboutAxis(UP, swing), from.quaternion);
  return { position, quaternion: canYaw(arm) ? from.quaternion : following };
}

export function turnTarget(
  arm: Pick<ControlGroupState, "fixed_joint_origins" | "base_pose">,
  from: Pose,
  approach: Vector,
  direction: Turn,
  step: StepSize,
): Pose {
  const angle = radians(step.degrees);
  const heading = bearing(swingCenter(arm), from.position);
  // A positive turn about this axis lifts a gripper pointing down until it
  // points away from the base.
  const tiltAxis: Vector = [Math.sin(heading), -Math.cos(heading), 0];
  const turns: Record<Turn, Quaternion> = {
    "tilt up": aboutAxis(tiltAxis, angle),
    "tilt down": aboutAxis(tiltAxis, -angle),
    // Left and right as seen from behind the gripper, looking where it points.
    "roll left": aboutAxis(approach, -angle),
    "roll right": aboutAxis(approach, angle),
    "yaw left": aboutAxis(UP, angle),
    "yaw right": aboutAxis(UP, -angle),
  };
  return {
    position: from.position,
    quaternion: rotate(turns[direction], from.quaternion),
  };
}

export function gripTarget(
  change: Grip,
  opening: number,
  gripPercent: number,
): number {
  const target = {
    close: 0,
    narrower: opening - gripPercent / 100,
    wider: opening + gripPercent / 100,
    open: 1,
  }[change];
  return Math.min(1, Math.max(0, target));
}

export function heldTarget(
  arm: ControlGroupState,
  from: Pose,
  actions: readonly Exclude<Action, { kind: "grip" }>[],
  step: StepSize,
): Pose {
  let translation: Vector = [0, 0, 0];
  const turns = new Set<Turn>();
  for (const action of actions) {
    if (action.kind === "move")
      translation = along(translation, DIRECTIONS[action.direction], 1);
    else turns.add(action.direction);
  }
  const magnitude = Math.hypot(...translation);
  let pose = magnitude
    ? moveTarget(arm, from, translation, {
        ...step,
        millimeters: step.millimeters / magnitude,
      })
    : from;
  for (const [positive, negative] of [
    ["tilt up", "tilt down"],
    ["roll right", "roll left"],
    ["yaw right", "yaw left"],
  ] as const) {
    if (turns.has(positive) && turns.has(negative)) {
      turns.delete(positive);
      turns.delete(negative);
    }
  }
  for (const direction of turns) {
    pose = turnTarget(
      arm,
      pose,
      toVector(arm.tool?.orientation.approach ?? [0, 0, -1]),
      direction,
      { ...step, degrees: step.degrees / Math.sqrt(turns.size) },
    );
  }
  return pose;
}

/** Keep horizontal steering on its starting plane without exceeding the lead. */
export function holdHeight(
  target: Pose,
  measuredPosition: Vector,
  desiredHeight: number,
  maximumLeadMeters: number,
): Pose {
  const offset: Vector = [
    target.position[0] - measuredPosition[0],
    target.position[1] - measuredPosition[1],
    desiredHeight - measuredPosition[2],
  ];
  const length = Math.hypot(...offset);
  const scale = length > maximumLeadMeters ? maximumLeadMeters / length : 1;
  return {
    ...target,
    position: along(measuredPosition, offset, scale),
  };
}

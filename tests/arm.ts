import type { ControlGroupState, JobRun } from "hebbian-rua";

/** A still five-joint arm at the origin, its gripper 0.2 m ahead, pointing down. */
export function armState(
  changes: Partial<ControlGroupState> = {},
): ControlGroupState {
  return {
    control_group: "left",
    mode: "holding",
    controller: "ik",
    revision: 7,
    base_pose: { position_meters: [0, 0, 0], yaw_radians: 0 },
    fixed_joint_origins: [
      { joint: "shoulder_pan", origin_meters: [0, 0, 0.06] },
    ],
    interlocks: [],
    fault: null,
    active_trip: null,
    recovery_issue: null,
    sampled_unix_nano: "1",
    measured_joints: [0, 0, 0, 0, 0],
    gripper_opening: 0.5,
    tool: {
      position: [0.2, 0, 0.1],
      quaternion: [1, 0, 0, 0],
      orientation: { approach: [0, 0, -1] },
      model_points: [],
    },
    ...changes,
  } as unknown as ControlGroupState;
}

/** A job of one command, ended at `position`. `stopped` ends the whole job early. */
export function finishedRun({
  outcome = "completed",
  position = [0.2, 0, 0.125],
  quaternion = [1, 0, 0, 0],
  command = { kind: "move" },
  gripper = null,
  stopped = null,
}: {
  outcome?: string;
  position?: number[];
  quaternion?: number[];
  command?: object;
  gripper?: object | null;
  stopped?: string | null;
} = {}): JobRun {
  return {
    phase:
      stopped === null
        ? { state: "completed" }
        : {
            state: "stopped",
            failure: { stage: "execution", step: 0, detail: stopped },
          },
    steps: [
      [
        {
          control_group: "left",
          record: {
            command,
            phase: {
              kind: "finished",
              completion: { outcome, detail: null, gripper },
              achieved: { position, quaternion },
            },
          },
        },
      ],
    ],
  } as unknown as JobRun;
}

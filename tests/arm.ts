import type { ArmState } from "hebbian-rua";

/** A still five-joint arm at the origin, its gripper 0.2 m ahead, pointing down. */
export function armState(changes: Partial<ArmState> = {}): ArmState {
  return {
    arm: "left",
    mode: "holding",
    controller: "ik",
    revision: 7,
    base_pose: { position_meters: [0, 0, 0], yaw_radians: 0 },
    fixed_joint_origins: [
      { joint: "shoulder_pan", origin_meters: [0, 0, 0.06] },
    ],
    measured_joints: [0, 0, 0, 0, 0],
    gripper_opening: 0.5,
    tool: {
      position: [0.2, 0, 0.1],
      quaternion: [1, 0, 0, 0],
      orientation: { approach: [0, 0, -1] },
      model_points: [],
    },
    ...changes,
  } as unknown as ArmState;
}

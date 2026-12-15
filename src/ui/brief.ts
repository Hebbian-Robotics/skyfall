import type { ArmState } from "hebbian-rua";
import { STEP_SIZES } from "../motion/actions.js";
import { directionKeys, gripKeys, type Side } from "../motion/keys.js";
import { armTitle } from "../robot/arms.js";

/** What an agent needs to know before its first press, to paste into its chat. */
export function agentBrief(arms: Partial<Record<Side, ArmState>>): string {
  const lines = [
    "You are driving a robot through the Skyfall page in the browser. Watch the cameras and press keys to reach the goal I give you.",
    "",
    "How it works",
    "- One press is one step. Press a key once, then wait for that arm to say Ready before its next press. Presses while it says Moving are ignored.",
    "- Forward, back, left and right are the robot's directions, as drawn around each gripper in the robot view. A camera may show them turned or mirrored, so make one small step and see which way the gripper goes.",
    "- After each step, read the line under that arm's keys. It says whether the step arrived, stopped short or was out of reach.",
    "",
    "Keys",
  ];
  for (const side of ["left", "right"] as const) {
    const arm = arms[side];
    if (!arm) continue;
    const list = (keys: ReturnType<typeof directionKeys>) =>
      keys
        .filter((key) => key !== null)
        .map(({ key, label }) => `${key} ${label.toLowerCase()}`)
        .join(", ");
    lines.push(
      `- ${armTitle(arm.arm)}, move: ${list(directionKeys(side, "move", arm))}`,
      `- ${armTitle(arm.arm)}, turn while holding Shift: ${list(directionKeys(side, "turn", arm))}`,
    );
    if (arm.gripper_opening !== null)
      lines.push(`- ${armTitle(arm.arm)}, grip: ${list(gripKeys(side))}`);
  }
  const sizes = STEP_SIZES.map(({ millimeters }) => millimeters).join(", ");
  lines.push(
    `- Step size: - for smaller and = for larger (${sizes} mm)`,
    "- Cameras: 1, 2, 3 and so on show that camera large",
    "- Stop everything: Space or Escape",
    "",
    "Good habits",
    "- Use large steps to get close and 5 or 10 mm steps near objects.",
    "- Look through the wrist camera to line up, and check its height in the arm panel before going down.",
    "- If the jaws stop before they close, they are probably holding something. Lift a little and check the camera.",
    "- If anything looks wrong, press Space first, then tell me.",
    "- Leave the motors switch, Clear fault and Turn off here to me.",
  );
  return lines.join("\n");
}

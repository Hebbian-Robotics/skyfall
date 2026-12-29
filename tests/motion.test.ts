import { describe, expect, test } from "vitest";
import { DEFAULT_STEP, STEP_SIZES } from "../src/motion/actions.js";
import { aboutAxis, rotate, toVector, UP } from "../src/motion/geometry.js";
import { directionKeys, gripKeys } from "../src/motion/keys.js";
import {
  gripTarget,
  holdHeight,
  moveTarget,
  type Pose,
  turnTarget,
} from "../src/motion/targets.js";
import { chooseArms } from "../src/robot/arms.js";
import { armState } from "./arm.js";

const STEP = { millimeters: 100, degrees: 90, gripPercent: 10 };
const from: Pose = { position: [0.2, 0, 0.1], quaternion: [1, 0, 0, 0] };
const rounded = (values: readonly number[] | null | undefined) =>
  values?.map((value) => Number(value.toFixed(4)) + 0);

describe("moving", () => {
  test.each([
    ["forward", [0.3, 0, 0.1]],
    ["back", [0.1, 0, 0.1]],
    ["left", [0.2, 0.1, 0.1]],
    ["right", [0.2, -0.1, 0.1]],
    ["up", [0.2, 0, 0.2]],
    ["down", [0.2, 0, 0]],
  ] as const)("%s follows the robot's own directions", (move, position) => {
    const best = moveTarget(armState(), from, move, STEP);
    expect(rounded(best.position)).toEqual(position);
  });

  test("a sideways step turns the gripper with the swinging arm", () => {
    const best = moveTarget(armState(), from, "left", STEP);
    const swing = Math.atan2(0.1, 0.2);
    expect(rounded(best.quaternion)).toEqual(
      rounded(rotate(aboutAxis(UP, swing), from.quaternion)),
    );
  });

  test("an arm with six joints first tries to keep its heading", () => {
    const arm = armState({ measured_joints: [0, 0, 0, 0, 0, 0] });
    const best = moveTarget(arm, from, "left", STEP);
    expect(best.quaternion).toEqual(from.quaternion);
  });
});

test("horizontal steering corrects height drift without exceeding the lead", () => {
  const measured = [0.2, 0, 0.095] as const;
  const target: Pose = {
    position: [0.21, 0, 0.095],
    quaternion: from.quaternion,
  };
  const corrected = holdHeight(target, [...measured], 0.1, 0.01);
  expect(corrected.position[2]).toBeGreaterThan(measured[2]);
  expect(corrected.position[0]).toBeGreaterThan(measured[0]);
  expect(
    Math.hypot(
      ...corrected.position.map(
        (value, index) => value - (measured[index] ?? 0),
      ),
    ),
  ).toBeCloseTo(0.01);
});

test("tilting a gripper that points down up makes it point away", () => {
  const { quaternion } = turnTarget(
    armState(),
    from,
    [0, 0, -1],
    "tilt up",
    STEP,
  );
  // Where the tool's own +Z, from palm to fingertips, ends up.
  const [x, y, z, w] = quaternion ?? [0, 0, 0, 1];
  const pointing = [
    2 * (x * z + w * y),
    2 * (y * z - w * x),
    w * w + z * z - x * x - y * y,
  ];
  expect(rounded(pointing)).toEqual([1, 0, 0]);
});

test("grip steps stay between closed and open", () => {
  expect(gripTarget("narrower", 0.05, 10)).toBe(0);
  expect(gripTarget("wider", 0.95, 10)).toBe(1);
  expect(gripTarget("wider", 0.5, 10)).toBeCloseTo(0.6);
});

test("no key does two things", () => {
  const arm = armState({ measured_joints: [0, 0, 0, 0, 0, 0] });
  for (const mode of ["move", "turn"] as const) {
    const keys = (["left", "right"] as const)
      .flatMap((side) => [...directionKeys(side, mode, arm), ...gripKeys(side)])
      .flatMap((binding) => (binding ? [binding.key] : []));
    expect(new Set([...keys, "-", "=", " ", "1", "2"]).size).toBe(
      keys.length + 5,
    );
  }
});

test("arms get the keys on the side where they stand", () => {
  const at = (arm: string, y: number) =>
    armState({
      control_group: arm,
      fixed_joint_origins: [
        { joint: "pan", origin_meters: toVector([0, y, 0]) },
      ],
    });
  const pair = chooseArms([at("b", -0.2), at("a", 0.2)], {});
  expect([pair.left?.control_group, pair.right?.control_group]).toEqual([
    "a",
    "b",
  ]);
  expect(chooseArms([at("only", -0.2)], {}).left?.control_group).toBe("only");
});

test("the default step sits between finer and coarser ones", () => {
  const sizes = STEP_SIZES.map(({ millimeters }) => millimeters);
  expect(sizes).toEqual([1, 2, 5, 10, 25, 50, 100]);
  expect(STEP_SIZES[DEFAULT_STEP]).toEqual({
    millimeters: 10,
    degrees: 10,
    gripPercent: 10,
  });
  for (const { gripPercent } of STEP_SIZES) {
    expect(gripTarget("narrower", 0.5, gripPercent)).toBeCloseTo(
      0.5 - gripPercent / 100,
    );
    expect(gripKeys("left", gripPercent)[2]?.label).toBe(`+${gripPercent}%`);
  }
});

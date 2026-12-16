import { expect, test } from "vitest";
import { readableDetail } from "../src/motion/readable-detail.js";
import { type Finished, reportFinished } from "../src/motion/report.js";
import { finishedRun } from "./arm.js";

const down = (run: Finished["run"]) =>
  reportFinished({
    action: { kind: "move", direction: "down" },
    step: { millimeters: 25, degrees: 10, gripPercent: 10 },
    run,
    seconds: 0.7,
    target: { position: [0.2, 0, 0.075], quaternion: [1, 0, 0, 0] },
    grip: null,
  });

test("a move that arrived says how close it got", () => {
  expect(down(finishedRun({ position: [0.2, 0, 0.078] }))).toEqual({
    tone: "done",
    text: "Down 25 mm done in 0.7 s. 3 mm off target.",
  });
});

test.each([
  [{ path_limited: { reason: "It would reach the table at 0.02 m" } }],
  [{ pose_limited: { advice: "It would reach the table at 0.02 m" } }],
])("a move the server shortened is a problem, not done: %j", (limit) => {
  // The server calls the command completed and stops only the job around it.
  const run = finishedRun({
    position: [0.2, 0, 0.095],
    command: { kind: "move", ...limit },
    stopped: "A motion was limited before reaching the requested target",
  });
  expect(down(run)).toEqual({
    tone: "problem",
    text: "Down 25 mm was cut short 20 mm from its target. It would reach the table at 20 mm.",
  });
});

test("a move that ends far from its target is a problem", () => {
  expect(down(finishedRun({ position: [0.2, 0, 0.1] }))).toMatchObject({
    tone: "problem",
    text: expect.stringMatching(/25 mm from its target/),
  });
});

test("a completed command in a job that failed is a problem", () => {
  expect(down(finishedRun({ stopped: "The arm did not settle" }))).toEqual({
    tone: "problem",
    text: "Down 25 mm did not finish. The arm did not settle.",
  });
});

const tiltUp = (run: Finished["run"]) =>
  reportFinished({
    action: { kind: "turn", direction: "tilt up" },
    step: { millimeters: 25, degrees: 10, gripPercent: 10 },
    run,
    seconds: 0.7,
    target: {
      position: [0.2, 0, 0.125],
      // 10 degrees about X.
      quaternion: [Math.sin(Math.PI / 36), 0, 0, Math.cos(Math.PI / 36)],
    },
    grip: null,
  });

test("a turn is judged by its angle, not by where the gripper is", () => {
  const turned = (angle: number) =>
    finishedRun({
      quaternion: [
        Math.sin((angle * Math.PI) / 360),
        0,
        0,
        Math.cos((angle * Math.PI) / 360),
      ],
    });
  expect(tiltUp(turned(9))).toEqual({
    tone: "done",
    text: "Tilt up 10° done in 0.7 s. 1° off target.",
  });
  expect(tiltUp(turned(0))).toEqual({
    tone: "problem",
    text: "Tilt up 10° ended 10° from its target. Something may be in the way.",
  });
});

test("a step another command took over is not called stopped", () => {
  expect(down(finishedRun({ outcome: "superseded" }))).toEqual({
    tone: "problem",
    text: "Down 25 mm did not finish. Something else took over this arm.",
  });
});

const grip = (target: number, measured: number, kind: string | null) =>
  reportFinished({
    action: { kind: "grip", change: "narrower" },
    step: { millimeters: 25, degrees: 10, gripPercent: 10 },
    run: finishedRun({
      command: { kind: "gripper" },
      gripper: kind === null ? null : { kind },
    }),
    seconds: 0.4,
    target: null,
    grip: { start: 0.5, target, measured },
  }).text;

test("the server decides whether the jaws got there", () => {
  // Close enough by the numbers, but the jaws met something.
  expect(grip(0.4, 0.42, "stopped_short")).toMatch(/may be holding/);
  expect(grip(0.6, 0.58, "stopped_short")).toMatch(/in their way/);
  expect(grip(0.4, 0.48, "reached")).toMatch(/done/);
  expect(grip(0.4, 0.48, null)).toMatch(/may be holding/);
});

test.each([
  [
    "Joint 3 target 2.1 rad is outside [-1.9, 1.9] rad",
    "Joint 3 target 120.3° is outside [-108.9, 108.9]°",
  ],
  ["joints (rad): [0.1, -0.2]", "joints (°): [5.7, -11.5]"],
  ["Effort limit: [11.680230372253117, 7.35]", "Effort limit: [11.7, 7.35]"],
  ["speed 0.5 rad/s", "speed 28.6°/s"],
  ["0.35 m away, limit 1.2e-3 m", "350 mm away, limit 1.2 mm"],
])("shows %j in the units of the controls", (detail, shown) => {
  expect(readableDetail(detail)).toBe(shown);
});

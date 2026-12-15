import type { ArmState, RobotState } from "hebbian-rua";
import { beforeEach, expect, test, vi } from "vitest";
import type { Action } from "../src/motion/actions.js";
import { Pilot, type PilotClient } from "../src/motion/pilot.js";
import { armState } from "./arm.js";

const STEP = { millimeters: 25, degrees: 10 };
const UP: Action = { kind: "move", direction: "up" };
const CLOSE: Action = { kind: "grip", change: "close" };

type Started = { job: unknown; options: unknown; cancel: () => void };

/** A server that finishes each job only when the test says so. */
function fakeRobot(changes: Partial<ArmState> = {}) {
  const arm = armState(changes);
  const started: Started[] = [];
  const finish: ((outcome?: string) => void)[] = [];
  let reachable = true;
  const stop = vi.fn(async () => ({}));
  const client = {
    getState: () => ({ arms: [arm] }) as unknown as RobotState,
    waitForState: async () => ({}),
    arm: () => ({ stop }),
    previewPoses: async ({ poses }: { poses: { id: string }[] }) => ({
      results: poses.map(({ id }) => ({
        id,
        answer: reachable
          ? {
              status: "answered",
              projection: {
                outcome: {
                  kind: "solved",
                  within_tolerance: true,
                  pose: {
                    joints: [1, 2, 3, 4, 5],
                    quaternion: [1, 0, 0, 0],
                    position_error_meters: 0,
                    orientation_error_radians: 0,
                  },
                },
              },
            }
          : { status: "refused", detail: "Too far." },
      })),
    }),
    startJobExecution: async (
      job: unknown,
      _purpose: string,
      _id: undefined,
      options: unknown,
    ) => {
      const cancel = vi.fn(async () => finish.at(-1)?.("stopped"));
      started.push({ job, options, cancel });
      return {
        cancel,
        wait: () =>
          new Promise((resolve) => {
            finish.push((outcome = "completed") =>
              resolve({
                phase: { state: "completed" },
                steps: [
                  [
                    {
                      arm: "left",
                      record: {
                        phase: {
                          kind: "finished",
                          completion: { outcome, detail: null, gripper: null },
                          achieved: { position: [0.2, 0, 0.125] },
                        },
                      },
                    },
                  ],
                ],
              }),
            );
          }),
      };
    },
  };
  return {
    pilot: new Pilot(client as unknown as PilotClient),
    arm,
    started,
    stop,
    finish: (outcome?: string) => finish.at(-1)?.(outcome),
    moveOutOfReach: () => {
      reachable = false;
    },
  };
}

let robot: ReturnType<typeof fakeRobot>;
const left = () => robot.pilot.getSnapshot().arms.left;
const running = (count = 1) =>
  vi.waitFor(() => expect(robot.started).toHaveLength(count));

beforeEach(() => {
  robot = fakeRobot();
});

test("runs the joints the preview checked, for the arm state it was checked on", async () => {
  const press = robot.pilot.press("left", UP, STEP);
  await running();
  expect(robot.started[0]).toMatchObject({
    job: {
      steps: [
        {
          arms: {
            left: {
              kind: "move",
              goal: { kind: "joints", joints: [1, 2, 3, 4, 5] },
            },
          },
        },
      ],
    },
    options: { expectedRevisions: { left: 7 } },
  });
  expect(left()?.busy).not.toBeNull();
  await vi.waitFor(() => robot.finish());
  robot.finish();
  await press;
  expect(left()?.busy).toBeNull();
});

test("a press during a step is dropped, never queued", async () => {
  const press = robot.pilot.press("left", UP, STEP);
  await running();
  await robot.pilot.press("left", UP, STEP);
  expect(left()?.report?.text).toMatch(/^Ignored/);
  await new Promise((resolve) => setTimeout(resolve));
  robot.finish();
  await press;
  expect(robot.started).toHaveLength(1);
});

test("stop reaches the arm and cancels the running step", async () => {
  const press = robot.pilot.press("left", UP, STEP);
  await running();
  await new Promise((resolve) => setTimeout(resolve));
  await robot.pilot.stop(["left"]);
  await press;
  expect(robot.stop).toHaveBeenCalledOnce();
  expect(robot.started[0]?.cancel).toHaveBeenCalledOnce();
  expect(left()).toMatchObject({ busy: null, report: { text: "Stopped." } });
});

test("a stop while the step is still being checked keeps it from starting", async () => {
  const press = robot.pilot.press("left", UP, STEP);
  await robot.pilot.stop(["left"]);
  await press;
  expect(robot.started).toHaveLength(0);
  expect(left()?.report?.text).toBe("Stopped.");
});

test("the arm takes steps again after a stop", async () => {
  await robot.pilot.stop(["left"]);
  const press = robot.pilot.press("left", UP, STEP);
  await running();
  await new Promise((resolve) => setTimeout(resolve));
  robot.finish();
  await press;
  expect(left()?.report?.tone).toBe("done");
});

test("a step out of reach moves nothing and says why", async () => {
  robot.moveOutOfReach();
  await robot.pilot.press("left", UP, STEP);
  expect(robot.started).toHaveLength(0);
  expect(left()?.report).toMatchObject({
    tone: "problem",
    text: expect.stringMatching(/out of reach.*Too far/),
  });
});

test("an arm with its motors off does not move", async () => {
  robot = fakeRobot({ mode: "disabled" });
  await robot.pilot.press("left", UP, STEP);
  expect(robot.started).toHaveLength(0);
  expect(left()?.report?.text).toMatch(/Turn the motors on/);
});

test("jaws that stop early are reported as maybe holding something", async () => {
  const press = robot.pilot.press("left", CLOSE, STEP);
  await running();
  await new Promise((resolve) => setTimeout(resolve));
  // The server calls this completed although the jaws are still half open.
  robot.finish();
  await press;
  expect(left()?.report?.text).toBe(
    "Jaws stopped at 50% open. They may be holding something.",
  );
});

test("a stop that does not get through says to cut the power", async () => {
  robot.stop.mockRejectedValueOnce(new Error("Network down."));
  await robot.pilot.stop(["left"]);
  expect(left()?.report).toMatchObject({
    tone: "problem",
    text: expect.stringMatching(/power cutoff/),
  });
});

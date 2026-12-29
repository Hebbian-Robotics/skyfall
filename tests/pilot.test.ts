import type { ControlGroupState, RobotState } from "hebbian-rua";
import { beforeEach, expect, test, vi } from "vitest";
import type { Action } from "../src/motion/actions.js";
import { Pilot, type PilotClient } from "../src/motion/pilot.js";
import { armState, finishedRun } from "./arm.js";

const STEP = { millimeters: 25, degrees: 10, gripPercent: 10 };
const UP: Action = { kind: "move", direction: "up" };
const CLOSE: Action = { kind: "grip", change: "close" };

type Started = { job: unknown; options: unknown };
type Submission = { onSubmission: (cancel: () => Promise<void>) => void };

/** A server that finishes each job only when the test says so. */
function fakeRobot(changes: Partial<ControlGroupState> = {}) {
  const arm = armState(changes);
  const started: Started[] = [];
  let refusal: { reason: string; detail: string } | null = null;
  let reporting = true;
  let delivered = Promise.resolve();
  let finish: (outcome?: string) => void = () => {};
  const stop = vi.fn(async (): Promise<unknown> => ({ status: "accepted" }));
  const disable = vi.fn(
    async (): Promise<unknown> => ({
      status: "accepted",
      records: [],
    }),
  );
  const waitForState = vi.fn(async () => ({}));
  const cancel = vi.fn(async () => {});
  const listeners = new Set<(run: ReturnType<typeof finishedRun>) => void>();
  const interactiveJob = {
    id: Promise.resolve("live"),
    update: vi.fn<(target: { position: number[] }) => void>(),
    hold: vi.fn(async () => {}),
    finish: vi.fn(async () => {}),
  };
  const connectToRobot = vi.fn(async () => {});
  const disconnectFromRobot = vi.fn(async () => {});
  const enable = vi.fn(async () => ({ status: "accepted", records: [] }));
  const client = {
    connectToRobot,
    disconnectFromRobot,
    startInteractiveJob: vi.fn(() => interactiveJob),
    onJobRun(listener: (run: ReturnType<typeof finishedRun>) => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getState: () => ({ control_groups: [arm] }) as unknown as RobotState,
    waitForState,
    controlGroup: () => ({ stop, disable, enable }),
    startJobExecution: async (
      job: unknown,
      _purpose: string,
      _cameras: undefined,
      options: Submission,
    ) => {
      if (refusal) throw new Error(refusal.detail);
      let canceled = false;
      const ended = new Promise((resolve) => {
        finish = (outcome = "completed") => resolve(finishedRun({ outcome }));
      });
      options.onSubmission(async () => {
        await cancel();
        canceled = true;
        finish("stopped");
      });
      await delivered;
      // RUA turns away a job whose cancellation arrived first.
      if (!canceled) started.push({ job, options });
      return { id: "active", wait: () => ended };
    },
  };
  return {
    listeners,
    connectToRobot,
    disconnectFromRobot,
    enable,
    interactiveJob,
    start: client.startInteractiveJob,
    arm,
    pilot: new Pilot(client as unknown as PilotClient, () => reporting),
    started,
    stop,
    disable,
    cancel,
    waitForState,
    finish: (outcome?: string) => finish(outcome),
    refuse: (reason: string, detail: string) => {
      refusal = { reason, detail };
    },
    goQuiet: () => {
      reporting = false;
    },
    /** Holds jobs on their way to the server until the returned call. */
    delayDelivery: () => {
      let deliver = () => {};
      delivered = new Promise((resolve) => {
        deliver = resolve;
      });
      return deliver;
    },
  };
}

let robot: ReturnType<typeof fakeRobot>;
const left = () => robot.pilot.getSnapshot().arms.left;
const latest = () => left()?.reports[0];
const tick = () => new Promise((resolve) => setTimeout(resolve));
const running = (count = 1) =>
  vi.waitFor(() => expect(robot.started).toHaveLength(count));

beforeEach(() => {
  robot = fakeRobot();
});

test("taps and holds share a job until five seconds of inactivity", async () => {
  vi.useFakeTimers();
  try {
    const step = { ...STEP, millimeters: 5 };
    for (let count = 0; count < 3; count++) {
      await robot.pilot.press("left", UP, step);
      await vi.advanceTimersByTimeAsync(30);
    }
    expect(
      robot.interactiveJob.update.mock.calls.at(-1)?.[0].position[2],
    ).toBeCloseTo(0.115);
    expect(robot.started).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(4000);
    expect(robot.interactiveJob.hold).toHaveBeenCalledOnce();
    const release = robot.pilot.hold("left", () => [UP], step);
    await vi.advanceTimersByTimeAsync(5500);
    expect(robot.start).toHaveBeenCalledOnce();
    expect(robot.interactiveJob.finish).not.toHaveBeenCalled();
    release();
    await vi.advanceTimersByTimeAsync(5000);
    expect(robot.interactiveJob.finish).toHaveBeenCalledOnce();
    expect(left()?.interactive).toBe(false);
    await robot.pilot.press("left", UP, step);
    expect(robot.start).toHaveBeenCalledTimes(2);
    await robot.pilot.release(["left"]);
  } finally {
    vi.useRealTimers();
  }
});

test("blur brakes a tap and prevents follow-up motion", async () => {
  await robot.pilot.press("left", UP, STEP);
  robot.pilot.pauseSteering();
  expect(robot.interactiveJob.hold).toHaveBeenCalledOnce();
  expect(left()?.busy).toBeNull();
  await robot.pilot.release(["left"]);
});

test("a press during a step is dropped, never queued", async () => {
  const press = robot.pilot.press("left", CLOSE, STEP);
  await running();
  await robot.pilot.press("left", CLOSE, STEP);
  expect(latest()?.text).toMatch(/^Ignored/);
  await tick();
  robot.finish();
  await press;
  expect(robot.started).toHaveLength(1);
});

test("equal steps get different numbers", async () => {
  for (const count of [1, 2]) {
    const press = robot.pilot.press("left", CLOSE, STEP);
    await running(count);
    robot.finish();
    await press;
  }
  expect(left()?.reports.map(({ number }) => number)).toEqual([2, 1]);
});

test("stop reaches the arm and cancels the running step", async () => {
  const press = robot.pilot.press("left", CLOSE, STEP);
  await running();
  await robot.pilot.stop(["left"]);
  await press;
  expect(robot.stop).toHaveBeenCalledOnce();
  expect(robot.cancel).toHaveBeenCalledOnce();
  expect(left()).toMatchObject({ busy: null, reports: [{ text: "Stopped." }] });
});

test("stop cancels a step in flight", async () => {
  const deliver = robot.delayDelivery();
  const press = robot.pilot.press("left", CLOSE, STEP);
  await tick();
  await robot.pilot.stop(["left"]);
  deliver();
  await press;
  await tick();
  expect(robot.cancel).toHaveBeenCalledOnce();
  expect(robot.started).toHaveLength(0);
  expect(latest()?.text).toBe("Stopped.");
});

test("says stopped only once the arm reads as still", async () => {
  robot.waitForState.mockRejectedValueOnce(new Error("Timed out."));
  await robot.pilot.stop(["left"]);
  expect(latest()).toMatchObject({
    tone: "problem",
    text: expect.stringMatching(/has not shown that it is still/),
  });
});

test("a refused stop is never reported as stopped", async () => {
  robot.stop.mockResolvedValueOnce({ status: "refused", detail: "No link." });
  await robot.pilot.stop(["left"]);
  expect(left()?.reports).toMatchObject([
    { tone: "problem", text: "Stop refused. Use the power cutoff. No link." },
  ]);
});

test("a stop without an answer says to cut the power", async () => {
  vi.useFakeTimers();
  try {
    const timeout = vi
      .spyOn(AbortSignal, "timeout")
      .mockImplementation((milliseconds) => {
        const controller = new AbortController();
        setTimeout(
          () => controller.abort(new Error("No answer.")),
          milliseconds,
        );
        return controller.signal;
      });
    robot.stop.mockReturnValueOnce(new Promise(() => {}));
    const stopping = robot.pilot.stop(["left"]);
    expect(left()?.busy?.text).toBe("Stopping");
    await vi.advanceTimersByTimeAsync(5_000);
    await stopping;
    expect(latest()?.text).toMatch(/power cutoff/);
    timeout.mockRestore();
  } finally {
    vi.useRealTimers();
  }
});

test("an arm that stopped reporting does not move", async () => {
  robot.goQuiet();
  await robot.pilot.press("left", UP, STEP);
  expect(robot.started).toHaveLength(0);
  expect(latest()?.text).toMatch(/stopped reporting/);
});

test("the arm takes steps again after a stop", async () => {
  await robot.pilot.stop(["left"]);
  const press = robot.pilot.press("left", CLOSE, STEP);
  await running();
  await tick();
  robot.arm.gripper_opening = 0;
  robot.finish();
  await press;
  expect(latest()?.tone).toBe("done");
});

test("a refused submission says why", async () => {
  robot.refuse("unreachable", "Too far.");
  await robot.pilot.press("left", CLOSE, STEP);
  expect(robot.started).toHaveLength(0);
  expect(latest()).toMatchObject({
    tone: "problem",
    text: expect.stringMatching(/failed.*Too far/),
  });
});

test("an arm that is not ready is not called out of reach", async () => {
  robot.refuse("arm_busy", "No fresh feedback from the arm");
  await robot.pilot.press("left", CLOSE, STEP);
  expect(latest()?.text).toBe(
    "Grip close failed. No fresh feedback from the arm",
  );
});

test("a key on a faulted arm names the fault", async () => {
  robot = fakeRobot({ mode: "faulted", fault: "Overheated." });
  await robot.pilot.press("left", UP, STEP);
  expect(latest()?.text).toMatch(/Overheated/);
});

test("an arm with its motors off does not move", async () => {
  robot = fakeRobot({ mode: "disabled" });
  await robot.pilot.press("left", UP, STEP);
  expect(robot.started).toHaveLength(0);
  expect(latest()?.text).toMatch(/Turn the motors on/);
});

test("jaws that stop early are reported as maybe holding something", async () => {
  const press = robot.pilot.press("left", CLOSE, STEP);
  await running();
  await tick();
  // The server calls this completed although the jaws are still half open.
  robot.finish();
  await press;
  expect(latest()?.text).toBe(
    "Jaws stopped at 50% open. They may be holding something.",
  );
});

test("a stop that does not get through says to cut the power", async () => {
  robot.stop.mockRejectedValueOnce(new Error("Network down."));
  await robot.pilot.stop(["left"]);
  expect(latest()).toMatchObject({
    tone: "problem",
    text: expect.stringMatching(/power cutoff/),
  });
});

test("a matching terminal event and fresh feedback release the keys without waiting for HTTP", async () => {
  const press = robot.pilot.press("left", CLOSE, STEP);
  await running();
  robot.arm.revision++;
  for (const listener of robot.listeners)
    listener({ ...finishedRun(), id: "other" });
  await tick();
  expect(left()?.busy).not.toBeNull();
  for (const listener of robot.listeners)
    listener({ ...finishedRun(), id: "active" });
  await press;
  expect(left()?.busy).toBeNull();
  expect(robot.listeners.size).toBe(0);
  expect(robot.waitForState).toHaveBeenCalledOnce();
});

test("rehome returns to rest and leaves the motors on", async () => {
  const home = robot.pilot.rehome(["left"]);
  await running();
  expect(robot.started[0]?.job).toMatchObject({
    steps: [{ control_groups: { left: { kind: "rehome" } } }],
  });
  robot.finish();
  await home;
  expect(latest()?.text).toBe("Home. Motors on.");
  expect(robot.pilot.getSnapshot().power).toBeNull();
});

test("live steering reports every held direction and updates on release", async () => {
  const actions: Exclude<Action, { kind: "grip" }>[] = [UP];
  const finish = robot.pilot.hold("left", () => actions, STEP);
  expect(left()?.busy?.actions).toEqual([UP]);
  const forward: Action = { kind: "move", direction: "forward" };
  actions.push(forward);
  await vi.waitFor(() => expect(left()?.busy?.actions).toEqual([UP, forward]));
  actions.shift();
  await vi.waitFor(() => expect(left()?.busy?.actions).toEqual([forward]));
  finish();
  await vi.waitFor(() => expect(left()?.busy).toBeNull());
  expect(latest()).toMatchObject({ tone: "note", text: "Live motion paused." });
});

test("an unavailable session prevents enabling", async () => {
  robot.arm.mode = "disabled";
  robot.connectToRobot.mockRejectedValueOnce(
    new Error("Recording unavailable"),
  );
  await robot.pilot.turnOn(["left"]);
  expect(robot.enable).not.toHaveBeenCalled();
  expect(latest()?.text).toContain("Recording unavailable");
});

test("turning off rehomes once before disabling in place", async () => {
  const turningOff = robot.pilot.turnOff(["left"]);
  await running();
  expect(robot.started[0]?.job).toMatchObject({
    steps: [{ control_groups: { left: { kind: "rehome" } } }],
  });
  expect(robot.disable).not.toHaveBeenCalled();
  robot.waitForState.mockImplementationOnce(async () => {
    robot.arm.mode = "disabled";
    return {};
  });
  robot.finish();
  await turningOff;
  expect(robot.disconnectFromRobot).toHaveBeenCalledOnce();
  expect(robot.started).toHaveLength(1);
  expect(robot.disable).toHaveBeenCalledExactlyOnceWith({ immediately: true });
  expect(latest()?.text).toBe("Motors off.");
});

test("a failed return to rest leaves the motors on", async () => {
  robot.refuse("blocked", "Return to rest refused.");
  await robot.pilot.turnOff(["left"]);
  expect(robot.disable).not.toHaveBeenCalled();
  expect(left()?.restFailed).toBe(true);
  expect(robot.disconnectFromRobot).not.toHaveBeenCalled();
});

test("turning off in place skips returning to rest", async () => {
  await robot.pilot.turnOff(["left"], { inPlace: true });
  expect(robot.started).toHaveLength(0);
  expect(robot.disable).toHaveBeenCalledExactlyOnceWith({ immediately: true });
});

test("a delayed admission still delivers a short tap, but never replays an expired one", async () => {
  vi.useFakeTimers();
  try {
    let admit = (_id: string) => {};
    robot.interactiveJob.id = new Promise<string>((resolve) => {
      admit = resolve;
    });
    await robot.pilot.press("left", UP, STEP);
    await vi.advanceTimersByTimeAsync(300);
    expect(robot.interactiveJob.hold).not.toHaveBeenCalled();
    admit("live");
    await vi.advanceTimersByTimeAsync(200);
    expect(robot.interactiveJob.hold).toHaveBeenCalledOnce();
    await robot.pilot.release(["left"]);
    robot.interactiveJob.id = new Promise<string>(() => {});
    await robot.pilot.press("left", UP, STEP);
    await vi.advanceTimersByTimeAsync(501);
    expect(robot.interactiveJob.hold).toHaveBeenCalledTimes(2);
    await robot.pilot.release(["left"]);
  } finally {
    vi.useRealTimers();
  }
});

test("WWW AAA DDD adjusts one target as feedback catches up", async () => {
  const step = { ...STEP, millimeters: 10 };
  const lastPosition = () =>
    robot.interactiveJob.update.mock.calls.at(-1)?.[0].position;
  const actions = { W: "forward", A: "left", D: "right" } as const;
  for (const key of ["W", "A", "D"] as const) {
    for (let index = 0; index < 3; index++) {
      await robot.pilot.press(
        "left",
        { kind: "move", direction: actions[key] },
        step,
      );
      const position = lastPosition();
      if (!position || !robot.arm.tool) throw new Error("Missing pose");
      robot.arm.tool.position = [...position];
      robot.arm.mode = "moving";
    }
    expect(lastPosition()?.[0]).toBeCloseTo(0.23);
    expect(lastPosition()?.[1]).toBeCloseTo(key === "A" ? 0.03 : 0);
  }
  expect(robot.start).toHaveBeenCalledOnce();
  expect(robot.started).toHaveLength(0);
  await robot.pilot.release(["left"]);
});

test("repeated taps cannot build up motion behind stalled feedback", async () => {
  for (let index = 0; index < 10; index++)
    await robot.pilot.press("left", UP, STEP);
  const height = () =>
    robot.interactiveJob.update.mock.calls.at(-1)?.[0].position[2];
  expect(height()).toBeCloseTo(0.12);
  await robot.pilot.press("left", { kind: "move", direction: "down" }, STEP);
  expect(height()).toBeCloseTo(0.1);
  await robot.pilot.release(["left"]);
});

test("forward holds and separated taps preserve height through sag until release", async () => {
  vi.useFakeTimers();
  try {
    const forward: Action = { kind: "move", direction: "forward" };
    const step = { ...STEP, millimeters: 10 };
    const position = () =>
      robot.interactiveJob.update.mock.calls.at(-1)?.[0].position;
    if (!robot.arm.tool) throw new Error("missing tool");
    await robot.pilot.press("left", forward, step);
    await vi.advanceTimersByTimeAsync(400);
    robot.arm.tool.position = [0.21, 0, 0.094];
    const release = robot.pilot.hold("left", () => [forward], step);
    await vi.advanceTimersByTimeAsync(150);
    expect(position()?.[2]).toBeCloseTo(0.1, 6);
    expect(position()?.[0]).toBeGreaterThan(0.22);
    robot.arm.tool.position = [0.21, 0, 0.093];
    await vi.advanceTimersByTimeAsync(100);
    expect(position()?.[2]).toBeCloseTo(0.1, 6);
    expect(position()?.[0]).toBeCloseTo(
      0.21 + Math.sqrt(0.02 ** 2 - 0.007 ** 2),
      6,
    );
    release();
    await robot.pilot.release(["left"]);
    await robot.pilot.press("left", forward, step);
    expect(position()?.[2]).toBeCloseTo(0.093, 6);
    await robot.pilot.release(["left"]);
  } finally {
    vi.useRealTimers();
  }
});

test("translation leaves orientation free except while steering a turn", async () => {
  vi.useFakeTimers();
  try {
    const actions: Exclude<Action, { kind: "grip" }>[] = [
      { kind: "move", direction: "forward" },
    ];
    const latestTarget = () =>
      robot.interactiveJob.update.mock.calls.at(-1)?.[0];
    const release = robot.pilot.hold("left", () => actions, STEP);
    expect(latestTarget()).toEqual({ position: expect.any(Array) });
    actions.push({ kind: "turn", direction: "tilt up" });
    await vi.advanceTimersByTimeAsync(50);
    expect(latestTarget()).toMatchObject({
      orientation: { kind: "quaternion" },
    });
    actions.pop();
    await vi.advanceTimersByTimeAsync(50);
    expect(latestTarget()).toEqual({ position: expect.any(Array) });
    release();
    await robot.pilot.release(["left"]);
  } finally {
    vi.useRealTimers();
  }
});

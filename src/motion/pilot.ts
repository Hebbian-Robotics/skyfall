import type {
  ArmState,
  InteractiveJob,
  Job,
  JobRun,
  RuaClient,
} from "hebbian-rua";
import { CommandRefusedError } from "hebbian-rua";
import { armProblem, hasTorque } from "../robot/arms.js";
import { type Action, actionName, type StepSize } from "./actions.js";
import { angleBetween, distance, toQuaternion, toVector } from "./geometry.js";
import { readableDetail } from "./readable-detail.js";
import {
  describeAction,
  MISSED_METERS,
  type Report,
  reportFinished,
} from "./report.js";
import {
  gripTarget,
  heldTarget,
  holdHeight,
  moveTarget,
  type Pose,
  turnTarget,
} from "./targets.js";

export type PilotClient = Pick<
  RuaClient,
  | "startInteractiveJob"
  | "arm"
  | "onJobRun"
  | "getState"
  | "startJobExecution"
  | "waitForState"
>;

/**
 * WHY: Two equal steps would read the same. The number tells a reader that only
 * sees the page now and then whether a press did anything.
 */
interface NumberedReport extends Report {
  number: number;
}

export interface ArmActivity {
  interactive?: boolean;
  /** What the arm is doing now, or null when it is free. */
  busy: {
    action: Action | null;
    actions?: readonly Action[];
    text: string;
  } | null;
  /** The last few results, newest first. */
  reports: readonly NumberedReport[];
  /** The arm could not return to rest, so turning it off would drop it. */
  restFailed: boolean;
}

export interface PilotSnapshot {
  arms: Readonly<Record<string, ArmActivity>>;
  power: "turning on" | "turning off" | "rehoming" | null;
}

type ArmAction = Job["steps"][number]["arms"][string];

const IDLE: ArmActivity = { busy: null, reports: [], restFailed: false };
const REPORTS_KEPT = 4;
/** The page cannot tell a person's key from an agent's, so it claims neither. */
const OPERATOR = { holder: "manual", label: "Skyfall" } as const;

/** How long to wait for the arm to read as settled once its job ends. */
const SETTLE_TIMEOUT_MILLISECONDS = 1_500;
/** How long the server has to answer a stop before the page says to cut power. */
const STOP_TIMEOUT_MILLISECONDS = 2_000;
/** Past these the arm was moved or pushed, so steps start from where it is. */
const REBASE_METERS = MISSED_METERS;
const REBASE_RADIANS = 0.2;
class Blocked extends Error {}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Gives up on the work as soon as the signal aborts. */
async function orAborted<Result>(
  work: Promise<Result>,
  signal: AbortSignal,
): Promise<Result> {
  let abort = () => {};
  const aborted = new Promise<never>((_, reject) => {
    abort = () => reject(signal.reason);
    if (signal.aborted) abort();
    signal.addEventListener("abort", abort, { once: true });
  });
  try {
    return await Promise.race([work, aborted]);
  } finally {
    signal.removeEventListener("abort", abort);
  }
}

/** Turns one press into one checked step, and says what came of it. */
export class Pilot {
  #client: PilotClient;
  #isCurrent: (arm: string) => boolean;
  #listeners = new Set<() => void>();
  #snapshot: PilotSnapshot = { arms: {}, power: null };
  /** Where each arm was last told to be, so small errors do not add up. */
  #intended = new Map<string, Pose>();
  /** Aborted by Stop, which then says itself how the arm ended up. */
  #interrupt = new AbortController();
  #jobs = new Set<{ arm: string; cancel: () => Promise<void> }>();
  #interactive = new Map<
    string,
    {
      job: InteractiveJob;
      releasing?: boolean;
      stopGesture: () => void;
      unsubscribe: () => void;
    }
  >();
  #stops = 0;
  #reports = 0;

  /** `isCurrent` says whether an arm is still reporting its position. */
  constructor(client: PilotClient, isCurrent: (arm: string) => boolean) {
    this.#client = client;
    this.#isCurrent = isCurrent;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  getSnapshot = (): PilotSnapshot => this.#snapshot;

  #update(next: Partial<PilotSnapshot>): void {
    this.#snapshot = { ...this.#snapshot, ...next };
    for (const listener of this.#listeners) listener();
  }

  #setArm(arm: string, next: Partial<ArmActivity>): void {
    const previous = this.#snapshot.arms[arm] ?? IDLE;
    this.#update({
      arms: { ...this.#snapshot.arms, [arm]: { ...previous, ...next } },
    });
  }

  #say(arm: string, report: Report): void {
    const { reports } = this.#snapshot.arms[arm] ?? IDLE;
    this.#reports += 1;
    this.#setArm(arm, {
      reports: [{ ...report, number: this.#reports }, ...reports].slice(
        0,
        REPORTS_KEPT,
      ),
    });
  }

  #arm(name: string): ArmState | undefined {
    return this.#client.getState()?.arms.find(({ arm }) => arm === name);
  }

  async press(name: string, action: Action, step: StepSize): Promise<boolean> {
    // ROBOT-SAFETY: Presses are never queued. A queued step would run on a
    // picture the agent has not seen yet.
    if (this.#snapshot.power || this.#snapshot.arms[name]?.busy) {
      this.#say(name, {
        tone: "note",
        text: `Ignored ${actionName(action).toLowerCase()}. The arm was still busy.`,
      });
      return false;
    }
    const interrupt = this.#interrupt.signal;
    this.#setArm(name, {
      busy: { action, text: describeAction(action, step) },
      restFailed: false,
    });
    let report: Report;
    try {
      report = await this.#step(name, action, step, interrupt);
    } catch (error: unknown) {
      this.#intended.delete(name);
      report = {
        tone: "problem",
        text:
          error instanceof Blocked
            ? error.message
            : `${describeAction(action, step)} failed. ${readableDetail(message(error))}`,
      };
    }
    if (interrupt.aborted) return false;
    this.#setArm(name, { busy: null });
    this.#say(name, report);
    return report.tone === "done";
  }

  #readyArm(name: string) {
    const arm = this.#arm(name);
    if (!arm) throw new Blocked("This arm is not connected.");
    const problem = armProblem(arm);
    if (problem) throw new Blocked(readableDetail(problem));
    if (arm.mode === "moving")
      throw new Blocked("Something else is moving this arm. Wait for it.");
    if (arm.mode !== "holding")
      throw new Blocked("This arm cannot move yet. Turn the motors on first.");
    // ROBOT-SAFETY: The server repeats an arm's last reading when the arm goes
    // quiet. A step must not be planned from where the arm used to be.
    if (!this.#isCurrent(name))
      throw new Blocked(
        "This arm stopped reporting its position. Wait for it.",
      );

    return arm;
  }

  #target(
    arm: ArmState,
    action: Exclude<Action, { kind: "grip" }>,
    step: StepSize,
  ) {
    const from = this.#start(arm);
    return action.kind === "move"
      ? moveTarget(arm, from, action.direction, step)
      : turnTarget(
          arm,
          from,
          toVector(arm.tool?.orientation.approach ?? [0, 0, -1]),
          action.direction,
          step,
        );
  }

  async #release(name: string) {
    const entry = this.#interactive.get(name);
    if (!entry) return;
    entry.stopGesture();
    entry.releasing = true;
    await entry.job.finish();
    if (this.#interactive.get(name) !== entry) return;
    entry.unsubscribe();
    this.#interactive.delete(name);
    this.#setArm(name, { interactive: false });
  }

  async release(arms: readonly string[]) {
    for (const name of arms) {
      if (!this.#interactive.has(name)) continue;
      this.#setArm(name, { busy: { action: null, text: "Releasing control" } });
      await this.#attempt(name, "Could not release control", async () => {
        await this.#release(name);
        return "Control released.";
      });
    }
  }

  hold(
    name: string,
    actions: () => Exclude<Action, { kind: "grip" }>[],
    step: StepSize,
  ): () => void {
    const action = actions()[0];
    if (!action || this.#snapshot.power || this.#snapshot.arms[name]?.busy)
      return () => {};
    const interrupt = this.#interrupt.signal;
    this.#intended.delete(name);
    const report = (error: unknown) =>
      this.#say(name, {
        tone: "problem",
        text: readableDetail(message(error)),
      });
    let arm: ArmState;
    try {
      arm = this.#readyArm(name);
    } catch (error) {
      report(error);
      return () => {};
    }
    this.#setArm(name, {
      busy: { action, text: "Steering" },
      restFailed: false,
    });
    // ROBOT-SAFETY: Limit lead from measured feedback even on a slow link.
    const lead = {
      ...step,
      millimeters: Math.min(20, step.millimeters),
      degrees: Math.min(10, step.degrees),
    };
    let ended = false;
    let failed = false;
    let desiredHeight = this.#start(arm).position[2];
    let active = this.#interactive.get(name);
    if (active?.releasing) {
      this.#setArm(name, { busy: null });
      report("Retry Release control before steering again.");
      return () => {};
    }
    if (!active) {
      const forget = () => {
        if (this.#interactive.get(name) !== active) return;
        active?.stopGesture();
        active?.unsubscribe();
        this.#interactive.delete(name);
        if (!interrupt.aborted)
          this.#setArm(name, { busy: null, interactive: false });
      };
      const job = this.#client.startInteractiveJob({
        arm: name,
        expectedRevision: arm.revision,
        onError(error) {
          forget();
          report(error);
        },
      });
      active = { job, stopGesture: () => {}, unsubscribe: () => {} };
      this.#interactive.set(name, active);
      this.#setArm(name, { interactive: true });
      void job.id.then(
        (id) => {
          if (!active || this.#interactive.get(name) !== active) return;
          const unsubscribe = this.#client.onJobRun((run) => {
            if (
              run?.id === id &&
              ["stopped", "completed", "canceled"].includes(run.phase.state)
            ) {
              forget();
              if (run.phase.state === "canceled")
                this.#say(name, {
                  tone: "note",
                  text: "Live control ended. Release the key before starting again.",
                });
              else if (run.phase.state === "stopped")
                report(
                  "Interactive control ended. Release the key before starting again.",
                );
            }
          });
          if (this.#interactive.get(name) === active)
            active.unsubscribe = unsubscribe;
          else unsubscribe();
        },
        () => {},
      );
    }
    const motion = active.job;
    const timer = setInterval(update, 50);
    const stopGesture = () => {
      ended = true;
      clearInterval(timer);
      interrupt.removeEventListener("abort", finish);
    };
    active.stopGesture = stopGesture;
    const finish = () => {
      if (ended) return;
      stopGesture();
      if (!interrupt.aborted && active === this.#interactive.get(name))
        this.#setArm(name, { busy: { action: null, text: "Stopping" } });
      void motion.hold().then(
        () => {
          if (
            !interrupt.aborted &&
            active === this.#interactive.get(name) &&
            active.stopGesture === stopGesture
          ) {
            this.#setArm(name, { busy: null });
            if (!failed)
              this.#say(name, { tone: "note", text: "Live motion paused." });
          }
        },
        () => {},
      );
    };
    function fail(error: unknown) {
      if (!ended) {
        failed = true;
        report(error);
      }
      finish();
    }
    const tick = () => {
      const current = this.#arm(name);
      if (
        !current ||
        !hasTorque(current) ||
        !this.#isCurrent(name) ||
        current.revision !== arm.revision ||
        armProblem(current)
      )
        throw new Blocked("Live control lost fresh arm feedback.");
      const measured = this.#start(current);
      const currentActions = [...actions()];
      const busy = this.#snapshot.arms[name]?.busy;
      if (JSON.stringify(busy?.actions) !== JSON.stringify(currentActions))
        this.#setArm(name, {
          busy: { action: null, actions: currentActions, text: "Steering" },
        });
      const vertical = currentActions.some(
        (item) =>
          item.kind === "move" &&
          (item.direction === "up" || item.direction === "down"),
      );
      if (vertical) desiredHeight = measured.position[2];
      const target = heldTarget(current, measured, currentActions, lead);
      const pose = vertical
        ? target
        : holdHeight(
            target,
            measured.position,
            desiredHeight,
            lead.millimeters / 1000,
          );
      motion.update({
        position: pose.position,
        orientation: { kind: "quaternion", quaternion: pose.quaternion },
      });
    };
    function update() {
      try {
        tick();
      } catch (error) {
        fail(error);
      }
    }
    interrupt.addEventListener("abort", finish, { once: true });
    update();
    return finish;
  }

  async #step(
    name: string,
    action: Action,
    step: StepSize,
    interrupt: AbortSignal,
  ): Promise<Report> {
    const arm = this.#readyArm(name);
    const started = performance.now();
    let command: ArmAction;
    let pose: Pose | null = null;
    let opening: number | null = null;

    if (action.kind === "grip") {
      if (arm.gripper_opening === null)
        throw new Blocked("This arm does not report a gripper.");
      opening = gripTarget(
        action.change,
        arm.gripper_opening,
        step.gripPercent,
      );
      command = { kind: "gripper", gripper_opening: opening };
    } else {
      pose = this.#target(arm, action, step);
      command = {
        kind: "move",
        goal: {
          kind: "pose",
          position: pose.position,
          orientation: { kind: "quaternion", quaternion: pose.quaternion },
        },
      };
    }

    const run = await this.#run(name, command, {
      purpose: `${describeAction(action, step)}, pressed in Skyfall.`,
      revision: arm.revision,
      interrupt,
    });
    const report = reportFinished({
      action,
      step,
      run,
      seconds: (performance.now() - started) / 1000,
      target: pose,
      grip:
        opening === null
          ? null
          : {
              start: arm.gripper_opening ?? opening,
              target: opening,
              measured: this.#arm(name)?.gripper_opening ?? null,
            },
    });
    if (pose) {
      // WHY: After a step that fell short, aiming from the old target would
      // push harder into whatever stopped the arm.
      if (report.tone === "done") this.#intended.set(name, pose);
      else this.#intended.delete(name);
    }
    return report;
  }

  async #run(
    name: string,
    command: ArmAction,
    options: { purpose: string; revision: number; interrupt: AbortSignal },
  ) {
    const { purpose, revision, interrupt } = options;
    if (this.#interactive.has(name)) {
      await this.#release(name);
      interrupt.throwIfAborted();
    }
    return orAborted(
      this.#execute(name, command, purpose, revision, interrupt),
      interrupt,
    );
  }

  async #execute(
    name: string,
    command: ArmAction,
    purpose: string,
    revision: number,
    interrupt: AbortSignal,
  ) {
    let submitted: { arm: string; cancel: () => Promise<void> } | null = null;
    try {
      const job = await this.#client.startJobExecution(
        { steps: [{ arms: { [name]: command } }] },
        purpose,
        undefined,
        {
          expectedRevisions: { [name]: revision },
          operator: OPERATOR,
          // ROBOT-SAFETY: This runs before the job is sent. Stop can then cancel
          // a job the server has not seen yet, and the server turns it away when
          // it arrives. After a stop, throwing here keeps it from being sent.
          onSubmission: (cancel) => {
            interrupt.throwIfAborted();
            submitted = { arm: name, cancel };
            this.#jobs.add(submitted);
          },
        },
      );
      interrupt.throwIfAborted();
      const completion = new AbortController();
      let unsubscribe = () => {};
      const terminal = new Promise<JobRun>((resolve) => {
        unsubscribe = this.#client.onJobRun((run) => {
          if (run?.id !== job.id) return;
          switch (run.phase.state) {
            case "completed":
            case "canceled":
            case "stopped":
              resolve(run);
          }
        });
      });
      try {
        // The stream can finish the step before the HTTP reply comes back.
        // Keep the HTTP waiter for missed events and stream reconnects.
        const run = await Promise.race([
          terminal,
          job.wait({ signal: AbortSignal.any([interrupt, completion.signal]) }),
        ]);
        // Pose outcomes already include the achieved position. Grip reports
        // need measured opening and power-off needs confirmation of rest.
        if (command.kind !== "move") await this.#settled(name);
        return run;
      } finally {
        unsubscribe();
        completion.abort();
      }
    } finally {
      if (submitted) this.#jobs.delete(submitted);
    }
  }

  /**
   * WHY: A job ends a moment before the state stream shows the arm at rest. A
   * step reported as done too early would show old numbers and refuse the next
   * press.
   */
  #settled(name: string): Promise<boolean> {
    return this.#client
      .waitForState(
        ({ arms }) => arms.find(({ arm }) => arm === name)?.mode !== "moving",
        { fresh: true, timeoutMilliseconds: SETTLE_TIMEOUT_MILLISECONDS },
      )
      .then(
        () => true,
        () => false,
      );
  }

  #start(arm: ArmState): Pose {
    if (!arm.tool) throw new Blocked("This arm does not report its position.");
    const measured: Pose = {
      position: toVector(arm.tool.position),
      quaternion: toQuaternion(arm.tool.quaternion),
    };
    const intended = this.#intended.get(arm.arm);
    const stillThere =
      intended !== undefined &&
      distance(intended.position, measured.position) < REBASE_METERS &&
      angleBetween(intended.quaternion, measured.quaternion) < REBASE_RADIANS;
    return stillThere ? intended : measured;
  }

  /** Stops every arm, and whatever was about to start. */
  async stop(arms: readonly string[]): Promise<void> {
    this.#interrupt.abort();
    this.#interrupt = new AbortController();
    this.#stops += 1;
    const turn = this.#stops;
    await Promise.all(
      arms.map(async (arm) => {
        this.#setArm(arm, { busy: { action: null, text: "Stopping" } });
        const report = await this.#stopArm(arm);
        this.#intended.delete(arm);
        // A newer stop is still on its way and will say how it went.
        if (turn !== this.#stops) return;
        this.#setArm(arm, { busy: null });
        this.#say(arm, report);
      }),
    );
  }

  async #stopArm(arm: string): Promise<Report> {
    if (this.#interactive.has(arm)) void this.#release(arm).catch(() => {});
    const cancels = [...this.#jobs]
      .filter((job) => job.arm === arm)
      .map((job) => job.cancel());
    try {
      const [answer] = await orAborted(
        Promise.all([
          this.#client.arm(arm, { waitForOutcome: false }).stop(),
          ...cancels,
        ]),
        AbortSignal.timeout(STOP_TIMEOUT_MILLISECONDS),
      );
      if (answer.status === "refused")
        return {
          tone: "problem",
          text: `Stop refused. Use the power cutoff. ${readableDetail(answer.detail)}`,
        };
    } catch (error: unknown) {
      return {
        tone: "problem",
        text: `Stop did not get through. Use the power cutoff. ${message(error)}`,
      };
    }
    return (await this.#settled(arm))
      ? { tone: "note", text: "Stopped." }
      : {
          tone: "problem",
          text: "Stop was sent, but the arm has not shown that it is still. Use the power cutoff if it moves.",
        };
  }

  async turnOn(arms: readonly string[]): Promise<void> {
    if (this.#snapshot.power) return;
    this.#update({ power: "turning on" });
    await Promise.all(
      arms.map((arm) =>
        this.#attempt(arm, "Motors did not turn on", async () => {
          const state = this.#arm(arm);
          if (state && hasTorque(state)) return null;
          await this.#command(arm, "enable");
          return "Motors on. Holding still.";
        }),
      ),
    );
    this.#update({ power: null });
  }

  /**
   * Returns each arm to where it was turned on, then lets go. With `inPlace`,
   * lets go right away, so an arm in the air drops.
   */
  async turnOff(
    arms: readonly string[],
    { inPlace = false } = {},
  ): Promise<void> {
    if (this.#snapshot.power) return;
    if (arms.some((arm) => this.#snapshot.arms[arm]?.busy)) return;
    const interrupt = this.#interrupt.signal;
    this.#update({ power: "turning off" });
    // ROBOT-SAFETY: One arm at a time, so they do not cross on the way back.
    for (const arm of arms) {
      if (interrupt.aborted) break;
      const state = this.#arm(arm);
      if (!state || !hasTorque(state)) continue;
      const result = await this.#attempt(arm, "Motors stay on", async () => {
        if (!inPlace) await this.#rest(state, interrupt);
        else if (this.#interactive.has(arm))
          void this.#release(arm).catch(() => {});
        interrupt.throwIfAborted();
        await this.#command(arm, "disable");
        return "Motors off.";
      });
      if (result === "failed" && !inPlace)
        this.#setArm(arm, { restFailed: true });
    }
    this.#update({ power: null });
  }

  async rehome(arms: readonly string[]): Promise<void> {
    if (
      this.#snapshot.power ||
      arms.some((arm) => this.#snapshot.arms[arm]?.busy)
    )
      return;
    const interrupt = this.#interrupt.signal;
    this.#update({ power: "rehoming" });
    try {
      for (const arm of arms) {
        if (interrupt.aborted) break;
        const result = await this.#attempt(
          arm,
          "Could not rehome",
          async () => {
            const state = this.#arm(arm);
            if (state?.mode !== "holding" || !this.#isCurrent(arm))
              throw new Error("Wait for live feedback with the arm holding.");
            await this.#rest(state, interrupt);
            return "Home. Motors on.";
          },
        );
        if (result !== "done") break;
      }
    } finally {
      this.#update({ power: null });
    }
  }

  async #rest(arm: ArmState, interrupt: AbortSignal): Promise<void> {
    this.#setArm(arm.arm, {
      busy: { action: null, text: "Returning to rest" },
    });
    const { phase } = await this.#run(
      arm.arm,
      { kind: "rehome" },
      {
        purpose: "Return to the home position.",
        revision: arm.revision,
        interrupt,
      },
    );
    if (phase.state === "completed") return;
    throw new Error(
      phase.state === "stopped"
        ? phase.failure.detail
        : "The arm did not reach its rest position.",
    );
  }

  async clearFault(arm: string): Promise<void> {
    await this.#attempt(arm, "Fault not cleared", async () => {
      await this.#command(arm, "clear_fault");
      return "Fault cleared.";
    });
  }

  async #command(
    arm: string,
    command: "enable" | "disable" | "clear_fault",
  ): Promise<void> {
    const control = this.#client.arm(arm);
    const answer = await {
      enable: () => control.enable(),
      // ROBOT-SAFETY: turnOff has already returned the arm to rest, unless
      // the user explicitly chose to turn it off in place.
      disable: () => control.disable({ immediately: true }),
      clear_fault: () => control.clearFault(),
    }[command]();
    if (answer.status === "refused")
      throw new CommandRefusedError(answer.detail);
    const phase = answer.records.at(-1)?.record.phase;
    if (phase?.kind === "finished" && phase.completion.outcome !== "completed")
      throw new Error(phase.completion.detail ?? phase.completion.outcome);
  }

  async #attempt(
    arm: string,
    failure: string,
    run: () => Promise<string | null>,
  ): Promise<"done" | "failed" | "stopped"> {
    const interrupt = this.#interrupt.signal;
    this.#intended.delete(arm);
    this.#setArm(arm, { restFailed: false });
    let report: Report | null;
    try {
      const text = await run();
      report = text === null ? null : { tone: "note", text };
    } catch (error: unknown) {
      report = {
        tone: "problem",
        text: `${failure}. ${readableDetail(message(error))}`,
      };
    }
    if (interrupt.aborted) return "stopped";
    this.#setArm(arm, { busy: null });
    if (report) this.#say(arm, report);
    return report?.tone === "problem" ? "failed" : "done";
  }
}

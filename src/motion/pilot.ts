import type { ArmState, Job, RuaClient } from "hebbian-rua";
import { CommandRefusedError, newOperationId } from "hebbian-rua";
import { type Action, actionName, type StepSize } from "./actions.js";
import {
  degrees,
  distance,
  type Quaternion,
  toQuaternion,
  toVector,
  type Vector,
} from "./geometry.js";
import {
  describeAction,
  type Report,
  readableDetail,
  reportFinished,
} from "./report.js";
import {
  type Candidate,
  gripTarget,
  moveCandidates,
  type Pose,
  turnCandidate,
} from "./targets.js";

export type PilotClient = Pick<
  RuaClient,
  "arm" | "getState" | "previewPoses" | "startJobExecution" | "waitForState"
>;

export interface ArmActivity {
  /** What the arm is doing now, or null when it is free. */
  busy: { action: Action | null; text: string } | null;
  report: Report | null;
  /** The arm could not return to rest, so turning it off would drop it. */
  restFailed: boolean;
}

export interface PilotSnapshot {
  arms: Readonly<Record<string, ArmActivity>>;
  power: "turning on" | "turning off" | null;
}

type ArmAction = Job["steps"][number]["arms"][string];

const IDLE: ArmActivity = { busy: null, report: null, restFailed: false };
const OPERATOR = { holder: "agent", label: "Skyfall" } as const;

/** How long to wait for the arm to read as settled once its job ends. */
const SETTLE_TIMEOUT_MILLISECONDS = 1_500;
/** Past these the arm was moved or pushed, so steps start from where it is. */
const REBASE_METERS = 0.015;
const REBASE_RADIANS = 0.2;
/** A solver-chosen heading may change the wrist by at most this much. */
const SURPRISE_RADIANS = 0.5;
/** A heading change worth telling the agent about. */
const NOTICEABLE_RADIANS = 0.09;
/** A solution this close is as good as the arm's own accuracy. */
const CLOSE_ENOUGH_METERS = 0.003;
const CLOSE_ENOUGH_RADIANS = 0.05;

class Blocked extends Error {}

export function isOff(arm: Pick<ArmState, "mode">): boolean {
  return arm.mode === "disabled" || arm.mode === "reconnected";
}

function angleBetween(a: Quaternion, b: Quaternion): number {
  const dot = Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]);
  return 2 * Math.acos(Math.min(1, dot));
}

/** The server explains where a move would end. This step does not run at all. */
function shortfall(
  reason: string | null | undefined,
  meters: number,
  radians: number,
): string {
  if (reason && !reason.startsWith("Not reachable exactly")) return reason;
  const cause = reason?.includes("joint stops at its limit")
    ? "A joint is at its limit. "
    : "";
  return meters > CLOSE_ENOUGH_METERS
    ? `${cause}The closest it gets is ${Math.round(meters * 1000)} mm away.`
    : `${cause}The closest it gets is ${Math.round(degrees(radians))}° off.`;
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Turns one press into one checked step, and says what came of it. */
export class Pilot {
  #client: PilotClient;
  #listeners = new Set<() => void>();
  #snapshot: PilotSnapshot = { arms: {}, power: null };
  /** Where each arm was last told to be, so small errors do not add up. */
  #intended = new Map<string, Pose>();
  #interrupt = new AbortController();

  constructor(client: PilotClient) {
    this.#client = client;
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

  #arm(name: string): ArmState | undefined {
    return this.#client.getState()?.arms.find(({ arm }) => arm === name);
  }

  async press(name: string, action: Action, step: StepSize): Promise<void> {
    // ROBOT-SAFETY: Presses are never queued. A queued step would run on a
    // picture the agent has not seen yet.
    if (this.#snapshot.power || this.#snapshot.arms[name]?.busy) {
      this.#setArm(name, {
        report: {
          tone: "note",
          text: `Ignored ${actionName(action).toLowerCase()}. Wait for this step to finish.`,
        },
      });
      return;
    }
    const interrupt = this.#interrupt.signal;
    this.#setArm(name, {
      busy: { action, text: describeAction(action, step) },
      report: null,
      restFailed: false,
    });
    try {
      const report = await this.#step(name, action, step, interrupt);
      this.#setArm(name, { busy: null, report });
    } catch (error: unknown) {
      this.#intended.delete(name);
      this.#setArm(name, {
        busy: null,
        report: interrupt.aborted
          ? { tone: "note", text: "Stopped." }
          : {
              tone: "problem",
              text:
                error instanceof Blocked
                  ? error.message
                  : `${describeAction(action, step)} failed. ${readableDetail(message(error))}`,
            },
      });
    }
  }

  async #step(
    name: string,
    action: Action,
    step: StepSize,
    interrupt: AbortSignal,
  ): Promise<Report> {
    const arm = this.#arm(name);
    if (!arm) throw new Blocked("This arm is not connected.");
    if (arm.mode === "moving")
      throw new Blocked("Something else is moving this arm. Wait for it.");
    if (arm.mode !== "holding")
      throw new Blocked("This arm cannot move yet. Turn the motors on first.");

    let command: ArmAction;
    let pose: Pose | null = null;
    let opening: number | null = null;
    let turned: number | null = null;
    if (action.kind === "grip") {
      if (arm.gripper_opening === null)
        throw new Blocked("This arm does not report a gripper.");
      opening = gripTarget(action.change, arm.gripper_opening);
      command = { kind: "gripper", gripper_opening: opening };
    } else {
      const solved = await this.#solve(arm, action, step, interrupt);
      pose = solved.pose;
      turned = solved.turned;
      command = { kind: "move", goal: solved.goal };
    }

    const started = performance.now();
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
      target: pose?.position ?? null,
      grip:
        opening === null
          ? null
          : {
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
    if (turned !== null && report.tone === "done")
      return {
        ...report,
        text: `${report.text} The gripper turned ${turned}° to get there.`,
      };
    return report;
  }

  async #run(
    name: string,
    command: ArmAction,
    options: { purpose: string; revision: number; interrupt: AbortSignal },
  ) {
    const { purpose, revision, interrupt } = options;
    interrupt.throwIfAborted();
    const job = await this.#client.startJobExecution(
      { steps: [{ arms: { [name]: command } }] },
      purpose,
      undefined,
      { expectedRevisions: { [name]: revision }, operator: OPERATOR },
    );
    // ROBOT-SAFETY: Stop can reach the server before this job does. Cancel the
    // job by ID as well, so a late arrival cannot start moving.
    const cancel = () => void job.cancel().catch(() => undefined);
    if (interrupt.aborted) cancel();
    else interrupt.addEventListener("abort", cancel, { once: true });
    try {
      const run = await job.wait();
      await this.#settled(name);
      return run;
    } finally {
      interrupt.removeEventListener("abort", cancel);
    }
  }

  /**
   * WHY: A job ends a moment before the state stream shows the arm at rest. A
   * step reported as done too early would show old numbers and refuse the next
   * press.
   */
  async #settled(name: string): Promise<void> {
    await this.#client
      .waitForState(
        ({ arms }) => arms.find(({ arm }) => arm === name)?.mode !== "moving",
        { fresh: true, timeoutMilliseconds: SETTLE_TIMEOUT_MILLISECONDS },
      )
      .catch(() => undefined);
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

  async #solve(
    arm: ArmState,
    action: Exclude<Action, { kind: "grip" }>,
    step: StepSize,
    interrupt: AbortSignal,
  ) {
    const from = this.#start(arm);
    const candidates: Candidate[] =
      action.kind === "move"
        ? moveCandidates(arm, from, action.direction, step)
        : [
            turnCandidate(
              arm,
              from,
              toVector(arm.tool?.orientation.approach ?? [0, 0, -1]),
              action.direction,
              step,
            ),
          ];
    const ids = candidates.map(() => newOperationId());
    const { results } = await this.#client.previewPoses(
      {
        arm: arm.arm,
        poses: candidates.map(({ position, quaternion }, index) => ({
          id: ids[index] ?? newOperationId(),
          label: null,
          pose: {
            position,
            orientation: quaternion && { kind: "quaternion", quaternion },
          },
        })),
      },
      interrupt,
    );

    let reason = "The arm cannot reach that far.";
    for (const [index, candidate] of candidates.entries()) {
      const answer = results.find(({ id }) => id === ids[index])?.answer;
      if (!answer) continue;
      if (answer.status === "refused") {
        reason = answer.detail;
        continue;
      }
      const { outcome } = answer.projection;
      if (outcome.kind === "unavailable") {
        reason = outcome.reason;
        continue;
      }
      const miss = outcome.pose.position_error_meters;
      const turned = outcome.pose.orientation_error_radians ?? 0;
      if (
        !outcome.within_tolerance &&
        (miss > CLOSE_ENOUGH_METERS || turned > CLOSE_ENOUGH_RADIANS)
      ) {
        reason = shortfall(outcome.reason, miss, turned);
        continue;
      }
      const quaternion = toQuaternion(outcome.pose.quaternion);
      const expected = candidates[0]?.quaternion ?? from.quaternion;
      const swing = angleBetween(quaternion, expected);
      if (candidate.quaternion === null && swing > SURPRISE_RADIANS) {
        reason = `The gripper would have to turn ${Math.round(degrees(swing))}° to get there.`;
        continue;
      }
      const position: Vector = candidate.position;
      return {
        pose: { position, quaternion },
        turned:
          candidate.quaternion === null && swing > NOTICEABLE_RADIANS
            ? Math.round(degrees(swing))
            : null,
        // WHY: A planned arm runs the joints the preview checked. A learned
        // policy takes the pose, since its preview is only a rehearsal.
        goal:
          arm.controller === "ik"
            ? { kind: "joints" as const, joints: outcome.pose.joints }
            : {
                kind: "pose" as const,
                position,
                orientation: { kind: "quaternion" as const, quaternion },
              },
      };
    }
    throw new Blocked(
      `${describeAction(action, step)} is out of reach. ${readableDetail(reason)}`,
    );
  }

  /** Stops every arm, and whatever was about to start. */
  async stop(arms: readonly string[]): Promise<void> {
    this.#interrupt.abort();
    this.#interrupt = new AbortController();
    const answers = await Promise.allSettled(
      arms.map((arm) =>
        this.#client.arm(arm, { waitForOutcome: false }).stop(),
      ),
    );
    for (const [index, arm] of arms.entries()) {
      this.#intended.delete(arm);
      const answer = answers[index];
      if (answer?.status === "rejected")
        this.#setArm(arm, {
          report: {
            tone: "problem",
            text: `Stop did not get through. Use the power cutoff. ${message(answer.reason)}`,
          },
        });
      else if (!this.#snapshot.arms[arm]?.busy)
        this.#setArm(arm, { report: { tone: "note", text: "Stopped." } });
    }
  }

  async turnOn(arms: readonly string[]): Promise<void> {
    if (this.#snapshot.power) return;
    this.#update({ power: "turning on" });
    await Promise.all(
      arms.map((arm) =>
        this.#attempt(arm, "Motors did not turn on", async () => {
          const mode = this.#arm(arm)?.mode;
          if (mode === "holding" || mode === "moving") return null;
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
      if (!state || isOff(state)) continue;
      await this.#attempt(arm, "Motors stay on", async () => {
        if (!inPlace) await this.#rest(state, interrupt);
        interrupt.throwIfAborted();
        await this.#command(arm, "disable");
        return "Motors off.";
      });
      const failed = this.#snapshot.arms[arm]?.report?.tone === "problem";
      if (failed && !inPlace) this.#setArm(arm, { restFailed: true });
    }
    this.#update({ power: null });
  }

  async #rest(arm: ArmState, interrupt: AbortSignal): Promise<void> {
    this.#setArm(arm.arm, {
      busy: { action: null, text: "Returning to rest" },
      report: null,
    });
    const { phase } = await this.#run(
      arm.arm,
      { kind: "rehome" },
      {
        purpose: "Return to rest before turning the motors off.",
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
      disable: () => control.disable(),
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
  ): Promise<void> {
    this.#intended.delete(arm);
    this.#setArm(arm, { restFailed: false });
    try {
      const text = await run();
      this.#setArm(arm, {
        busy: null,
        report: text === null ? null : { tone: "note", text },
      });
    } catch (error: unknown) {
      this.#setArm(arm, {
        busy: null,
        report: {
          tone: "problem",
          text: `${failure}. ${readableDetail(message(error))}`,
        },
      });
    }
  }
}

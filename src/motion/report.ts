import {
  type AchievedSchemaType,
  commandPlan,
  commandResult,
  type JobRun,
  jobOutcome,
} from "hebbian-rua";
import { type Action, actionName, type StepSize } from "./actions.js";
import {
  angleBetween,
  degrees,
  distance,
  toQuaternion,
  toVector,
} from "./geometry.js";
import { readableDetail } from "./readable-detail.js";
import type { Pose } from "./targets.js";

/** One line about the last press, written to be read from a video frame. */
export interface Report {
  tone: "done" | "note" | "problem";
  text: string;
}

export function describeAction(action: Action, step: StepSize): string {
  switch (action.kind) {
    case "move":
      return `${actionName(action)} ${step.millimeters} mm`;
    case "turn":
      return `${actionName(action)} ${step.degrees}°`;
    case "grip":
      return `Grip ${action.change}`;
  }
}

function sentence(text: string): string {
  const trimmed = text.trim().replace(/\.$/, "");
  return trimmed
    ? `${trimmed.charAt(0).toUpperCase()}${trimmed.slice(1)}.`
    : "";
}

/** A move that ends this far from its target did not get there. */
export const MISSED_METERS = 0.015;
/** The same for a turn. */
const MISSED_RADIANS = 0.1;
/** How far the jaws can end from their target and still count as there. */
const GRIP_TOLERANCE = 0.06;

export function percentOpen(opening: number): number {
  return Math.round(Math.min(1, Math.max(0, opening)) * 100);
}

/** Jaw openings, from 0 closed to 1 open. */
interface GripResult {
  start: number;
  target: number;
  measured: number | null;
}

/**
 * WHY: The server finishes a grip as "completed" even when the jaws stall
 * against something, and says so separately as `stopped_short`.
 */
function reportGrip(
  name: string,
  time: string,
  { start, target, measured }: GripResult,
  ended: "reached" | "stopped_short" | null,
): Report {
  if (measured === null)
    return { tone: "note", text: `${name} sent. Opening unknown.` };
  const percent = percentOpen(measured);
  const short =
    ended === null
      ? Math.abs(measured - target) > GRIP_TOLERANCE
      : ended === "stopped_short";
  if (!short)
    return {
      tone: "done",
      text: `${name} done in ${time}. Now ${percent}% open.`,
    };
  return target < start
    ? {
        tone: "note",
        text: `Jaws stopped at ${percent}% open. They may be holding something.`,
      }
    : {
        tone: "problem",
        text: `Jaws stuck at ${percent}% open. Something is in their way.`,
      };
}

export interface Finished {
  action: Action;
  step: StepSize;
  run: JobRun;
  seconds: number;
  /** Where the gripper was meant to end, for moves and turns. */
  target: Pose | null;
  grip: GripResult | null;
}

/**
 * How far the gripper ended from where it was sent.
 *
 * WHY: A turn keeps the gripper in its place, so its distance says nothing about
 * whether it turned. The server's own errors are no help either: after a
 * shortened step they compare with the nearer target the server chose.
 */
function missedBy(
  action: Action,
  target: Pose,
  achieved: AchievedSchemaType | null | undefined,
): { text: string; far: boolean } | null {
  if (!achieved?.position || !achieved.quaternion) return null;
  const meters = distance(toVector(achieved.position), target.position);
  const radians = angleBetween(
    toQuaternion(achieved.quaternion),
    target.quaternion,
  );
  if (action.kind === "turn" && meters <= MISSED_METERS)
    return {
      text: `${Math.round(degrees(radians))}°`,
      far: radians > MISSED_RADIANS,
    };
  return {
    text: `${Math.round(meters * 1000)} mm`,
    far: meters > MISSED_METERS,
  };
}

export function reportFinished(finished: Finished): Report {
  const { action, step, run, seconds, target, grip } = finished;
  const name = describeAction(action, step);
  const outcome = jobOutcome(run);
  const record = outcome.records.at(-1)?.record;
  const result = commandResult(record);
  const completion =
    record?.phase.kind === "finished" ? record.phase : undefined;
  const miss = target && missedBy(action, target, completion?.achieved);
  const missText = miss ? ` ${miss.text} from its target` : "";
  const problem = (text: string, detail = ""): Report => ({
    tone: "problem",
    text: [`${name} ${text}.`, sentence(readableDetail(detail))]
      .filter(Boolean)
      .join(" "),
  });

  if (outcome.kind === "canceled") return { tone: "note", text: "Stopped." };
  if (outcome.kind === "refused") return problem("refused", outcome.detail);

  // ROBOT-SAFETY: The server ends a shortened move as "completed", because it
  // reached the nearer target it chose. It did not do what was asked.
  const plan = commandPlan(record);
  const limit = plan?.path_limited?.reason ?? plan?.pose_limited?.advice;
  if (limit !== undefined) return problem(`was cut short${missText}`, limit);

  switch (result?.outcome) {
    case "completed": {
      if (outcome.kind !== "completed") break;
      const time = `${seconds.toFixed(1)} s`;
      if (grip)
        return reportGrip(
          name,
          time,
          grip,
          completion?.completion.gripper?.kind ?? null,
        );
      if (miss?.far)
        return problem(`ended${missText}`, "Something may be in the way");
      return {
        tone: "done",
        text: `${name} done in ${time}.${miss ? ` ${miss.text} off target.` : ""}`,
      };
    }
    case "stopped_short":
      if (grip) return reportGrip(name, "", grip, "stopped_short");
      return problem(`stopped${missText}`, "Something may be in the way");
    case "stopped":
      return { tone: "note", text: "Stopped." };
    case "superseded":
      return problem("did not finish", "Something else took over this arm");
  }
  return problem(
    "did not finish",
    result?.detail ??
      ("failure" in outcome ? outcome.failure.detail : "Outcome unknown"),
  );
}

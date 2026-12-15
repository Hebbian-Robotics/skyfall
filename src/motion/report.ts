import { commandResult, type JobRun, jobOutcome } from "hebbian-rua";
import { type Action, actionName, type StepSize } from "./actions.js";
import { degrees, distance, toVector, type Vector } from "./geometry.js";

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

const NUMBER = String.raw`-?\d+(?:\.\d+)?`;

/** Server details use radians and meters. The controls use degrees and mm. */
export function readableDetail(detail: string): string {
  return detail
    .replace(
      new RegExp(`(${NUMBER}) rad(?!ian)(/s)?`, "g"),
      (_, value: string, rate: string | undefined) =>
        `${Number(degrees(Number(value)).toFixed(1))}°${rate ?? ""}`,
    )
    .replace(
      new RegExp(`(${NUMBER}) m(?![\\w/])`, "g"),
      (_, value: string) => `${Math.round(Number(value) * 1000)} mm`,
    );
}

function sentence(text: string): string {
  const trimmed = text.trim().replace(/\.$/, "");
  return trimmed
    ? `${trimmed.charAt(0).toUpperCase()}${trimmed.slice(1)}.`
    : "";
}

/** How far the jaws can end from their target and still count as there. */
const GRIP_TOLERANCE = 0.06;

export function percentOpen(opening: number): number {
  return Math.round(Math.min(1, Math.max(0, opening)) * 100);
}

/**
 * WHY: The server finishes a grip as "completed" even when the jaws stall
 * against something, so the measured opening decides what to say.
 */
function reportGrip(
  name: string,
  time: string,
  { target, measured }: NonNullable<Finished["grip"]>,
): Report {
  if (measured === null)
    return { tone: "note", text: `${name} sent. Opening unknown.` };
  const percent = percentOpen(measured);
  if (measured - target > GRIP_TOLERANCE)
    return {
      tone: "note",
      text: `Jaws stopped at ${percent}% open. They may be holding something.`,
    };
  if (target - measured > GRIP_TOLERANCE)
    return {
      tone: "problem",
      text: `Jaws stuck at ${percent}% open. Something is in their way.`,
    };
  return {
    tone: "done",
    text: `${name} done${time && ` in ${time}`}. Now ${percent}% open.`,
  };
}

export interface Finished {
  action: Action;
  step: StepSize;
  run: JobRun;
  seconds: number;
  /** Where the move was meant to end, for moves and turns. */
  target: Vector | null;
  /** Jaw opening asked for and measured, from 0 to 1, for grips. */
  grip: { target: number; measured: number | null } | null;
}

export function reportFinished(finished: Finished): Report {
  const { action, step, run, seconds, target, grip } = finished;
  const name = describeAction(action, step);
  const outcome = jobOutcome(run);
  const record = outcome.records.at(-1)?.record;
  const result = commandResult(record);
  const achieved =
    record?.phase.kind === "finished" ? record.phase.achieved?.position : null;
  const missMillimeters =
    achieved && target
      ? Math.round(distance(toVector(achieved), target) * 1000)
      : null;

  if (outcome.kind === "canceled") return { tone: "note", text: "Stopped." };
  if (outcome.kind === "refused")
    return {
      tone: "problem",
      text: `${name} refused. ${sentence(readableDetail(outcome.detail))}`,
    };

  switch (result?.outcome) {
    case "completed": {
      const time = `${seconds.toFixed(1)} s`;
      if (grip) return reportGrip(name, time, grip);
      return {
        tone: "done",
        text: `${name} done in ${time}.${missMillimeters === null ? "" : ` ${missMillimeters} mm off target.`}`,
      };
    }
    case "stopped_short":
      if (grip) return reportGrip(name, "", grip);
      return {
        tone: "problem",
        text: `${name} stopped${missMillimeters === null ? "" : ` ${missMillimeters} mm`} short. Something may be in the way.`,
      };
    case "stopped":
    case "superseded":
      return { tone: "note", text: "Stopped." };
    default: {
      const detail =
        result?.detail ??
        ("failure" in outcome ? outcome.failure.detail : "Outcome unknown");
      return {
        tone: "problem",
        text: `${name} did not finish. ${sentence(readableDetail(detail))}`,
      };
    }
  }
}

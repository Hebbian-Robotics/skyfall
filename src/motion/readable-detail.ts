import { degrees } from "./geometry.js";

const NUMBER = String.raw`[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?`;
const ANGLE_RANGE = new RegExp(
  String.raw`\[(${NUMBER}), (\s*${NUMBER})\] rad\b`,
  "g",
);
const ANGLE_LIST = new RegExp(
  String.raw`\(rad\): \[(${NUMBER}(?:, ${NUMBER})*)\]`,
  "g",
);
const ANGLE = new RegExp(String.raw`(?<![\w.])(${NUMBER}) (rad/s|rad)\b`, "g");
const LENGTH = new RegExp(String.raw`(?<![\w.])(${NUMBER}) m(?![\w/])`, "g");
/** More digits than anyone reads, from a number the server did not round. */
const LONG_NUMBER = /(?<![\w.])\d+\.\d{4,}(?![\w.])/g;

function angle(radians: string): string {
  return String(Number(degrees(Number(radians)).toFixed(1)));
}

/**
 * Server details use radians and meters. The controls use degrees and mm.
 * The angle patterns are the RUA viewer's `formatMotionDetail`.
 */
export function readableDetail(detail: string): string {
  return detail
    .replace(
      ANGLE_RANGE,
      (_, lower: string, upper: string) =>
        `[${angle(lower)}, ${angle(upper)}]°`,
    )
    .replace(
      ANGLE_LIST,
      (_, angles: string) =>
        `(°): [${angles.split(", ").map(angle).join(", ")}]`,
    )
    .replace(
      ANGLE,
      (_, radians: string, unit: string) =>
        `${angle(radians)}${unit === "rad/s" ? "°/s" : "°"}`,
    )
    .replace(
      LENGTH,
      (_, meters: string) => `${Number((Number(meters) * 1000).toFixed(1))} mm`,
    )
    .replace(LONG_NUMBER, (value) =>
      String(Number(Number(value).toPrecision(3))),
    );
}

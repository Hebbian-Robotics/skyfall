import { expect, test } from "vitest";
import { armProblem, hasTorque } from "../src/robot/arms.js";
import { createFeedback } from "../src/robot/feedback.js";
import { armState } from "./arm.js";

test("only an arm that holds itself up counts as powered", () => {
  const powered = (
    [
      "disabled",
      "holding",
      "moving",
      "faulted",
      "disconnected",
      "reconnected",
    ] as const
  ).filter((mode) => hasTorque({ mode }));
  expect(powered).toEqual(["holding", "moving"]);
});

test("an arm that can move has no problem", () => {
  expect(armProblem(armState())).toBeNull();
});

test.each([
  [{ mode: "faulted", fault: "Overheated." }, /may have dropped. Overheated/],
  [{ active_trip: "Too much force." }, /Protective stop. Too much force/],
  [{ interlocks: [{ kind: "control_ledger_unavailable" }] }, /cannot record/],
  [
    { interlocks: [{ kind: "control_group_disconnected" }] },
    /until it reconnects/,
  ],
  [
    { interlocks: [{ kind: "recovery_approval_required", motors: [] }] },
    /person must check/,
  ],
] as const)("explains %j", (changes, text) => {
  expect(armProblem(armState(changes as object))).toMatch(text);
});

test("an arm whose last reading is only repeated is no longer current", () => {
  let now = 0;
  const feedback = createFeedback(() => now);
  const observe = (time: string) =>
    feedback.observe([{ control_group: "left", sampled_unix_nano: time }]);
  expect(feedback.isCurrent("left")).toBe(false);
  observe("1");
  now = 900;
  observe("2");
  now = 1_800;
  observe("2");
  expect(feedback.isCurrent("left")).toBe(true);
  now = 2_000;
  observe("2");
  expect(feedback.isCurrent("left")).toBe(false);
});

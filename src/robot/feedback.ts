import type { ControlGroupState } from "hebbian-rua";

type Sampled = Pick<ControlGroupState, "control_group" | "sampled_unix_nano">;

/** The server sends state ten times a second, so this is a long silence. */
const STALE_MILLISECONDS = 1_000;

/**
 * Knows which arms are still reporting.
 *
 * WHY: The server keeps sending state after an arm goes quiet, repeating its
 * last reading. Only a new sample time shows the arm itself is still there.
 * Comparing sample times with each other also works when the clocks disagree.
 * The RUA viewer's `createFeedbackTracker` does the same.
 */
export function createFeedback(now: () => number = () => performance.now()) {
  const samples = new Map<string, { time: string; receivedAt: number }>();
  return {
    observe(arms: readonly Sampled[]): void {
      for (const { control_group: arm, sampled_unix_nano: time } of arms)
        if (time !== null && samples.get(arm)?.time !== time)
          samples.set(arm, { time, receivedAt: now() });
    },
    isCurrent(arm: string): boolean {
      const sample = samples.get(arm);
      return (
        sample !== undefined && now() - sample.receivedAt < STALE_MILLISECONDS
      );
    },
  };
}

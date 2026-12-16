/** Everything one press can ask an arm to do. */
export const MOVES = [
  "forward",
  "back",
  "left",
  "right",
  "up",
  "down",
] as const;
export type Move = (typeof MOVES)[number];
export type Turn =
  | "tilt up"
  | "tilt down"
  | "roll left"
  | "roll right"
  | "yaw left"
  | "yaw right";
export type Grip = "close" | "narrower" | "wider" | "open";

export type Action =
  | { kind: "move"; direction: Move }
  | { kind: "turn"; direction: Turn }
  | { kind: "grip"; change: Grip };

export type Mode = "move" | "turn";

export interface StepSize {
  millimeters: number;
  degrees: number;
  gripPercent: number;
}

export const STEP_SIZES = [
  { millimeters: 1, degrees: 1, gripPercent: 1 },
  { millimeters: 2, degrees: 2, gripPercent: 2 },
  { millimeters: 5, degrees: 5, gripPercent: 5 },
  { millimeters: 10, degrees: 10, gripPercent: 10 },
  { millimeters: 25, degrees: 15, gripPercent: 15 },
  { millimeters: 50, degrees: 30, gripPercent: 20 },
  { millimeters: 100, degrees: 45, gripPercent: 25 },
] as const satisfies readonly StepSize[];
export const DEFAULT_STEP = 3;

export function actionName(action: Action): string {
  const name = action.kind === "grip" ? action.change : action.direction;
  return name.charAt(0).toUpperCase() + name.slice(1);
}

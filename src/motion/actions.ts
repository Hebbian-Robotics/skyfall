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
}

export const STEP_SIZES: readonly StepSize[] = [
  { millimeters: 5, degrees: 2 },
  { millimeters: 10, degrees: 5 },
  { millimeters: 25, degrees: 10 },
  { millimeters: 50, degrees: 20 },
  { millimeters: 100, degrees: 45 },
];
export const DEFAULT_STEP = 2;

/** How far one press of narrower or wider moves the jaws, out of 1. */
export const GRIP_STEP = 0.1;

export function actionName(action: Action): string {
  const name = action.kind === "grip" ? action.change : action.direction;
  return name.charAt(0).toUpperCase() + name.slice(1);
}

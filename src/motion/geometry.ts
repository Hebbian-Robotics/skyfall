import { MathUtils, Quaternion as ThreeQuaternion, Vector3 } from "three";

/** Metres, as RUA sends them. */
export type Vector = [number, number, number];
/** `[x, y, z, w]`, the order RUA uses. */
export type Quaternion = [number, number, number, number];

export const UP: Vector = [0, 0, 1];

export function toVector(values: readonly number[]): Vector {
  const [x = 0, y = 0, z = 0] = values;
  return [x, y, z];
}

export function toQuaternion(values: readonly number[]): Quaternion {
  const [x = 0, y = 0, z = 0, w = 1] = values;
  return [x, y, z, w];
}

/** `distance` metres from `start` along `direction`. */
export function along(
  start: Vector,
  direction: Vector,
  distance: number,
): Vector {
  return new Vector3(...start)
    .addScaledVector(new Vector3(...direction), distance)
    .toArray();
}

export function distance(a: Vector, b: Vector): number {
  return new Vector3(...a).distanceTo(new Vector3(...b));
}

export function aboutAxis(axis: Vector, radians: number): Quaternion {
  return new ThreeQuaternion()
    .setFromAxisAngle(new Vector3(...axis).normalize(), radians)
    .toArray();
}

/** Applies `second` after `first`, both in the robot frame. */
export function rotate(second: Quaternion, first: Quaternion): Quaternion {
  return new ThreeQuaternion(...second)
    .multiply(new ThreeQuaternion(...first))
    .toArray();
}

/** The same angle between -π and π. */
export function wrapAngle(radians: number): number {
  return Math.atan2(Math.sin(radians), Math.cos(radians));
}

export const degrees = MathUtils.radToDeg;
export const radians = MathUtils.degToRad;

export function angleBetween(a: Quaternion, b: Quaternion): number {
  return new ThreeQuaternion(...a).angleTo(new ThreeQuaternion(...b));
}

/**
 * motion-primitives.ts — Single Source of Truth for MMD World-Space Semantic Rotations.
 *
 * Coordinate system (MMD right-handed):
 *   +X = character LEFT,  -X = character RIGHT
 *   +Y = UP,              -Y = DOWN
 *   -Z = FORWARD,         +Z = BACKWARD
 *
 * Every helper below is mathematically locked to its semantic meaning so callers
 * never hand-pick raw axis signs and can never invert bows, turns, or arm swings.
 */

import type { Quat, V3 } from "./rig-profile.ts"

const DEG = Math.PI / 180

export function qFromAxisDeg(axis: V3, deg: number): Quat {
  const l = Math.hypot(axis[0], axis[1], axis[2]) || 1
  const half = (deg * DEG) * 0.5
  const s = Math.sin(half)
  return { x: (axis[0] / l) * s, y: (axis[1] / l) * s, z: (axis[2] / l) * s, w: Math.cos(half) }
}

/** Rotate an UP-pointing torso/head vector (+Y) toward FORWARD (-Z) for positive deg (bow / nod down). */
export const rotPitchForward = (deg: number): Quat => qFromAxisDeg([-1, 0, 0], deg)

/** Rotate a FORWARD-pointing vector (-Z) toward LEFT (+X) for positive deg (turn left). */
export const rotYawLeft = (deg: number): Quat => qFromAxisDeg([0, -1, 0], deg)

/** Rotate an UP-pointing vector (+Y) toward LEFT (+X) for positive deg (lean / tilt left). */
export const rotRollLeft = (deg: number): Quat => qFromAxisDeg([0, 0, -1], deg)

/** Rotate a DOWN-hanging limb vector (-Y) toward FORWARD (-Z) for positive deg (arm/leg swing forward). */
export const rotLimbSwingForward = (deg: number): Quat => qFromAxisDeg([1, 0, 0], deg)

/** Rotate a DOWN-hanging limb vector (-Y) OUTWARD toward character side (+X for L, -X for R) for positive deg. */
export const rotLimbAbduct = (side: "l" | "r", deg: number): Quat =>
  qFromAxisDeg([0, 0, side === "l" ? 1 : -1], deg)

/** Rotate a FORWARD-pointing foot/toe vector (-Z) UPWARD (+Y) for positive deg (heel-strike / dorsiflex). */
export const rotAnkleToeUp = (deg: number): Quat => qFromAxisDeg([1, 0, 0], deg)

/** Rotate a character-local root by facing yawDeg (0 = -Z camera, +90 = +X screen right, -90 = -X screen left). */
export const rotRootYaw = (yawDeg: number): Quat => qFromAxisDeg([0, -1, 0], yawDeg)

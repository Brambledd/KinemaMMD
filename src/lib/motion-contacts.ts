/**
 * motion-contacts.ts — Whole-Body Multi-Contact & Center-of-Mass Equilibrium Solver.
 *
 * Unifies:
 *   1. 6-DOF Pelvis state (heightCm, offsetCm, pitchDeg, rollDeg, yawDeg, floor contact clamp)
 *   2. Floor Hand placements (mode="floor": 2D/3D ground coordinates, flush palm, back_out elbows, finger direction)
 *   3. Generalized Foot constraints (mode="floor"|"reach"|"kneel": ground/air/anchor targets, custom kneePole,
 *      footPitchDeg plantar/dorsiflexion, toeBendDeg)
 *   4. Generalized Dynamic Support-Polygon CoM Equilibrium (1-contact single-leg lock, >=2-contact convex-hull
 *      centroid clamping, disabling standing CoM drift during 4-point planks/push-ups).
 *
 * Uses verified semantic rotation helpers from motion-primitives.ts (1u = 8cm, +X left, +Y up, -Z forward).
 */

import type { PmxBones } from "./pmx-bones.ts"
import type { Quat, RigProfile, V3 } from "./rig-profile.ts"
import { computeBodyCom } from "./motion-synergies.ts"
import { rotPitchForward, rotRollLeft, rotYawLeft } from "./motion-primitives.ts"

// ------------------------------------------------------------------ Schema Types

export type FootMode = "floor" | "reach" | "kneel"
export type KneePolePreset = "forward" | "outward" | "inward" | "up" | "down" | V3
export type ElbowPolePreset = "natural" | "back_out" | "inward" | "up" | V3
export type FloorFingersDir = "forward" | "outward" | "inward" | "backward"

export interface PelvisIntent {
  /** World height of センター (pelvis center) in cm. Omit for default standing/squat height. */
  heightCm?: number
  /** Additional local/world offset [x, y, z] in cm (+X left, +Y up, -Z forward). */
  offsetCm?: V3
  /** Forward(+)/Backward(-) pitch in deg (+85 = prone plank/push-up, -85 = supine). */
  pitchDeg?: number
  /** Left(+)/Right(-) roll in deg (positive lifts right hip for high side kicks). */
  rollDeg?: number
  /** Left(+)/Right(-) yaw in deg. */
  yawDeg?: number
  /** "floor" clamps pelvis center height so hips rest at >=1.25u without sinking into y=0. */
  contact?: "none" | "floor"
}

export interface FootIntent {
  /** "floor" = planted on y=0 (default); "reach" = 3D air/anchor target; "kneel" = knee down on floor. */
  mode: FootMode
  /** Ground [xCm, zCm], 3D [xCm, yCm, zCm], or semantic anchor (e.g. "inner_thigh_l"). */
  target?: string | V3 | [number, number]
  /** Relative offset in cm applied after target resolution. */
  offsetCm?: V3
  /** Bend plane normal for knee IK ("forward"|"outward"|"inward"|"up"|"down"|[x,y,z]). */
  kneePole?: KneePolePreset
  /** Ankle angle relative to horizontal ground (+ = toes up, - = pointed toes / tiptoe stance). */
  footPitchDeg?: number
  /** Forefoot toe joint bend (+ = curl toes upward against floor in plank/push-up/lunge). */
  toeBendDeg?: number
}

export interface HandFloorResolved {
  pos: V3
  surfacePos: V3
  normal: V3
  fingerDir: V3
  palmNormal: V3
  fingersDirPreset: FloorFingersDir
  elbowPoleMode: ElbowPolePreset
}

export interface ResolvedFootGoal {
  mode: FootMode
  hasExplicitIntent: boolean
  /** World ankle target position (or dynamic target adjusted for kneel). */
  ankleTarget: V3
  /** For kneel: world knee placement on floor [x, 0.55, z]. */
  kneeFloorTarget?: V3
  /** Normalized world-space knee pole direction. */
  kneePole: V3
  /** True when thigh axial roll should align kneecap explicitly to kneePole. */
  explicitPoleRoll: boolean
  /** World ankle dorsiflexion(+)/plantarflexion(-) in degrees. */
  footPitchDeg: number
  /** Toe joint bend (+ = curl upward) in degrees. */
  toeBendDeg: number
  /** Contact weight [0..1] indicating this foot participates in floor support polygon. */
  groundContactW: number
  /** Ground contact point [x, z] in world space when supporting body weight. */
  supportPoint?: V3
}

// ------------------------------------------------------------------ Local Math Helpers

const IDENTITY: Quat = { x: 0, y: 0, z: 0, w: 1 }
const CM_TO_U = 1 / 8

function vAdd(a: V3, b: V3): V3 { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]] }
function vSub(a: V3, b: V3): V3 { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]] }
function vScale(a: V3, s: number): V3 { return [a[0] * s, a[1] * s, a[2] * s] }
function vLen(a: V3): number { return Math.hypot(a[0], a[1], a[2]) }
function vNorm(a: V3): V3 {
  const l = vLen(a)
  return l > 1e-7 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, -1]
}
function vLerp(a: V3, b: V3, t: number): V3 {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]
}
function qMul(a: Quat, b: Quat): Quat {
  return {
    x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
    y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
    z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
    w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
  }
}
function qRotate(q: Quat, v: V3): V3 {
  const qx = q.x, qy = q.y, qz = q.z, qw = q.w
  const ix = qw * v[0] + qy * v[2] - qz * v[1]
  const iy = qw * v[1] + qz * v[0] - qx * v[2]
  const iz = qw * v[2] + qx * v[1] - qy * v[0]
  const iw = -qx * v[0] - qy * v[1] - qz * v[2]
  return [
    ix * qw + iw * -qx + iy * -qz - iz * -qy,
    iy * qw + iw * -qy + iz * -qx - ix * -qz,
    iz * qw + iw * -qz + ix * -qy - iy * -qx,
  ]
}
function qConj(q: Quat): Quat { return { x: -q.x, y: -q.y, z: -q.z, w: q.w } }
function smoothstep01(x: number): number {
  const c = Math.max(0, Math.min(1, x))
  return c * c * (3 - 2 * c)
}

// ------------------------------------------------------------------ 1. Pelvis State

export interface PelvisSample {
  hasExplicitPelvis: boolean
  /** Absolute world height target for センター (in MMD units), or null to use default standing height. */
  heightUnits: number | null
  offsetUnits: V3
  pitchDeg: number
  rollDeg: number
  yawDeg: number
  floorContactW: number
}

/**
 * Sample & interpolate Beat A -> Beat B PelvisIntent continuously.
 * Handles transitions cleanly between standing beats (omitted pelvis) and floor/martial-arts beats.
 */
export function resolvePelvisState(
  pelvisA: PelvisIntent | undefined,
  pelvisB: PelvisIntent | undefined,
  t: number,
  restCenterY: number,
  defaultCenterYOffset: number,
): PelvisSample {
  const s = smoothstep01(t)
  const hasA = pelvisA != null
  const hasB = pelvisB != null
  const hasExplicitPelvis = hasA || hasB

  const defaultY = restCenterY + defaultCenterYOffset
  const hasHeightA = pelvisA?.heightCm != null
  const hasHeightB = pelvisB?.heightCm != null
  const hA = hasHeightA ? pelvisA!.heightCm! * CM_TO_U : defaultY
  const hB = hasHeightB ? pelvisB!.heightCm! * CM_TO_U : defaultY
  const heightUnits = (hasHeightA || hasHeightB) ? (hA + (hB - hA) * s) : null

  const offA: V3 = pelvisA?.offsetCm ? [pelvisA.offsetCm[0] * CM_TO_U, pelvisA.offsetCm[1] * CM_TO_U, pelvisA.offsetCm[2] * CM_TO_U] : [0, 0, 0]
  const offB: V3 = pelvisB?.offsetCm ? [pelvisB.offsetCm[0] * CM_TO_U, pelvisB.offsetCm[1] * CM_TO_U, pelvisB.offsetCm[2] * CM_TO_U] : [0, 0, 0]
  const offsetUnits = vLerp(offA, offB, s)

  const pitchA = pelvisA?.pitchDeg ?? 0
  const pitchB = pelvisB?.pitchDeg ?? 0
  const rollA = pelvisA?.rollDeg ?? 0
  const rollB = pelvisB?.rollDeg ?? 0
  const yawA = pelvisA?.yawDeg ?? 0
  const yawB = pelvisB?.yawDeg ?? 0
  const contactA = pelvisA?.contact === "floor" ? 1 : 0
  const contactB = pelvisB?.contact === "floor" ? 1 : 0

  return {
    hasExplicitPelvis,
    heightUnits,
    offsetUnits,
    pitchDeg: pitchA + (pitchB - pitchA) * s,
    rollDeg: rollA + (rollB - rollA) * s,
    yawDeg: yawA + (yawB - yawA) * s,
    floorContactW: contactA + (contactB - contactA) * s,
  }
}

/**
 * Apply 6-DOF pelvis orientation quaternion onto 腰 (or fallback to 下半身 + 上半身 if 腰 is absent).
 */
export function applyPelvisOrientation(
  bones: PmxBones,
  localRots: Map<string, Quat>,
  yawDeg: number,
  rollDeg: number,
  pitchDeg: number,
): void {
  const qPelvis = qMul(
    rotYawLeft(yawDeg),
    qMul(rotRollLeft(rollDeg), rotPitchForward(pitchDeg)),
  )
  const waistIdx = bones.indexByJp.get("腰")
  const upperIdx = bones.indexByJp.get("上半身")
  const lowerIdx = bones.indexByJp.get("下半身")

  // Verify 腰 is actually an ancestor of both 上半身 and 下半身 before trusting it alone.
  const isAncestor = (ancIdx: number | undefined, childIdx: number | undefined): boolean => {
    if (ancIdx == null || childIdx == null) return false
    let cur = childIdx
    for (let hop = 0; hop < 8 && cur >= 0; hop++) {
      if (cur === ancIdx) return true
      cur = bones.bones[cur].parent
    }
    return false
  }

  if (waistIdx != null && isAncestor(waistIdx, upperIdx) && isAncestor(waistIdx, lowerIdx)) {
    localRots.set("腰", qPelvis)
    return
  }

  // Fallback for skeletons lacking 腰: rotate both 下半身 and 上半身 by qPelvis
  if (lowerIdx != null) {
    const curL = localRots.get("下半身") ?? IDENTITY
    localRots.set("下半身", qMul(qPelvis, curL))
  }
  if (upperIdx != null) {
    const curU = localRots.get("上半身") ?? IDENTITY
    localRots.set("上半身", qMul(qPelvis, curU))
  }
}

// ------------------------------------------------------------------ 2. Floor Hand Placement

const FLOOR_WRIST_Y_U = 0.22 // ~1.76 cm: palm meat rests flush on y=0 without mesh penetration

export function resolveFloorFingerDir(
  dir: FloorFingersDir | undefined,
  sSign: number,
  qRootDyn: Quat,
  hasRootDyn: boolean,
): V3 {
  let base: V3 = [0, 0, -1]
  if (dir === "outward") base = [sSign, 0, -0.35]
  else if (dir === "inward") base = [-sSign * 0.75, 0, -0.65]
  else if (dir === "backward") base = [0, 0, 1]
  const rot = hasRootDyn ? qRotate(qRootDyn, base) : base
  return vNorm([rot[0], 0, rot[2]])
}

export function resolveFloorElbowPole(
  preset: ElbowPolePreset | undefined,
  sSign: number,
  qRootDyn: Quat,
  hasRootDyn: boolean,
): V3 {
  let base: V3
  if (Array.isArray(preset)) {
    base = preset
  } else if (preset === "inward") {
    base = [sSign * 0.15, 0.75, 0.65]
  } else if (preset === "up") {
    base = [sSign * 0.25, 1.0, 0.25]
  } else if (preset === "natural") {
    base = [sSign * 0.55, 0.25, 0.75]
  } else {
    // "back_out" default for push-ups / planks / downward dog: elbows flare slightly back & out (~35 deg)
    base = [sSign * 0.72, 0.45, 0.78]
  }
  const rot = hasRootDyn ? qRotate(qRootDyn, base) : base
  return vNorm(rot)
}

/**
 * Resolve `hand.mode === "floor"` into wrist target at y = FLOOR_WRIST_Y_U, flush downward palm normal,
 * and finger direction vector in world space.
 */
export function resolveHandFloorGoal(
  target: string | V3 | [number, number] | undefined,
  offsetCm: V3 | undefined,
  fingersDirPreset: FloorFingersDir | undefined,
  elbowPolePreset: ElbowPolePreset | undefined,
  side: "l" | "r",
  palmLen: number,
  rootPos: V3,
  qRootDyn: Quat,
  hasRootDyn: boolean,
): HandFloorResolved {
  const sSign = side === "l" ? 1 : -1
  let xCm = sSign * 22
  let yCm = 0
  let zCm = -42
  if (Array.isArray(target)) {
    if (target.length === 2) {
      xCm = target[0]
      zCm = target[1]
    } else if (target.length >= 3) {
      xCm = target[0]
      yCm = target[1]
      zCm = target[2]
    }
  }
  if (offsetCm) {
    xCm += offsetCm[0]
    yCm += offsetCm[1]
    zCm += offsetCm[2]
  }

  const localContact: V3 = [xCm * CM_TO_U, Math.max(0, yCm * CM_TO_U) + FLOOR_WRIST_Y_U, zCm * CM_TO_U]
  const surfacePos = hasRootDyn ? vAdd(qRotate(qRootDyn, localContact), rootPos) : localContact
  const fingerDir = resolveFloorFingerDir(fingersDirPreset, sSign, qRootDyn, hasRootDyn)
  const palmNormal: V3 = [0, -1, 0]

  // Pull wrist back along -fingerDir by ~0.25 * palmLen so the palm center stays near [xCm, zCm]
  const wristPos = vSub(surfacePos, vScale(fingerDir, palmLen * 0.22))
  wristPos[1] = Math.max(FLOOR_WRIST_Y_U, wristPos[1])

  return {
    pos: wristPos,
    surfacePos,
    normal: [0, 1, 0],
    fingerDir,
    palmNormal,
    fingersDirPreset: fingersDirPreset ?? "forward",
    elbowPoleMode: elbowPolePreset ?? "back_out",
  }
}

// ------------------------------------------------------------------ 3. Foot Constraints

function resolveKneePoleVec(
  preset: KneePolePreset | undefined,
  side: "l" | "r",
  qRootDyn: Quat,
  hasRootDyn: boolean,
): { vec: V3; explicitRoll: boolean } {
  const sSign = side === "l" ? 1 : -1
  if (!preset) {
    const def: V3 = [sSign * 0.12, 0, -1]
    return { vec: vNorm(hasRootDyn ? qRotate(qRootDyn, def) : def), explicitRoll: false }
  }
  let base: V3
  if (Array.isArray(preset)) base = preset
  else if (preset === "outward") base = [sSign * 0.92, 0.08, -0.38]
  else if (preset === "inward") base = [-sSign * 0.65, 0.08, -0.75]
  else if (preset === "up") base = [sSign * 0.12, 0.96, -0.25]
  else if (preset === "down") base = [sSign * 0.12, -0.96, -0.25]
  else base = [sSign * 0.12, 0, -1]
  return { vec: vNorm(hasRootDyn ? qRotate(qRootDyn, base) : base), explicitRoll: true }
}

/**
 * Resolve a single beat's FootIntent against RigProfile anchors/lengths & root transform.
 */
export function resolveSingleFootBeat(
  foot: FootIntent | undefined,
  side: "l" | "r",
  profile: RigProfile,
  bones: PmxBones,
  fk: { pos: Map<number, V3>; rot: Map<number, Quat> },
  rootPos: V3,
  qRootDyn: Quat,
  hasRootDyn: boolean,
  defaultFloorOffset: V3,
  defaultAnklePitchDeg: number,
  defaultToePitchDeg: number,
): ResolvedFootGoal {
  const leg = profile.legs[side]
  const soleBiasY = Math.abs(leg.restFootMinY) <= 0.25 ? -leg.restFootMinY : 0
  const restFloorY = leg.restAnklePos[1] + soleBiasY
  const sSign = side === "l" ? 1 : -1

  if (!foot) {
    const baseAnkle: V3 = [
      leg.restAnklePos[0] + defaultFloorOffset[0],
      restFloorY + defaultFloorOffset[1],
      leg.restAnklePos[2] + defaultFloorOffset[2],
    ]
    const wAnkle = hasRootDyn ? vAdd(qRotate(qRootDyn, baseAnkle), rootPos) : baseAnkle
    const kp = resolveKneePoleVec(undefined, side, qRootDyn, hasRootDyn)
    return {
      mode: "floor",
      hasExplicitIntent: false,
      ankleTarget: wAnkle,
      kneePole: kp.vec,
      explicitPoleRoll: false,
      footPitchDeg: defaultAnklePitchDeg,
      toeBendDeg: defaultToePitchDeg,
      groundContactW: 1,
      supportPoint: [wAnkle[0], 0, wAnkle[2]],
    }
  }

  const mode = foot.mode
  const kp = resolveKneePoleVec(foot.kneePole, side, qRootDyn, hasRootDyn)
  const offU: V3 = foot.offsetCm
    ? [foot.offsetCm[0] * CM_TO_U, foot.offsetCm[1] * CM_TO_U, foot.offsetCm[2] * CM_TO_U]
    : [0, 0, 0]

  if (mode === "kneel") {
    const kx = Array.isArray(foot.target) ? foot.target[0] * CM_TO_U : leg.restAnklePos[0]
    const kz = Array.isArray(foot.target) ? (foot.target.length === 2 ? foot.target[1] : foot.target[2]) * CM_TO_U : 0
    const localKnee: V3 = [kx + offU[0], 0.55 + Math.max(0, offU[1]), kz + offU[2]]
    const wKnee = hasRootDyn ? vAdd(qRotate(qRootDyn, localKnee), rootPos) : localKnee
    // Shin stretches backward (+Z) along floor with pointed instep
    const backDir = hasRootDyn ? qRotate(qRootDyn, [0, 0, 1]) : ([0, 0, 1] as V3)
    const wAnkle = vAdd(wKnee, vScale(backDir, leg.shinLen * 0.96))
    wAnkle[1] = 0.68
    return {
      mode: "kneel",
      hasExplicitIntent: true,
      ankleTarget: wAnkle,
      kneeFloorTarget: wKnee,
      kneePole: kp.vec,
      explicitPoleRoll: kp.explicitRoll,
      footPitchDeg: foot.footPitchDeg ?? -62,
      toeBendDeg: foot.toeBendDeg ?? 18,
      groundContactW: 1,
      supportPoint: [wKnee[0], 0, wKnee[2]],
    }
  }

  if (mode === "reach") {
    let wAnkle: V3 = [leg.restAnklePos[0], restFloorY + 3.0, leg.restAnklePos[2] - 2.0]
    if (typeof foot.target === "string") {
      const anc = profile.anchors[foot.target]
      if (anc) {
        const bIdx = bones.indexByJp.get(anc.boneJp)
        const bp = bIdx != null ? fk.pos.get(bIdx)! : ([0, 8, 0] as V3)
        const br = bIdx != null ? fk.rot.get(bIdx)! : IDENTITY
        const surf = vAdd(bp, qRotate(br, anc.localPos))
        const nrm = vNorm(qRotate(br, anc.localNormal))
        wAnkle = vAdd(surf, vScale(nrm, 0.35)) // outer ankle clearance so foot sole kisses surface without clipping
      }
    } else if (Array.isArray(foot.target)) {
      const lx = foot.target[0] * CM_TO_U
      const ly = foot.target.length >= 3 ? foot.target[1] * CM_TO_U : restFloorY
      const lz = (foot.target.length === 2 ? foot.target[1] : foot.target[2]) * CM_TO_U
      const localP: V3 = [lx, Math.max(0.25, ly), lz]
      wAnkle = hasRootDyn ? vAdd(qRotate(qRootDyn, localP), rootPos) : localP
    }
    const rotOff = hasRootDyn ? qRotate(qRootDyn, offU) : offU
    wAnkle = vAdd(wAnkle, rotOff)
    wAnkle[1] = Math.max(0.25, wAnkle[1])

    // Contact-with-other-leg check (e.g., tree pose ankle pressed to standing inner thigh): no floor support
    const autoPole = kp.explicitRoll
      ? kp
      : resolveKneePoleVec(wAnkle[0] * sSign > 3.5 ? "up" : "outward", side, qRootDyn, hasRootDyn)

    return {
      mode: "reach",
      hasExplicitIntent: true,
      ankleTarget: wAnkle,
      kneePole: autoPole.vec,
      explicitPoleRoll: autoPole.explicitRoll,
      footPitchDeg: foot.footPitchDeg ?? -20,
      toeBendDeg: foot.toeBendDeg ?? 0,
      groundContactW: 0,
    }
  }

  // mode === "floor"
  let fx = leg.restAnklePos[0]
  let fz = leg.restAnklePos[2]
  let fyOffset = 0
  if (Array.isArray(foot.target)) {
    fx = foot.target[0] * CM_TO_U
    if (foot.target.length === 2) {
      fz = foot.target[1] * CM_TO_U
    } else if (foot.target.length >= 3) {
      fyOffset = foot.target[1] * CM_TO_U
      fz = foot.target[2] * CM_TO_U
    }
  }
  const pitch = foot.footPitchDeg ?? defaultAnklePitchDeg
  const toeBend = foot.toeBendDeg ?? defaultToePitchDeg
  // Account for forefoot projection below ankle across 0..-175 deg plantarflexion (tiptoes & cobra instep)
  const toeDropU = pitch < 0 ? 2.15 * Math.max(0, Math.sin((Math.min(175, -pitch) * Math.PI) / 180)) : 0
  const minAnkleForPitch = 0.28 + toeDropU
  // Clamp floor height smoothly; flat sole stays near restFloorY, pointed tiptoe clears forefoot length above y=0
  const floorY = Math.max(minAnkleForPitch, restFloorY) + fyOffset
  const localAnkle: V3 = [fx + offU[0] + defaultFloorOffset[0], floorY + offU[1] + defaultFloorOffset[1], fz + offU[2] + defaultFloorOffset[2]]
  const wAnkle = hasRootDyn ? vAdd(qRotate(qRootDyn, localAnkle), rootPos) : localAnkle

  return {
    mode: "floor",
    hasExplicitIntent: true,
    ankleTarget: wAnkle,
    kneePole: kp.vec,
    explicitPoleRoll: kp.explicitRoll,
    footPitchDeg: pitch,
    toeBendDeg: toeBend,
    groundContactW: 1,
    supportPoint: [wAnkle[0], 0, wAnkle[2]],
  }
}

/** Smoothly blend Beat A and Beat B resolved foot goals (including contact weights). */
export function blendFootGoals(a: ResolvedFootGoal, b: ResolvedFootGoal, t: number): ResolvedFootGoal {
  const s = smoothstep01(t)
  const ankleTarget = vLerp(a.ankleTarget, b.ankleTarget, s)
  const footPitchDeg = a.footPitchDeg + (b.footPitchDeg - a.footPitchDeg) * s
  const mode = s < 0.5 ? a.mode : b.mode
  if (mode === "floor" && a.mode === "floor" && b.mode === "floor" && footPitchDeg < -10) {
    const toeDropU = 2.15 * Math.max(0, Math.sin((Math.min(175, -footPitchDeg) * Math.PI) / 180))
    ankleTarget[1] = Math.max(ankleTarget[1], 0.28 + toeDropU)
  }
  const kneePole = vNorm(vLerp(a.kneePole, b.kneePole, s))
  const groundContactW = a.groundContactW + (b.groundContactW - a.groundContactW) * s
  const supportPoint = a.supportPoint && b.supportPoint
    ? vLerp(a.supportPoint, b.supportPoint, s)
    : (a.supportPoint ?? b.supportPoint)
  return {
    mode,
    hasExplicitIntent: a.hasExplicitIntent || b.hasExplicitIntent,
    ankleTarget,
    kneeFloorTarget: a.kneeFloorTarget && b.kneeFloorTarget
      ? vLerp(a.kneeFloorTarget, b.kneeFloorTarget, s)
      : (s < 0.5 ? a.kneeFloorTarget : b.kneeFloorTarget),
    kneePole,
    explicitPoleRoll: a.explicitPoleRoll || b.explicitPoleRoll,
    footPitchDeg,
    toeBendDeg: a.toeBendDeg + (b.toeBendDeg - a.toeBendDeg) * s,
    groundContactW,
    supportPoint,
  }
}

// ------------------------------------------------------------------ 4. Multi-Contact CoM Support Polygon Balance

export interface SupportContactPoint {
  pos: V3
  weight: number
}

export interface MultiContactBalanceResult {
  deltaX: number
  deltaZ: number
  errX: number
  errZ: number
  supportCentroid: V3
  contactCount: number
}

/**
 * 2D convex-hull containment / nearest-point clamp on XZ support polygon.
 * Used when active contacts include feet, kneeling knees, and/or floor hands.
 */
function closestPointInConvexXZ(ptX: number, ptZ: number, poly: Array<{ x: number; z: number }>): { x: number; z: number; inside: boolean } {
  if (poly.length === 0) return { x: ptX, z: ptZ, inside: true }
  if (poly.length === 1) return { x: poly[0].x, z: poly[0].z, inside: false }
  if (poly.length === 2) {
    const ax = poly[0].x, az = poly[0].z
    const dx = poly[1].x - ax, dz = poly[1].z - az
    const len2 = dx * dx + dz * dz
    const u = len2 > 1e-6 ? Math.max(0, Math.min(1, ((ptX - ax) * dx + (ptZ - az) * dz) / len2)) : 0.5
    return { x: ax + dx * u, z: az + dz * u, inside: false }
  }

  // Andrew's monotone chain 2D convex hull in XZ
  const sorted = [...poly].sort((p, q) => p.x !== q.x ? p.x - q.x : p.z - q.z)
  const cross = (o: { x: number; z: number }, a: { x: number; z: number }, b: { x: number; z: number }) =>
    (a.x - o.x) * (b.z - o.z) - (a.z - o.z) * (b.x - o.x)
  const lower: typeof sorted = []
  for (const p of sorted) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop()
    lower.push(p)
  }
  const upper: typeof sorted = []
  for (let i = sorted.length - 1; i >= 0; i--) {
    const p = sorted[i]
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop()
    upper.push(p)
  }
  const hull = lower.slice(0, -1).concat(upper.slice(0, -1))
  if (hull.length < 3) {
    const cx = hull.reduce((s, p) => s + p.x, 0) / hull.length
    const cz = hull.reduce((s, p) => s + p.z, 0) / hull.length
    return { x: cx, z: cz, inside: false }
  }

  // Test interior (consistent winding sign)
  let inside = true
  for (let i = 0; i < hull.length; i++) {
    const a = hull[i]
    const b = hull[(i + 1) % hull.length]
    if (cross(a, b, { x: ptX, z: ptZ }) < -1e-4) {
      inside = false
      break
    }
  }
  if (inside) return { x: ptX, z: ptZ, inside: true }

  // Project onto nearest hull edge
  let bestX = hull[0].x, bestZ = hull[0].z, bestD2 = Infinity
  for (let i = 0; i < hull.length; i++) {
    const a = hull[i]
    const b = hull[(i + 1) % hull.length]
    const dx = b.x - a.x, dz = b.z - a.z
    const l2 = dx * dx + dz * dz
    const u = l2 > 1e-6 ? Math.max(0, Math.min(1, ((ptX - a.x) * dx + (ptZ - a.z) * dz) / l2)) : 0
    const px = a.x + dx * u, pz = a.z + dz * u
    const d2 = (ptX - px) * (ptX - px) + (ptZ - pz) * (ptZ - pz)
    if (d2 < bestD2) {
      bestD2 = d2
      bestX = px
      bestZ = pz
    }
  }
  return { x: bestX, z: bestZ, inside: false }
}

/**
 * Compute generalized CoM counter-balance correction from all active floor contacts.
 * - 1 contact (single-leg stance / high kick / tree pose): locks CoM over the planted stance point!
 * - 2 contacts (2 feet): biases inside line segment between feet with desiredOffset.
 * - 3-4 contacts (plank / push-up / downward dog / crawling): clamps CoM cleanly inside support hull
 *   ONLY if CoM drifts outside it (never pulls a horizontal push-up backward onto standing heels!).
 */
export function computeMultiContactBalance(
  profile: RigProfile,
  bones: PmxBones,
  fkPos: Map<number, V3>,
  fkRot: Map<number, V3 extends never ? never : Quat>,
  contacts: SupportContactPoint[],
  desiredStandOffset: V3,
): MultiContactBalanceResult | null {
  const com = computeBodyCom(profile, bones, fkPos, fkRot)
  if (!com) return null

  const active = contacts.filter((c) => c.weight > 0.15)
  if (active.length === 0) return null

  let wSum = 0
  let cx = 0
  let cz = 0
  for (const c of active) {
    cx += c.pos[0] * c.weight
    cz += c.pos[2] * c.weight
    wSum += c.weight
  }
  const centroid: V3 = [cx / wSum, 0, cz / wSum]

  // Single-leg stance (e.g. high side kick / tree pose): shift CoM cleanly over planted stance foot
  if (active.length === 1) {
    const p = active[0].pos
    const errX = p[0] - com[0]
    const errZ = (p[2] - 0.15) - com[2]
    const maxCorr = 3.6
    const deltaX = Math.max(-maxCorr, Math.min(maxCorr, errX * 0.78))
    const deltaZ = Math.max(-maxCorr * 0.7, Math.min(maxCorr * 0.7, errZ * 0.65))
    return { deltaX, deltaZ, errX, errZ, supportCentroid: centroid, contactCount: 1 }
  }

  // 3 or 4 ground contacts (push-up / downward dog / quadruped): hull containment only
  if (active.length >= 3) {
    const clamped = closestPointInConvexXZ(
      com[0],
      com[2],
      active.map((c) => ({ x: c.pos[0], z: c.pos[2] })),
    )
    if (clamped.inside) {
      return { deltaX: 0, deltaZ: 0, errX: 0, errZ: 0, supportCentroid: centroid, contactCount: active.length }
    }
    const errX = clamped.x - com[0]
    const errZ = clamped.z - com[2]
    const deltaX = Math.max(-1.8, Math.min(1.8, errX * 0.55))
    const deltaZ = Math.max(-1.8, Math.min(1.8, errZ * 0.55))
    return { deltaX, deltaZ, errX, errZ, supportCentroid: centroid, contactCount: active.length }
  }

  // 2 contacts (standard bipedal or kneel+foot): blend towards target point inside segment
  const targetX = centroid[0] + desiredStandOffset[0]
  const targetZ = centroid[2] + desiredStandOffset[2]
  const errX = targetX - com[0]
  const errZ = targetZ - com[2]
  const maxCorr = 2.6
  return {
    deltaX: Math.max(-maxCorr, Math.min(maxCorr, errX * 0.68)),
    deltaZ: Math.max(-maxCorr * 0.65, Math.min(maxCorr * 0.65, errZ * 0.55)),
    errX,
    errZ,
    supportCentroid: centroid,
    contactCount: 2,
  }
}

/**
 * motion-synergies.ts — Anatomical Motor Synergies + Real-Time CoM Counter-Balance.
 *
 * 1. 10 whole-body motor synergies (eigen-poses) that couple pelvis, spine, head,
 *    shoulders, and idle arms so LLMs compose expressive silhouettes instead of
 *    isolated bone channels.
 * 2. Real-time Center-of-Mass (CoM) evaluation using `profile.massProxy`, feeding
 *    pelvis XZ counter-shift and idle-arm counter-balance back into Leg IK.
 */

import type { PmxBones } from "./pmx-bones.ts"
import type { Quat, RigProfile, V3 } from "./rig-profile.ts"

export type SynergyName =
  | "contrapposto_l"
  | "contrapposto_r"
  | "shy_inward"
  | "confident_open"
  | "coy_lean"
  | "relaxed_slouch"
  | "alert_ready"
  | "bashful_twist"
  | "elated_lift"
  | "weary_heavy"

export type SynergyWeights = Partial<Record<SynergyName, number>>

export interface SynergyPoseDelta {
  weightShift: number
  squat: number
  hipYawDeg: number
  curl: number
  twist: number
  lean: number
  headTiltDeg: number
  headPitchDeg: number
  headYawDeg: number
  shoulderLiftDeg: number
  shoulderProtractDeg: number
  idleArmOutDeg: number
  idleArmBackDeg: number
  idleFingerCurlBias: number
  breathScale: number
}

const ZERO_DELTA: SynergyPoseDelta = {
  weightShift: 0,
  squat: 0,
  hipYawDeg: 0,
  curl: 0,
  twist: 0,
  lean: 0,
  headTiltDeg: 0,
  headPitchDeg: 0,
  headYawDeg: 0,
  shoulderLiftDeg: 0,
  shoulderProtractDeg: 0,
  idleArmOutDeg: 0,
  idleArmBackDeg: 0,
  idleFingerCurlBias: 0,
  breathScale: 1,
}

const SYNERGY_PRESETS: Record<SynergyName, Partial<SynergyPoseDelta>> = {
  contrapposto_l: {
    weightShift: 0.62,
    squat: 0.04,
    hipYawDeg: 7,
    curl: -0.04,
    twist: -0.10,
    lean: 0.14,
    headTiltDeg: -7,
    shoulderLiftDeg: -1.5,
    idleArmOutDeg: 5,
    idleArmBackDeg: 3,
  },
  contrapposto_r: {
    weightShift: -0.62,
    squat: 0.04,
    hipYawDeg: -7,
    curl: -0.04,
    twist: 0.10,
    lean: -0.14,
    headTiltDeg: 7,
    shoulderLiftDeg: -1.5,
    idleArmOutDeg: 5,
    idleArmBackDeg: 3,
  },
  shy_inward: {
    squat: 0.06,
    curl: 0.16,
    headTiltDeg: 8,
    headPitchDeg: 7,
    shoulderLiftDeg: 3.5,
    shoulderProtractDeg: 7.5,
    idleArmOutDeg: -4,
    idleArmBackDeg: -6,
    idleFingerCurlBias: 0.18,
  },
  confident_open: {
    squat: 0.0,
    curl: -0.16,
    headPitchDeg: -4,
    shoulderLiftDeg: -2.0,
    shoulderProtractDeg: -6.0,
    idleArmOutDeg: 8,
    idleArmBackDeg: 5,
    idleFingerCurlBias: -0.06,
  },
  coy_lean: {
    weightShift: 0.25,
    squat: 0.05,
    curl: 0.22,
    twist: 0.10,
    headTiltDeg: -10,
    headPitchDeg: -6,
    idleArmOutDeg: 4,
    idleArmBackDeg: 8,
  },
  relaxed_slouch: {
    weightShift: -0.22,
    squat: 0.05,
    curl: 0.12,
    lean: -0.06,
    headTiltDeg: 4,
    headPitchDeg: 3,
    shoulderLiftDeg: -3.5,
    shoulderProtractDeg: 3.0,
    idleFingerCurlBias: -0.08,
    breathScale: 1.35,
  },
  alert_ready: {
    squat: 0.16,
    curl: 0.14,
    headPitchDeg: -4,
    shoulderLiftDeg: 2.0,
    shoulderProtractDeg: 4.0,
    idleArmOutDeg: 10,
    idleArmBackDeg: 6,
    idleFingerCurlBias: 0.25,
  },
  bashful_twist: {
    weightShift: 0.35,
    hipYawDeg: -16,
    twist: 0.28,
    curl: 0.06,
    headTiltDeg: -8,
    headYawDeg: -10,
    shoulderProtractDeg: 4.5,
    idleFingerCurlBias: 0.12,
  },
  elated_lift: {
    squat: 0.0,
    curl: -0.20,
    headTiltDeg: -5,
    headPitchDeg: -7,
    shoulderLiftDeg: 4.0,
    shoulderProtractDeg: -4.0,
    idleArmOutDeg: 12,
    idleArmBackDeg: 4,
    idleFingerCurlBias: -0.10,
    breathScale: 1.2,
  },
  weary_heavy: {
    squat: 0.09,
    curl: 0.28,
    headPitchDeg: 10,
    shoulderLiftDeg: -5.0,
    shoulderProtractDeg: 6.5,
    idleArmOutDeg: -2,
    idleArmBackDeg: -4,
    idleFingerCurlBias: -0.12,
    breathScale: 1.45,
  },
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))

export function evaluateSynergies(synergy?: SynergyWeights): SynergyPoseDelta {
  if (!synergy) return { ...ZERO_DELTA }
  const entries = Object.entries(synergy).filter(([, w]) => typeof w === "number" && Math.abs(w) > 1e-4)
  if (entries.length === 0) return { ...ZERO_DELTA }

  // Normalize excess total weight (> 1.35) so stacking 3+ synergies never explodes ROM
  const totalAbs = entries.reduce((acc, [, w]) => acc + Math.max(0, w ?? 0), 0)
  const norm = totalAbs > 1.35 ? 1.35 / totalAbs : 1.0

  const acc: SynergyPoseDelta = { ...ZERO_DELTA }
  let breathDeltaSum = 0
  for (const [key, rawW] of entries) {
    const preset = SYNERGY_PRESETS[key as SynergyName]
    if (!preset) continue
    const w = clamp(rawW ?? 0, 0, 1.5) * norm
    acc.weightShift += (preset.weightShift ?? 0) * w
    acc.squat += (preset.squat ?? 0) * w
    acc.hipYawDeg += (preset.hipYawDeg ?? 0) * w
    acc.curl += (preset.curl ?? 0) * w
    acc.twist += (preset.twist ?? 0) * w
    acc.lean += (preset.lean ?? 0) * w
    acc.headTiltDeg += (preset.headTiltDeg ?? 0) * w
    acc.headPitchDeg += (preset.headPitchDeg ?? 0) * w
    acc.headYawDeg += (preset.headYawDeg ?? 0) * w
    acc.shoulderLiftDeg += (preset.shoulderLiftDeg ?? 0) * w
    acc.shoulderProtractDeg += (preset.shoulderProtractDeg ?? 0) * w
    acc.idleArmOutDeg += (preset.idleArmOutDeg ?? 0) * w
    acc.idleArmBackDeg += (preset.idleArmBackDeg ?? 0) * w
    acc.idleFingerCurlBias += (preset.idleFingerCurlBias ?? 0) * w
    if (preset.breathScale != null) breathDeltaSum += (preset.breathScale - 1) * w
  }

  acc.weightShift = clamp(acc.weightShift, -1.0, 1.0)
  acc.squat = clamp(acc.squat, 0.0, 1.0)
  acc.hipYawDeg = clamp(acc.hipYawDeg, -35, 35)
  acc.curl = clamp(acc.curl, -0.8, 0.8)
  acc.twist = clamp(acc.twist, -0.8, 0.8)
  acc.lean = clamp(acc.lean, -0.8, 0.8)
  acc.headTiltDeg = clamp(acc.headTiltDeg, -24, 24)
  acc.headPitchDeg = clamp(acc.headPitchDeg, -22, 22)
  acc.headYawDeg = clamp(acc.headYawDeg, -28, 28)
  acc.shoulderLiftDeg = clamp(acc.shoulderLiftDeg, -8, 10)
  acc.shoulderProtractDeg = clamp(acc.shoulderProtractDeg, -10, 12)
  acc.idleArmOutDeg = clamp(acc.idleArmOutDeg, -8, 18)
  acc.idleArmBackDeg = clamp(acc.idleArmBackDeg, -10, 14)
  acc.idleFingerCurlBias = clamp(acc.idleFingerCurlBias, -0.25, 0.35)
  acc.breathScale = clamp(1 + breathDeltaSum, 0.6, 1.8)
  return acc
}

function qRotateVec(q: Quat, v: V3): V3 {
  const x = q.x, y = q.y, z = q.z, w = q.w
  const ix = w * v[0] + y * v[2] - z * v[1]
  const iy = w * v[1] + z * v[0] - x * v[2]
  const iz = w * v[2] + x * v[1] - y * v[0]
  const iw = -x * v[0] - y * v[1] - z * v[2]
  return [
    ix * w + iw * -x + iy * -z - iz * -y,
    iy * w + iw * -y + iz * -x - ix * -z,
    iz * w + iw * -z + ix * -y - iy * -x,
  ]
}

export function computeBodyCom(
  profile: RigProfile,
  bones: PmxBones,
  fkPos: Map<number, V3>,
  fkRot: Map<number, Quat>,
): V3 | null {
  if (!profile.massProxy || profile.massProxy.length === 0) return null
  let sumX = 0, sumY = 0, sumZ = 0, sumM = 0
  for (const node of profile.massProxy) {
    const idx = bones.indexByJp.get(node.boneJp)
    if (idx == null) continue
    const bp = fkPos.get(idx)
    const br = fkRot.get(idx)
    if (!bp || !br) continue
    const off = qRotateVec(br, node.localOffset)
    sumX += (bp[0] + off[0]) * node.massRatio
    sumY += (bp[1] + off[1]) * node.massRatio
    sumZ += (bp[2] + off[2]) * node.massRatio
    sumM += node.massRatio
  }
  if (sumM <= 1e-5) return null
  return [sumX / sumM, sumY / sumM, sumZ / sumM]
}

export function computeComCounterBalance(
  com: V3,
  footCenter: V3,
  desiredOffsetX: number,
  desiredOffsetZ = -0.35,
): { deltaX: number; deltaZ: number; errX: number; errZ: number } {
  const desiredX = footCenter[0] + desiredOffsetX
  const desiredZ = footCenter[2] + desiredOffsetZ
  const errX = desiredX - com[0]
  const errZ = desiredZ - com[2]
  // Softly damped counter-shift so pelvis pulls CoM back inside the support polygon
  const deltaX = clamp(errX * 0.65, -1.65, 1.65)
  const deltaZ = clamp(errZ * 0.65, -1.65, 1.65)
  return { deltaX, deltaZ, errX, errZ }
}

/**
 * motion-timing.ts — Causal Event Timeline + Fitts's Law Auto-Timing.
 *
 * Frees the LLM from guessing brittle absolute timestamps:
 *  - Computes physically realistic transition durations via Fitts's Law using real
 *    3D anchor travel distance & target precision width + torso/squat angular velocity.
 *  - Supports semantic duration presets ("snap" | "brisk" | "natural" | "lingering"),
 *    apex holds ("none" | "beat" | "long" | seconds), and causal overlap (`after.overlap`).
 *  - Preserves explicit `at` timestamps 100% verbatim for backward compatibility while
 *    flagging physically extreme hand velocities (>180 cm/s) as non-fatal warnings.
 */

import type { PmxBones } from "./pmx-bones.ts"
import type { RigProfile, V3 } from "./rig-profile.ts"
import { resolveLabanEffort, type EffortStyle, type InitiationSource, type LabanEffort } from "./motion-lma.ts"
import type { SynergyWeights } from "./motion-synergies.ts"

export type DurationPreset = number | "snap" | "brisk" | "natural" | "lingering"
export type HoldPreset = number | "none" | "beat" | "long"

export interface CausalAfter {
  /** Optional beat index to sequence after (defaults to previous beat) */
  beatIndex?: number
  /** Overlap fraction [0..0.6] into previous beat's transition (e.g. 0.25 = start 25% early) */
  overlap?: number
}

export interface TimelineHandSpec {
  mode: "rest" | "reach" | "floor"
  target?: string | V3 | [number, number]
  offsetCm?: V3
}

export interface TimelineBeatInput {
  at?: number
  duration?: DurationPreset
  hold?: HoldPreset
  after?: CausalAfter
  effort?: EffortStyle
  lma?: LabanEffort
  initiate?: InitiationSource
  synergy?: SynergyWeights
  passThrough?: boolean
  stance?: { weightShift?: number; squat?: number; hipYawDeg?: number }
  spine?: { curl?: number; twist?: number; lean?: number }
  hand_l?: TimelineHandSpec
  hand_r?: TimelineHandSpec
  gaze?: { target?: string; headTiltDeg?: number; headPitchDeg?: number }
  face?: Record<string, number>
}

export interface ResolvedTimeline<T extends TimelineBeatInput> {
  beats: Array<T & { at: number }>
  warnings: string[]
}

const DURATION_MUL: Record<Exclude<DurationPreset, number>, number> = {
  snap: 0.65,
  brisk: 0.80,
  natural: 1.0,
  lingering: 1.45,
}

const HOLD_SEC: Record<Exclude<HoldPreset, number>, number> = {
  none: 0,
  beat: 0.35,
  long: 0.85,
}

const PRECISION_ANCHORS = new Set([
  "cheek_l", "cheek_r", "mouth", "chin", "forehead",
  "waist_side_l", "waist_side_r", "hip_side_l", "hip_side_r",
  "chest_center", "heart", "chest_l", "chest_r",
])

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))

function approxHandWorldPos(
  hand: TimelineHandSpec | undefined,
  side: "l" | "r",
  profile: RigProfile,
  restWorld: Map<number, V3>,
  bones: PmxBones,
): V3 {
  if (!hand || hand.mode === "rest" || (!hand.target && hand.mode !== "floor")) {
    const wIdx = bones.indexByJp.get(side === "l" ? "左手首" : "右手首")
    return wIdx != null ? (restWorld.get(wIdx) ?? [0, 12, 0]) : [0, 12, 0]
  }
  let p: V3
  if (hand.mode === "floor") {
    const sSign = side === "l" ? 1 : -1
    if (Array.isArray(hand.target)) {
      const xCm = hand.target[0]
      const yCm = hand.target.length >= 3 ? hand.target[1] : 0
      const zCm = hand.target.length >= 3 ? (hand.target[2] ?? -42) : hand.target[1]
      p = [xCm / 8, yCm / 8 + 0.22, zCm / 8]
    } else {
      p = [sSign * 22 / 8, 0.22, -42 / 8]
    }
  } else if (Array.isArray(hand.target)) {
    p = hand.target.length >= 3
      ? [hand.target[0], hand.target[1], hand.target[2] ?? 0]
      : [hand.target[0], 0, hand.target[1]]
  } else {
    const anc = hand.target ? profile.anchors[hand.target] : undefined
    if (!anc) {
      const wIdx = bones.indexByJp.get(side === "l" ? "左手首" : "右手首")
      p = wIdx != null ? (restWorld.get(wIdx) ?? [0, 12, 0]) : [0, 12, 0]
    } else {
      const bIdx = bones.indexByJp.get(anc.boneJp)
      const bp = bIdx != null ? (restWorld.get(bIdx) ?? [0, 15, 0]) : [0, 15, 0]
      p = [bp[0] + anc.localPos[0], bp[1] + anc.localPos[1], bp[2] + anc.localPos[2]]
    }
  }
  if (hand.offsetCm) {
    return [p[0] + hand.offsetCm[0] / 8, p[1] + hand.offsetCm[1] / 8, p[2] + hand.offsetCm[2] / 8]
  }
  return p
}

function fittsDurationForHand(
  prevHand: TimelineHandSpec | undefined,
  nextHand: TimelineHandSpec | undefined,
  side: "l" | "r",
  profile: RigProfile,
  restWorld: Map<number, V3>,
  bones: PmxBones,
): { sec: number; distCm: number } {
  const pA = approxHandWorldPos(prevHand, side, profile, restWorld, bones)
  const pB = approxHandWorldPos(nextHand, side, profile, restWorld, bones)
  const distUnits = Math.hypot(pB[0] - pA[0], pB[1] - pA[1], pB[2] - pA[2])
  const distCm = distUnits * 8.0
  if (distCm < 1.5) return { sec: 0, distCm }

  const tgt = nextHand?.mode === "reach" && typeof nextHand.target === "string" ? nextHand.target : ""
  const widthCm = PRECISION_ANCHORS.has(tgt) ? 4.0 : 18.0
  const sec = 0.14 + 0.16 * Math.log2(distCm / widthCm + 1)
  return { sec, distCm }
}

function estimateBodyDuration(prev: TimelineBeatInput, next: TimelineBeatInput): number {
  const dSquat = Math.abs((next.stance?.squat ?? 0) - (prev.stance?.squat ?? 0))
  const dShift = Math.abs((next.stance?.weightShift ?? 0) - (prev.stance?.weightShift ?? 0))
  const dYaw = Math.abs((next.stance?.hipYawDeg ?? 0) - (prev.stance?.hipYawDeg ?? 0))
  const dCurl = Math.abs((next.spine?.curl ?? 0) - (prev.spine?.curl ?? 0))
  const dTwist = Math.abs((next.spine?.twist ?? 0) - (prev.spine?.twist ?? 0))
  const dLean = Math.abs((next.spine?.lean ?? 0) - (prev.spine?.lean ?? 0))
  const dHead = Math.max(
    Math.abs((next.gaze?.headTiltDeg ?? 0) - (prev.gaze?.headTiltDeg ?? 0)),
    Math.abs((next.gaze?.headPitchDeg ?? 0) - (prev.gaze?.headPitchDeg ?? 0)),
  )

  return Math.max(
    dSquat * 0.72,
    dShift * 0.45,
    dYaw / 120,
    (dCurl * 38) / 90,
    (dTwist * 36) / 110,
    (dLean * 24) / 80,
    dHead / 120,
  )
}

function resolveHoldSec(hold: HoldPreset | undefined): number {
  if (hold == null) return 0
  if (typeof hold === "number") return Math.max(0, hold)
  return HOLD_SEC[hold] ?? 0
}

export function resolveTimeline<T extends TimelineBeatInput>(
  rawBeats: T[],
  profile: RigProfile,
  restWorld: Map<number, V3>,
  bones: PmxBones,
): ResolvedTimeline<T> {
  if (rawBeats.length === 0) return { beats: [], warnings: [] }

  const warnings: string[] = []
  const allExplicitAt = rawBeats.every((b) => typeof b.at === "number" && Number.isFinite(b.at))
  const hasAnyHold = rawBeats.some((b) => resolveHoldSec(b.hold) > 0)

  // Fast path: purely legacy explicit timestamps without holds — preserve order & check speed
  if (allExplicitAt && !hasAnyHold) {
    const sorted = [...rawBeats]
      .map((b) => ({ ...b, at: b.at as number }))
      .sort((a, b) => a.at - b.at)
    for (let i = 1; i < sorted.length; i++) {
      const span = sorted[i].at - sorted[i - 1].at
      if (span <= 1e-4) continue
      const e = resolveLabanEffort(sorted[i].effort, sorted[i].lma)
      if (e.time > 0.45) continue
      const hL = fittsDurationForHand(sorted[i - 1].hand_l, sorted[i].hand_l, "l", profile, restWorld, bones)
      const hR = fittsDurationForHand(sorted[i - 1].hand_r, sorted[i].hand_r, "r", profile, restWorld, bones)
      const maxDistCm = Math.max(hL.distCm, hR.distCm)
      const speedCmS = maxDistCm / span
      if (speedCmS > 180) {
        const recSpan = Number(Math.max(hL.sec, hR.sec, 0.35).toFixed(2))
        warnings.push(
          `beat[${i}] (at=${sorted[i].at.toFixed(2)}s) hand speed=${Math.round(speedCmS)}cm/s (>180cm/s); recommended span >= ${recSpan}s`,
        )
      }
    }
    return { beats: sorted, warnings }
  }

  // Causal + Fitts auto-timing resolution
  const resolved: Array<T & { at: number }> = []
  const endAtByInputIdx: number[] = []
  const transDurByInputIdx: number[] = []

  for (let i = 0; i < rawBeats.length; i++) {
    const b = rawBeats[i]
    let at: number
    let transDur = 0.4

    if (i === 0) {
      at = typeof b.at === "number" && Number.isFinite(b.at) ? Math.max(0, b.at) : 0
    } else {
      const refIdx = b.after?.beatIndex != null
        ? clamp(Math.floor(b.after.beatIndex), 0, i - 1)
        : i - 1
      const prevBeat = rawBeats[refIdx]
      const prevEndAt = endAtByInputIdx[refIdx] ?? 0
      const prevTrans = transDurByInputIdx[refIdx] ?? 0.4

      if (typeof b.at === "number" && Number.isFinite(b.at)) {
        at = Math.max(prevEndAt, b.at)
        transDur = Math.max(0.05, at - prevEndAt)
      } else if (typeof b.duration === "number" && Number.isFinite(b.duration)) {
        transDur = Math.max(0.08, b.duration)
        const overlap = clamp(b.after?.overlap ?? 0, 0, 0.6)
        at = Math.max(0, prevEndAt - overlap * prevTrans) + transDur
      } else {
        const hL = fittsDurationForHand(prevBeat.hand_l, b.hand_l, "l", profile, restWorld, bones)
        const hR = fittsDurationForHand(prevBeat.hand_r, b.hand_r, "r", profile, restWorld, bones)
        const tBody = estimateBodyDuration(prevBeat, b)
        const baseDur = Math.max(hL.sec, hR.sec, tBody, 0.24)
        const lma = resolveLabanEffort(b.effort, b.lma)
        const lmaScale = Math.pow(2, -0.42 * lma.time + 0.22 * lma.weight)
        const presetMul = typeof b.duration === "string" ? (DURATION_MUL[b.duration] ?? 1.0) : 1.0
        transDur = clamp(baseDur * lmaScale * presetMul, 0.18, 2.8)

        const overlap = clamp(b.after?.overlap ?? 0, 0, 0.6)
        at = Math.max(0, prevEndAt - overlap * prevTrans) + transDur
      }
    }

    const overlapFlag = (b.after?.overlap ?? 0) > 0.05
    const entry = {
      ...b,
      at: Number(at.toFixed(3)),
      ...(overlapFlag && b.passThrough == null ? { passThrough: true } : {}),
    }
    resolved.push(entry)

    const holdSec = resolveHoldSec(b.hold)
    if (holdSec > 0.02) {
      const holdAt = Number((at + holdSec).toFixed(3))
      resolved.push({
        ...b,
        at: holdAt,
        passThrough: false,
      })
      endAtByInputIdx.push(holdAt)
    } else {
      endAtByInputIdx.push(entry.at)
    }
    transDurByInputIdx.push(transDur)
  }

  resolved.sort((a, b) => a.at - b.at)
  return { beats: resolved, warnings }
}

/**
 * motion-lma.ts — Laban Movement Analysis (LMA) Effort + Initiation Source Wave Propagation.
 *
 * Maps acting/performance vocabulary (Weight, Time, Space, Flow + Initiation Source)
 * onto continuous 2nd-order spring-damper parameters (f, z, r), spherical arc bulge,
 * gravitational pelvis compression, and body-layer lead/follow phase offsets.
 */

export type EffortStyle = "soft" | "snappy" | "bouncy" | "heavy"

export interface LabanEffort {
  /** -1 = Light/floaty ... +1 = Strong/heavy grounded compression */
  weight?: number
  /** -1 = Sustained/lingering ... +1 = Sudden/explosive */
  time?: number
  /** -1 = Indirect/sweeping arc ... +1 = Direct/focused line */
  space?: number
  /** -1 = Bound/controlled ... +1 = Free/whippy overshoot */
  flow?: number
}

export type InitiationSource =
  | "eyes"
  | "head"
  | "chest"
  | "hip"
  | "hand_l"
  | "hand_r"

export interface PhaseLeads {
  eye: number
  head: number
  stance: number
  spine: number
  arm: number
  hand: number
}

export interface LmaSolvedParams {
  effort: Required<LabanEffort>
  spring: { f: number; z: number; r: number }
  bulgeScale: number
  bounceGain: number
  leads: PhaseLeads
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))

const EFFORT_TO_LMA: Record<EffortStyle, Required<LabanEffort>> = {
  soft:   { weight: -0.4, time: -0.5, space: -0.2, flow:  0.2 },
  snappy: { weight:  0.2, time:  0.8, space:  0.6, flow:  0.1 },
  bouncy: { weight: -0.5, time:  0.4, space: -0.4, flow:  0.8 },
  heavy:  { weight:  0.8, time: -0.4, space:  0.2, flow: -0.3 },
}

const INITIATION_BASE_LEADS: Record<InitiationSource, PhaseLeads> = {
  eyes:   { eye: +0.12, head: +0.06, stance: +0.04, spine:  0.00, arm: -0.05, hand: -0.09 },
  head:   { eye: +0.08, head: +0.10, stance: +0.01, spine: +0.03, arm: -0.05, hand: -0.10 },
  chest:  { eye: +0.02, head: -0.04, stance: -0.02, spine: +0.08, arm: -0.04, hand: -0.09 },
  hip:    { eye: -0.04, head: -0.08, stance: +0.10, spine: +0.03, arm: -0.06, hand: -0.12 },
  hand_l: { eye: +0.04, head: -0.02, stance: -0.06, spine: -0.03, arm: +0.07, hand: +0.04 },
  hand_r: { eye: +0.04, head: -0.02, stance: -0.06, spine: -0.03, arm: +0.07, hand: +0.04 },
}

export const LEGACY_EFFORT_SPRING: Record<EffortStyle, { f: number; z: number; r: number }> = {
  soft:   { f: 1.8, z: 0.95, r:  0.0 },
  snappy: { f: 3.4, z: 0.65, r:  1.2 },
  bouncy: { f: 2.8, z: 0.48, r:  0.6 },
  heavy:  { f: 1.4, z: 0.85, r: -0.4 },
}

export const LEGACY_EFFORT_EASE: Record<EffortStyle, (t: number) => number> = {
  soft:   (t) => t * t * (3 - 2 * t),
  snappy: (t) => 1 - Math.pow(1 - t, 3),
  bouncy: (t) => {
    const s = t * t * (3 - 2 * t)
    return s + 0.08 * Math.sin(Math.PI * t) * Math.sin(2 * Math.PI * t)
  },
  heavy:  (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
}

export function resolveLabanEffort(effort?: EffortStyle, lma?: LabanEffort): Required<LabanEffort> {
  const base = EFFORT_TO_LMA[effort ?? "soft"]
  return {
    weight: clamp(lma?.weight ?? base.weight, -1, 1),
    time:   clamp(lma?.time   ?? base.time,   -1, 1),
    space:  clamp(lma?.space  ?? base.space,  -1, 1),
    flow:   clamp(lma?.flow   ?? base.flow,   -1, 1),
  }
}

export function solveLmaParams(
  effort?: EffortStyle,
  lma?: LabanEffort,
  initiate?: InitiationSource,
): LmaSolvedParams {
  const e = resolveLabanEffort(effort, lma)
  const hasExplicitLma = Boolean(
    lma && (lma.weight != null || lma.time != null || lma.space != null || lma.flow != null),
  )

  const spring = hasExplicitLma
    ? {
        f: clamp(2.2 * Math.pow(2, 0.65 * e.time - 0.25 * e.weight), 1.1, 4.0),
        z: clamp(0.82 - 0.34 * e.flow + 0.12 * e.weight, 0.38, 1.15),
        r: clamp(0.4 * e.time - 0.9 * e.weight, -1.2, 1.4),
      }
    : LEGACY_EFFORT_SPRING[effort ?? "soft"]

  const bulgeScale = clamp(0.16 - 0.12 * e.space, 0.03, 0.32)
  const bounceGain = 0.35 * (1 + 0.6 * e.weight)

  const baseLeads = INITIATION_BASE_LEADS[initiate ?? "eyes"]
  // Faster time compresses inter-segment wave propagation delay smoothly
  const lagScale = clamp(1 - 0.30 * e.time, 0.60, 1.35)
  const leads: PhaseLeads = {
    eye:    baseLeads.eye * lagScale,
    head:   baseLeads.head * lagScale,
    stance: baseLeads.stance * lagScale,
    spine:  baseLeads.spine * lagScale,
    arm:    baseLeads.arm * lagScale,
    hand:   baseLeads.hand * lagScale,
  }

  return { effort: e, spring, bulgeScale, bounceGain, leads }
}

export function lerpPhaseLeads(a: PhaseLeads, b: PhaseLeads, t: number): PhaseLeads {
  const s = clamp(t, 0, 1)
  return {
    eye:    a.eye    + (b.eye    - a.eye)    * s,
    head:   a.head   + (b.head   - a.head)   * s,
    stance: a.stance + (b.stance - a.stance) * s,
    spine:  a.spine  + (b.spine  - a.spine)  * s,
    arm:    a.arm    + (b.arm    - a.arm)    * s,
    hand:   a.hand   + (b.hand   - a.hand)   * s,
  }
}

export function evalLmaEase(rawT: number, effort?: EffortStyle, lma?: LabanEffort): number {
  const t = clamp(rawT, 0, 1)
  if (!lma || (lma.time == null && lma.flow == null && lma.weight == null)) {
    return LEGACY_EFFORT_EASE[effort ?? "soft"](t)
  }
  const e = resolveLabanEffort(effort, lma)
  // Smoothstep baseline blended with power skew from Time & Weight + subtle overshoot from Free Flow
  const smooth = t * t * (3 - 2 * t)
  const fastOut = 1 - Math.pow(1 - t, 2.6)
  const slowInOut = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2

  let base = smooth
  if (e.time > 0) {
    base = smooth + (fastOut - smooth) * e.time
  } else if (e.time < 0) {
    base = smooth + (slowInOut - smooth) * (-e.time)
  }
  if (e.weight > 0.2) {
    // Heavy anticipation dip in early phase
    base -= 0.05 * e.weight * Math.sin(Math.PI * t) * (1 - t)
  }
  if (e.flow > 0.25) {
    // Free flow gentle rhythmic follow-through ripple
    base += 0.07 * e.flow * Math.sin(Math.PI * t) * Math.sin(2 * Math.PI * t)
  }
  return clamp(base, -0.08, 1.08)
}

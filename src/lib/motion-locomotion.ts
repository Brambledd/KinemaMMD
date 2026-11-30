/**
 * motion-locomotion.ts — Biomechanical Running Gait & Emergency Brake Dynamics.
 *
 * Instead of symmetric sine circles, derives running legs from the 4 canonical
 * animation/biomechanics phases (Contact -> Absorption/Heel-Kick -> Push-Off/Knee-Drive -> Flight Peak)
 * using cubic Catmull-Rom joint-angle curves (with real 110° heel-kick behind glutes and
 * ~1.0m athletic stride), paired with world-space stance pinning (0cm sliding) and
 * deceleration-driven emergency brake mechanics.
 */

import type { V3 } from "./rig-profile.ts"

export type GaitMode = "idle" | "walk" | "run" | "brake" | "recover"

export interface LocomotionBeat {
  /** World-space ground placement [x, z] in model units (1u ≈ 8cm) */
  pos?: [number, number]
  /** Facing yaw in degrees (0 = camera -Z, +90 = model +X / screen right, -90 = -X / screen left) */
  yawDeg?: number
  /** Gait entering/at this beat */
  gait?: GaitMode
  /** Optional stride frequency override (steps/sec, default ~2.9 for run) */
  cadence?: number
}

export interface LocomotionFrame {
  rootPos: V3
  rootYawDeg: number
  speed: number
  accelFwd: number
  runW: number
  walkW: number
  brakeW: number
  recoverW: number
  stridePhase: number
  /** Pelvis vertical offset relative to standing height (u) */
  centerYOffset: number
  /** Additional forward(+) / backward(-) torso pitch from sprint lean & braking inertia (deg) */
  torsoPitchDeg: number
  /** Pelvis yaw twist (deg, +left/-right) */
  pelvisYawDeg: number
  /** Counter-twist on upper torso (deg, +left/-right) */
  chestTwistDeg: number
  /** Pelvis lateral roll (deg, +left/-right) */
  pelvisRollDeg: number
  /** Root-local foot target offsets [dx, dy, dz] relative to rest ankle */
  footOffsetL: V3
  footOffsetR: V3
  /** Foot pitch in degrees (+toe up heel-strike, -toe down plantarflex) */
  anklePitchL: number
  anklePitchR: number
  /** Blending weight [0..1] for ankle orientation: 0 = level with ground plane (stance), 1 = follow trailing shin (mid-air swing) */
  ankleShinFollowL: number
  ankleShinFollowR: number
  /** Forefoot toe bend in degrees (+curl upward during push-off) */
  toePitchL: number
  toePitchR: number
  /** Contralateral arm swing / brake flare parameters + desired palm orientation mode */
  armSwingL: { fwdDeg: number; outDeg: number; elbowDeg: number; fistWeight: number; palmMode: "inward" | "brake_open" }
  armSwingR: { fwdDeg: number; outDeg: number; elbowDeg: number; fistWeight: number; palmMode: "inward" | "brake_open" }
}

const DEG = Math.PI / 180
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))
const smooth01 = (x: number) => {
  const t = clamp(x, 0, 1)
  return t * t * (3 - 2 * t)
}

function lerpAngleDeg(a: number, b: number, t: number): number {
  const d = ((b - a + 540) % 360) - 180
  return a + d * t
}

function yawToFwdRight(yawDeg: number): { fwd: [number, number]; right: [number, number] } {
  const rad = yawDeg * DEG
  return {
    fwd: [Math.sin(rad), -Math.cos(rad)],
    right: [-Math.cos(rad), -Math.sin(rad)],
  }
}

function worldDeltaToLocalOffset(dx: number, dz: number, yawDeg: number): [number, number] {
  const rad = yawDeg * DEG
  const c = Math.cos(rad)
  const s = Math.sin(rad)
  return [dx * c + dz * s, -dx * s + dz * c]
}

/** Periodic Catmull-Rom interpolation over an 8-keyframe biomechanical cycle (u in [0, 1)). */
function samplePeriodicCurve(keys: readonly number[], uRaw: number): number {
  const n = keys.length
  const u = ((uRaw % 1) + 1) % 1
  const scaled = u * n
  const i1 = Math.floor(scaled) % n
  const t = scaled - Math.floor(scaled)
  const p0 = keys[(i1 - 1 + n) % n]
  const p1 = keys[i1]
  const p2 = keys[(i1 + 1) % n]
  const p3 = keys[(i1 + 2) % n]
  const t2 = t * t
  const t3 = t2 * t
  return 0.5 * (
    2 * p1 +
    (-p0 + p2) * t +
    (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
    (-p0 + 3 * p1 - 3 * p2 + p3) * t3
  )
}

// ------------------------------------------------------------------
// Canonical 8-phase biomechanical human run cycle (u in [0, 1)):
//   u=0.00 : Contact (Strike)       — front foot lands just ahead of pelvis
//   u=0.125: Down (Absorption)      — knee bends ~40° absorbing weight (pelvis lowest!)
//   u=0.25 : Push-Off (Drive)       — hip drives back, knee extends, ankle plantarflexes
//   u=0.375: Toe-Off / Flight Start — leg fully extended behind, foot lifts off floor
//   u=0.50 : Heel-Kick (Fold!)      — KNEE FOLDS 112° whipping heel high behind glutes!
//   u=0.625: Passing / Knee-Drive   — thigh drives forward while heel stays tucked
//   u=0.75 : High Knee Peak         — thigh reaches +52° in front, shin still tucked ~78°
//   u=0.875: Extension (Reach)      — shin snaps open preparing for next ground strike
// ------------------------------------------------------------------
const RUN_HIP_FLEX_DEG  = [ 30,  10, -14, -28, -14,  18,  52,  44] as const
const RUN_KNEE_BEND_DEG = [ 18,  42,  24,  18, 112, 102,  76,  28] as const
const RUN_ANKLE_DEG     = [ 12,   4, -18, -32, -24,  -6,   6,  14] as const
const RUN_TOE_DEG       = [  0,   4,  28,  38,  10,   0,   0,   0] as const

// Pelvis vertical bounce over a half-cycle (2 bounces per full cycle):
//   Contact(0.0): -0.55u -> Absorption(0.125): -1.45u -> Push-off(0.25): -0.20u -> Flight Peak(0.375): +0.95u
const RUN_PELVIS_Y_HALF = [-0.55, -1.45, -0.25, +0.85] as const

// Contralateral arm swing synced to SAME-SIDE leg cycle u:
//   When leg is forward (u=0.0 Contact / u=0.75 High Knee), SAME-SIDE arm is BACK (-34°)!
//   When leg is extended back (u=0.25..0.375 Push-Off), SAME-SIDE arm is FORWARD (+34°)!
const RUN_ARM_FWD_DEG   = [-28,  -8,  20,  34,  24,   2, -22, -34] as const
const RUN_ARM_ELBOW_DEG = [ 96,  90,  94, 102,  98,  90,  86,  92] as const

/** Compute root-local foot [dz, dy] directly from biomechanical hip/knee flexion angles (FK!). */
function runCycleFkFoot(u: number, thighLen: number, shinLen: number, pelvisYOff: number, amp: number): {
  localZ: number
  liftY: number
  ankleDeg: number
  toeDeg: number
  inStance: boolean
} {
  const hipDeg = samplePeriodicCurve(RUN_HIP_FLEX_DEG, u) * amp
  const kneeDeg = samplePeriodicCurve(RUN_KNEE_BEND_DEG, u) * amp
  const ankleDeg = samplePeriodicCurve(RUN_ANKLE_DEG, u) * amp
  const toeDeg = samplePeriodicCurve(RUN_TOE_DEG, u) * amp

  // In sagittal plane: -Z is forward, -Y is down.
  // Hip flexion (+hipDeg) swings thigh forward (-Z); knee bend (+kneeDeg) folds shin BACKWARD (+Z)!
  const hRad = hipDeg * DEG
  const sRad = (hipDeg - kneeDeg) * DEG
  const footZ = -thighLen * Math.sin(hRad) - shinLen * Math.sin(sRad)
  const dropY = thighLen * Math.cos(hRad) + shinLen * Math.cos(sRad)
  const restDrop = thighLen + shinLen
  // Height of ankle above rest ankle position (0 = on floor)
  const rawLiftY = pelvisYOff + (restDrop - dropY)

  const uMod = ((u % 1) + 1) % 1
  const inStance = uMod >= 0.0 && uMod <= 0.34
  return {
    localZ: footZ,
    liftY: Math.max(0, rawLiftY),
    ankleDeg,
    toeDeg,
    inStance,
  }
}

export interface LocomotionBeatInput {
  at: number
  root?: LocomotionBeat
}

/**
 * Solve full 30fps biomechanical locomotion kinematics across all frames [0..totalFrames].
 */
export function solveLocomotionTrack(
  beats: LocomotionBeatInput[],
  totalFrames: number,
  fps = 30,
  thighLen = 5.3,
  shinLen = 5.4,
): LocomotionFrame[] | null {
  if (!beats.some((b) => b.root != null)) return null

  const dt = 1 / fps
  interface RootKey {
    at: number
    x: number
    z: number
    yawDeg: number
    gait: GaitMode
    cadence: number
  }
  const keys: RootKey[] = []
  let lastX = 0, lastZ = 0, lastYaw = 0, lastGait: GaitMode = "idle", lastCadence = 2.9
  for (const b of beats) {
    const r = b.root
    const x: number = r?.pos?.[0] ?? lastX
    const z: number = r?.pos?.[1] ?? lastZ
    const yawDeg: number = r?.yawDeg ?? lastYaw
    const gait: GaitMode = r?.gait ?? lastGait
    const cadence: number = r?.cadence ?? (gait === "walk" ? 1.9 : gait === "run" ? 2.9 : lastCadence)
    keys.push({ at: b.at, x, z, yawDeg, gait, cadence })
    lastX = x; lastZ = z; lastYaw = yawDeg; lastGait = gait; lastCadence = cadence
  }

  // Pass 1: Sample root world trajectory & gait weights
  const rawPos: Array<{
    x: number; z: number; yawDeg: number
    runW: number; walkW: number; brakeW: number; recoverW: number
    cadence: number; gait: GaitMode
  }> = []

  for (let f = 0; f <= totalFrames; f++) {
    const tSec = f * dt
    let idx = 0
    for (let i = 0; i < keys.length - 1; i++) {
      if (tSec >= keys[i].at) idx = i
    }
    const kA = keys[idx]
    const kB = keys[Math.min(keys.length - 1, idx + 1)]
    const span = Math.max(1e-4, kB.at - kA.at)
    const rawT = kB === kA ? 0 : clamp((tSec - kA.at) / span, 0, 1)

    let sPos = rawT
    if (kB.gait === "brake") {
      // Dramatic high-deceleration brake curve: fast initial skid, hard bite to zero
      sPos = 1 - Math.pow(1 - rawT, 3.2)
    } else if (kA.gait === "idle" && kB.gait === "run") {
      // Explosive sprint push-off curve
      sPos = Math.pow(rawT, 1.45)
    } else if (kB.gait === "recover" || kB.gait === "idle") {
      sPos = smooth01(rawT)
    }

    const x = kA.x + (kB.x - kA.x) * sPos
    const z = kA.z + (kB.z - kA.z) * sPos
    const yawDeg = lerpAngleDeg(kA.yawDeg, kB.yawDeg, smooth01(rawT))

    const gBlend = kB.gait === "brake" ? Math.min(1, rawT * 3.5) : smooth01(rawT)
    const wOf = (g: GaitMode, target: GaitMode) => (g === target ? 1 : 0)
    const runW = wOf(kA.gait, "run") + (wOf(kB.gait, "run") - wOf(kA.gait, "run")) * gBlend
    const walkW = wOf(kA.gait, "walk") + (wOf(kB.gait, "walk") - wOf(kA.gait, "walk")) * gBlend
    const brakeW = wOf(kA.gait, "brake") + (wOf(kB.gait, "brake") - wOf(kA.gait, "brake")) * gBlend
    const recoverW = wOf(kA.gait, "recover") + (wOf(kB.gait, "recover") - wOf(kA.gait, "recover")) * gBlend
    const cadence = kA.cadence + (kB.cadence - kA.cadence) * rawT
    const gait = gBlend >= 0.5 ? kB.gait : kA.gait

    rawPos.push({ x, z, yawDeg, runW, walkW, brakeW, recoverW, cadence, gait })
  }

  // Pass 2: Finite-difference velocity & signed forward acceleration
  const velX = new Float32Array(totalFrames + 1)
  const velZ = new Float32Array(totalFrames + 1)
  const speedArr = new Float32Array(totalFrames + 1)
  const accelFwdArr = new Float32Array(totalFrames + 1)

  for (let f = 0; f <= totalFrames; f++) {
    const p0 = rawPos[Math.max(0, f - 1)]
    const p1 = rawPos[Math.min(totalFrames, f + 1)]
    const dSpan = (Math.min(totalFrames, f + 1) - Math.max(0, f - 1)) * dt
    velX[f] = dSpan > 1e-5 ? (p1.x - p0.x) / dSpan : 0
    velZ[f] = dSpan > 1e-5 ? (p1.z - p0.z) / dSpan : 0
    speedArr[f] = Math.hypot(velX[f], velZ[f])
  }
  for (let f = 0; f <= totalFrames; f++) {
    const f0 = Math.max(0, f - 1)
    const f1 = Math.min(totalFrames, f + 1)
    const dSpan = (f1 - f0) * dt
    if (dSpan > 1e-5) {
      const { fwd } = yawToFwdRight(rawPos[f].yawDeg)
      accelFwdArr[f] = ((velX[f1] - velX[f0]) / dSpan) * fwd[0] + ((velZ[f1] - velZ[f0]) / dSpan) * fwd[1]
    }
  }

  // Pass 3: Stride cycle parameter u in [0, ∞) (1.0 = full 2-step cycle = L step + R step)
  // Auto-couples cycle rate to actual horizontal speed so stride length stays physically natural (~10-12u per step!)
  const cycleU = new Float64Array(totalFrames + 1)
  {
    let u = 0
    for (let f = 0; f <= totalFrames; f++) {
      const rp = rawPos[f]
      const moveW = clamp(rp.runW + rp.walkW, 0, 1)
      if (f > 0 && moveW > 0.05 && speedArr[f] > 0.3) {
        // Natural step length ~10.5u (~84cm) at run, ~6.5u (~52cm) at walk
        const targetStepLen = 10.5 * rp.runW + 6.5 * rp.walkW + 8.0 * (1 - moveW)
        const speedDrivenStepsPerSec = speedArr[f] / Math.max(4.0, targetStepLen)
        const stepsPerSec = clamp(0.55 * speedDrivenStepsPerSec + 0.45 * rp.cadence, 1.5, 3.6)
        // 1 full cycle = 2 steps
        u += (stepsPerSec * 0.5) * dt
      }
      cycleU[f] = u
    }
  }

  const restFootWorld = (f: number, sideSign: number): [number, number] => {
    const rp = rawPos[f]
    const { right } = yawToFwdRight(rp.yawDeg)
    const lat = -sideSign * 0.88
    return [rp.x + right[0] * lat, rp.z + right[1] * lat]
  }

  // Pass 4: Biomechanical FK Swing + World-Pinned Stance Foot Track (Zero Skate + Real 112° Heel Kick!)
  type FootSample = { wx: number; wy: number; wz: number; ankleDeg: number; toeDeg: number; shinFollow: number }
  const solveWorldFootTrack = (sideSign: number, uOffset: number): FootSample[] => {
    const res: FootSample[] = []
    let [pinX, pinZ] = restFootWorld(0, sideSign)
    let prevStance = true
    let swingStartF = 0
    let swingEndF = 1
    let takeoffX = pinX, takeoffZ = pinZ
    let landX = pinX, landZ = pinZ
    let brakeTime = 0
    let brakePinned = false
    let brakeAnchorX = 0, brakeAnchorZ = 0

    for (let f = 0; f <= totalFrames; f++) {
      const rp = rawPos[f]
      const spd = speedArr[f]
      const u = cycleU[f] + uOffset
      const uMod = ((u % 1) + 1) % 1
      const moveW = clamp(rp.runW + rp.walkW, 0, 1)

      // Emergency Brake & Recover: world-pinned dramatic athletic lunge with controlled initial heel skid!
      if (rp.brakeW > 0.25 || rp.recoverW > 0.25) {
        if (rp.brakeW > 0.25) brakeTime += dt
        if (!brakePinned) {
          let stopF = f
          while (stopF < totalFrames && speedArr[stopF] > 0.5) stopF++
          const rpStop = rawPos[stopF]
          const { fwd, right } = yawToFwdRight(rpStop.yawDeg)
          const lat = -sideSign * (sideSign === -1 ? 0.65 : 1.05)
          const fwdOff = sideSign === -1 ? 4.1 : -2.75
          brakeAnchorX = rpStop.x + fwd[0] * fwdOff + right[0] * lat
          brakeAnchorZ = rpStop.z + fwd[1] * fwdOff + right[1] * lat
          takeoffX = pinX
          takeoffZ = pinZ
          brakePinned = true
        }

        const shootT = smooth01(brakeTime / 0.14)
        // Right heel digs in and skids ~2.4u (~19cm) across the floor over 0.30s before locking dead!
        const skidSlide = sideSign === -1 && brakeTime < 0.32
          ? -2.4 * Math.pow(1 - brakeTime / 0.32, 2.2)
          : 0
        const { fwd } = yawToFwdRight(rp.yawDeg)
        const targetX = brakeAnchorX + fwd[0] * skidSlide
        const targetZ = brakeAnchorZ + fwd[1] * skidSlide
        const wx = takeoffX + (targetX - takeoffX) * shootT
        const wz = takeoffZ + (targetZ - takeoffZ) * shootT

        let wy = 0
        let ankleDeg = 0
        let toeDeg = 0
        if (sideSign === -1) {
          const shootLift = brakeTime < 0.12 ? Math.sin((brakeTime / 0.12) * Math.PI) * 0.85 : 0
          wy = Math.max(0, shootLift)
          const slapT = smooth01((brakeTime - 0.18) / 0.18)
          ankleDeg = 26 * (1 - slapT) // heel digs in hard (+26° toe up), then sole slaps flat!
        } else {
          const recFade = 1 - 0.45 * rp.recoverW
          ankleDeg = -22 * recFade * shootT
          toeDeg = 32 * recFade * shootT
        }
        pinX = wx; pinZ = wz
        res.push({ wx, wy, wz, ankleDeg, toeDeg, shinFollow: 0 })
        continue
      }

      brakePinned = false
      brakeTime = 0

      if (moveW < 0.15 || spd < 0.25) {
        if (f === 0) {
          const [rx, rz] = restFootWorld(0, sideSign)
          pinX = rx; pinZ = rz
        }
        res.push({ wx: pinX, wy: 0, wz: pinZ, ankleDeg: 0, toeDeg: 0, shinFollow: 0 })
        prevStance = true
        continue
      }

      const amp = clamp(spd / 26.0, 0.55, 1.15) * (0.55 * rp.walkW + 1.0 * rp.runW)
      const pelvisYOff = samplePeriodicCurve(RUN_PELVIS_Y_HALF, u * 2) * amp
      const fkSample = runCycleFkFoot(u, thighLen, shinLen, pelvisYOff, amp)
      const inStance = fkSample.inStance

      if (!inStance && prevStance) {
        // Leaving stance -> enter biomechanical swing (Heel-Kick -> High Knee Drive -> Extension)
        takeoffX = pinX
        takeoffZ = pinZ
        swingStartF = f
        let fEnd = f + 1
        while (fEnd < totalFrames && rawPos[fEnd].brakeW < 0.25) {
          const um = (((cycleU[fEnd] + uOffset) % 1) + 1) % 1
          if (um >= 0.0 && um <= 0.34) break
          fEnd++
        }
        swingEndF = Math.max(f + 2, fEnd)
        const rpLand = rawPos[clamp(swingEndF, 0, totalFrames)]
        const { fwd, right } = yawToFwdRight(rpLand.yawDeg)
        const lat = -sideSign * 0.62
        // Land at the exact biomechanical Contact reach ahead of pelvis (~3.2u * amp)
        const contactReach = clamp(3.3 * amp, 1.6, 4.2)
        landX = rpLand.x + fwd[0] * contactReach + right[0] * lat
        landZ = rpLand.z + fwd[1] * contactReach + right[1] * lat
      }
      prevStance = inStance

      if (inStance) {
        // 100% WORLD-PINNED STANCE: zero moonwalk!
        // Foot rolls smoothly from heel/midfoot strike to explosive toe-off push!
        const stanceT = clamp(uMod / 0.34, 0, 1)
        const ankleDeg = stanceT < 0.35
          ? 10 * (1 - stanceT / 0.35) * amp
          : -30 * smooth01((stanceT - 0.35) / 0.65) * amp
        const toeDeg = stanceT > 0.35 ? 36 * smooth01((stanceT - 0.35) / 0.65) * amp : 0
        res.push({ wx: pinX, wy: 0, wz: pinZ, ankleDeg, toeDeg, shinFollow: 0 })
      } else {
        // SWING PHASE:
        // Horizontal path arcs cleanly from takeoff -> landing while vertical lift & fore-aft kick
        // follow the TRUE biomechanical 112° heel-kick + high knee drive curve!
        const sU = clamp((f - swingStartF) / Math.max(1, swingEndF - swingStartF), 0, 1)
        // Delay horizontal advance slightly in early swing (0..0.35) so heel kicks UP behind glutes first,
        // then whips rapidly forward into knee-drive!
        const horizCurve = Math.pow(smooth01(sU), 1.35)
        const wx = takeoffX + (landX - takeoffX) * horizCurve
        const wz = takeoffZ + (landZ - takeoffZ) * horizCurve
        // Use biomechanical FK lift (reaches ~4.2u = 34cm high during heel-kick behind glutes!),
        // tapered cleanly to 0 at swing start/end so takeoff & touchdown are 100% continuous!
        const endTaper = Math.sin(sU * Math.PI)
        const wy = Math.max(0, fkSample.liftY * (0.25 + 0.75 * endTaper))
        // In mid-air swing (especially trailing heel-kick), ankle follows shin rather than staying locked horizontal to ground!
        const shinFollow = smooth01(Math.min(1, sU / 0.16)) * smooth01(Math.min(1, (1 - sU) / 0.22)) * 0.90
        pinX = wx; pinZ = wz
        res.push({ wx, wy, wz, ankleDeg: fkSample.ankleDeg, toeDeg: fkSample.toeDeg, shinFollow })
      }
    }
    return res
  }

  const trackL = solveWorldFootTrack(+1, 0.0)
  const trackR = solveWorldFootTrack(-1, 0.5)

  // Second-order dynamics for inertial torso whip & pelvis suspension
  let torsoSpringY = 0, torsoSpringYd = 0, pitchPrev = 0
  let bounceY = 0, bounceYd = 0, bouncePrev = 0
  const stepSpring = (y: number, yd: number, xp: number, x: number, fHz: number, zDamp: number, rResp: number): [number, number, number] => {
    const xd = (x - xp) / dt
    const k1 = zDamp / (Math.PI * fHz)
    const k2 = 1 / ((2 * Math.PI * fHz) * (2 * Math.PI * fHz))
    const k3 = (rResp * zDamp) / (2 * Math.PI * fHz)
    const k2Stable = Math.max(k2, dt * dt / 2 + dt * k1 / 2, dt * k1)
    const ny = y + dt * yd
    const nyd = yd + (dt * (x + k3 * xd - ny - k1 * yd)) / k2Stable
    return [ny, nyd, x]
  }

  const out: LocomotionFrame[] = []
  for (let f = 0; f <= totalFrames; f++) {
    const rp = rawPos[f]
    const spd = speedArr[f]
    const acc = accelFwdArr[f]
    const u = cycleU[f]
    const moveW = clamp(rp.runW + rp.walkW, 0, 1)
    const idleW = clamp(1 - moveW - rp.brakeW - rp.recoverW, 0, 1)
    const amp = clamp(spd / 26.0, 0.50, 1.15) * (0.55 * rp.walkW + 1.0 * rp.runW)

    const toLocalFootOffset = (sample: FootSample, sideSign: number): V3 => {
      const [lx, lz] = worldDeltaToLocalOffset(sample.wx - rp.x, sample.wz - rp.z, rp.yawDeg)
      const restLocalX = sideSign * 0.88
      let ly = sample.wy
      // Exact sole-pivot lift compensation so downward toes NEVER dip below ground y=0!
      const rad = sample.ankleDeg * DEG
      if (rad < 0) ly += 1.48 * Math.sin(-rad)
      else if (rad > 0) ly += 0.35 * Math.sin(rad)
      if (sample.shinFollow > 0.05) {
        ly = Math.max(ly, 1.55 * sample.shinFollow)
      }
      return [lx - restLocalX, ly, lz]
    }

    const fL = trackL[f]
    const fR = trackR[f]
    const footOffsetL = toLocalFootOffset(fL, +1)
    const footOffsetR = toLocalFootOffset(fR, -1)

    // Biomechanical parabolic pelvis vertical bounce (lowest at absorption, highest at flight peak!)
    const runPelvisTarget = moveW * samplePeriodicCurve(RUN_PELVIS_Y_HALF, u * 2) * amp
    const brakeDropTarget = rp.brakeW * (-3.15) + rp.recoverW * (-1.15)
    ;[bounceY, bounceYd, bouncePrev] = stepSpring(bounceY, bounceYd, bouncePrev, runPelvisTarget + brakeDropTarget, 3.8, 0.62, 0.35)

    // Torso inertial pitch:
    // - Running: ~22° forward sprint lean
    // - Emergency brake: massive backward counter-lean (-18° to -26°) against forward momentum,
    //   followed by sharp under-damped forward whip when velocity hits zero!
    const runLeanDeg = rp.runW * (14 + 10 * clamp(spd / 32, 0, 1)) + rp.walkW * 5
    const decelNeg = Math.max(0, -acc)
    const brakeLeanBackDeg = rp.brakeW * (-16 - clamp(decelNeg * 0.25, 0, 14)) + rp.recoverW * (-3)
    const isBraking = rp.brakeW > 0.2
    ;[torsoSpringY, torsoSpringYd, pitchPrev] = stepSpring(
      torsoSpringY,
      torsoSpringYd,
      pitchPrev,
      runLeanDeg + brakeLeanBackDeg,
      isBraking ? 3.1 : 2.8,
      isBraking ? 0.42 : 0.78,
      isBraking ? 1.45 : 0.2,
    )

    // Pelvis & chest dynamic counter-twist synced to stride cycle
    const hipDiff = (samplePeriodicCurve(RUN_HIP_FLEX_DEG, u) - samplePeriodicCurve(RUN_HIP_FLEX_DEG, u + 0.5)) / 80
    const brakeStanceW = clamp(rp.brakeW + rp.recoverW * 0.45, 0, 1)
    const pelvisYawDeg = moveW * (-hipDiff * 11.0 * amp) + brakeStanceW * 20
    const chestTwistDeg = moveW * (hipDiff * 16.0 * amp) + brakeStanceW * (-24)
    const pelvisRollDeg = moveW * (-hipDiff * 4.5 * amp) + brakeStanceW * (-5.5)

    // Biomechanical contralateral arm swing (kept naturally at waist-to-chest height, NEVER hitting face!)
    const evalRunArm = (uSide: number) => ({
      fwdDeg: samplePeriodicCurve(RUN_ARM_FWD_DEG, uSide) * amp,
      outDeg: 9 + 4 * amp,
      elbowDeg: samplePeriodicCurve(RUN_ARM_ELBOW_DEG, uSide),
      fistWeight: 0.90,
    })
    const rArmL = evalRunArm(u)
    const rArmR = evalRunArm(u + 0.5)

    const brkArmL = { fwdDeg: -28, outDeg: 58, elbowDeg: 28, fistWeight: 0.04 }
    const brkArmR = { fwdDeg: 30, outDeg: 48, elbowDeg: 38, fistWeight: 0.06 }
    const recArmL = { fwdDeg: -6, outDeg: 20, elbowDeg: 48, fistWeight: 0.45 }
    const recArmR = { fwdDeg: 14, outDeg: 18, elbowDeg: 54, fistWeight: 0.45 }

    const blendArm = (
      runA: { fwdDeg: number; outDeg: number; elbowDeg: number; fistWeight: number },
      brkA: { fwdDeg: number; outDeg: number; elbowDeg: number; fistWeight: number },
      recA: { fwdDeg: number; outDeg: number; elbowDeg: number; fistWeight: number },
    ) => ({
      fwdDeg: runA.fwdDeg * moveW + brkA.fwdDeg * rp.brakeW + recA.fwdDeg * rp.recoverW,
      outDeg: runA.outDeg * moveW + brkA.outDeg * rp.brakeW + recA.outDeg * rp.recoverW + 4 * idleW,
      elbowDeg: runA.elbowDeg * moveW + brkA.elbowDeg * rp.brakeW + recA.elbowDeg * rp.recoverW,
      fistWeight: runA.fistWeight * moveW + brkA.fistWeight * rp.brakeW + recA.fistWeight * rp.recoverW,
      palmMode: (rp.brakeW > 0.35 ? "brake_open" : "inward") as "inward" | "brake_open",
    })

    out.push({
      rootPos: [rp.x, 0, rp.z],
      rootYawDeg: rp.yawDeg,
      speed: spd,
      accelFwd: acc,
      runW: rp.runW,
      walkW: rp.walkW,
      brakeW: rp.brakeW,
      recoverW: rp.recoverW,
      stridePhase: u * 2 * Math.PI,
      centerYOffset: bounceY,
      torsoPitchDeg: torsoSpringY,
      pelvisYawDeg,
      chestTwistDeg,
      pelvisRollDeg,
      footOffsetL,
      footOffsetR,
      anklePitchL: fL.ankleDeg,
      anklePitchR: fR.ankleDeg,
      ankleShinFollowL: fL.shinFollow,
      ankleShinFollowR: fR.shinFollow,
      toePitchL: fL.toeDeg,
      toePitchR: fR.toeDeg,
      armSwingL: blendArm(rArmL, brkArmL, recArmL),
      armSwingR: blendArm(rArmR, brkArmR, recArmR),
    })
  }

  return out
}

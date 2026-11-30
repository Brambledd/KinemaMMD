import fs from "node:fs"
import assert from "node:assert/strict"
import { parsePmxBones } from "../src/lib/pmx-bones.ts"
import { buildRigProfile } from "../src/lib/rig-profile.ts"
import { solveMotionIntent, type MotionIntent } from "../src/lib/rig-solver.ts"
import { critiquePoseVmd } from "../src/lib/pose-critic.ts"
import { computeBodyCom } from "../src/lib/motion-synergies.ts"
import {
  analyzeGroundContactKeys,
  buildBoneTracks,
  readVmdBoneKeys,
  samplePoseTransforms,
} from "../src/lib/fk.ts"
import { detectPosSemantics } from "../src/lib/model-geometry.ts"

const MODELS = [
  {
    id: "topaz_full_smooth",
    pmxPath: "F:\\blender素材\\model\\星铁\\托帕\\topaz\\topaz_full_smooth.pmx",
  },
  {
    id: "kafka_yoga_pants",
    pmxPath: "F:\\blender素材\\model\\星铁\\卡芙卡瑜伽裤\\卡芙卡瑜伽裤_MDJSN_edit_v1.1_模之屋配布用\\卡芙卡瑜伽裤_v1.1.pmx",
  },
]

const YOGA_FLOW: MotionIntent = {
  title: "yoga_downward_dog_to_cobra",
  breathing: false,
  beats: [
    { at: 0.0, effort: "soft", stance: { weightShift: 0, squat: 0 }, hand_l: { mode: "rest" }, hand_r: { mode: "rest" } },
    {
      at: 1.3,
      hold: 0.5,
      effort: "heavy",
      pelvis: { heightCm: 60, pitchDeg: 142, yawDeg: 0 },
      spine: { curl: -0.05, twist: 0, lean: 0 },
      hand_l: { mode: "floor", target: [21, -46], fingersDir: "forward", elbowPole: "natural" },
      hand_r: { mode: "floor", target: [-21, -46], fingersDir: "forward", elbowPole: "natural" },
      foot_l: { mode: "floor", target: [12, 74], footPitchDeg: -10 },
      foot_r: { mode: "floor", target: [-12, 74], footPitchDeg: -10 },
      gaze: { target: "floor" },
    },
    {
      at: 3.0,
      hold: 0.7,
      effort: "soft",
      pelvis: { heightCm: 16, pitchDeg: 55, contact: "floor" },
      spine: { curl: -1.0, twist: 0, lean: 0 },
      hand_l: { mode: "floor", target: [20, -40], fingersDir: "forward", elbowPole: "back_out" },
      hand_r: { mode: "floor", target: [-20, -40], fingersDir: "forward", elbowPole: "back_out" },
      foot_l: { mode: "floor", target: [12, 86], footPitchDeg: -158, toeBendDeg: 0 },
      foot_r: { mode: "floor", target: [-12, 86], footPitchDeg: -158, toeBendDeg: 0 },
      gaze: { target: "up", headPitchDeg: -14 },
    },
    { at: 4.8, effort: "soft", hand_l: { mode: "rest" }, hand_r: { mode: "rest" } },
  ],
}

const PUSHUPS: MotionIntent = {
  title: "standard_pushups_2reps",
  breathing: false,
  beats: [
    {
      at: 0.0,
      effort: "heavy",
      pelvis: { heightCm: 36, pitchDeg: 82 },
      spine: { curl: -0.05 },
      hand_l: { mode: "floor", target: [24, -46], fingersDir: "forward", elbowPole: "back_out" },
      hand_r: { mode: "floor", target: [-24, -46], fingersDir: "forward", elbowPole: "back_out" },
      foot_l: { mode: "floor", target: [11, 86], footPitchDeg: -58, toeBendDeg: 45 },
      foot_r: { mode: "floor", target: [-11, 86], footPitchDeg: -58, toeBendDeg: 45 },
      gaze: { target: "floor" },
    },
    {
      at: 0.85,
      hold: 0.15,
      effort: "heavy",
      pelvis: { heightCm: 21, pitchDeg: 86, contact: "floor" },
      spine: { curl: -0.04 },
      hand_l: { mode: "floor", target: [24, -46], fingersDir: "forward", elbowPole: "back_out" },
      hand_r: { mode: "floor", target: [-24, -46], fingersDir: "forward", elbowPole: "back_out" },
      foot_l: { mode: "floor", target: [11, 86], footPitchDeg: -58, toeBendDeg: 45 },
      foot_r: { mode: "floor", target: [-11, 86], footPitchDeg: -58, toeBendDeg: 45 },
      gaze: { target: "floor" },
    },
    {
      at: 1.75,
      hold: 0.15,
      effort: "snappy",
      pelvis: { heightCm: 36, pitchDeg: 82 },
      spine: { curl: -0.05 },
      hand_l: { mode: "floor", target: [24, -46], fingersDir: "forward", elbowPole: "back_out" },
      hand_r: { mode: "floor", target: [-24, -46], fingersDir: "forward", elbowPole: "back_out" },
      foot_l: { mode: "floor", target: [11, 86], footPitchDeg: -58, toeBendDeg: 45 },
      foot_r: { mode: "floor", target: [-11, 86], footPitchDeg: -58, toeBendDeg: 45 },
      gaze: { target: "floor" },
    },
    {
      at: 2.6,
      hold: 0.15,
      effort: "heavy",
      pelvis: { heightCm: 21, pitchDeg: 86, contact: "floor" },
      spine: { curl: -0.04 },
      hand_l: { mode: "floor", target: [24, -46], fingersDir: "forward", elbowPole: "back_out" },
      hand_r: { mode: "floor", target: [-24, -46], fingersDir: "forward", elbowPole: "back_out" },
      foot_l: { mode: "floor", target: [11, 86], footPitchDeg: -58, toeBendDeg: 45 },
      foot_r: { mode: "floor", target: [-11, 86], footPitchDeg: -58, toeBendDeg: 45 },
      gaze: { target: "floor" },
    },
    {
      at: 3.45,
      effort: "snappy",
      pelvis: { heightCm: 36, pitchDeg: 82 },
      spine: { curl: -0.05 },
      hand_l: { mode: "floor", target: [24, -46], fingersDir: "forward", elbowPole: "back_out" },
      hand_r: { mode: "floor", target: [-24, -46], fingersDir: "forward", elbowPole: "back_out" },
      foot_l: { mode: "floor", target: [11, 86], footPitchDeg: -58, toeBendDeg: 45 },
      foot_r: { mode: "floor", target: [-11, 86], footPitchDeg: -58, toeBendDeg: 45 },
      gaze: { target: "floor" },
    },
  ],
}

const MARTIAL_KICK_AND_TREE: MotionIntent = {
  title: "high_side_kick_and_tree_pose",
  beats: [
    {
      at: 0.0,
      effort: "soft",
      stance: { weightShift: 0.4, squat: 0.08, hipYawDeg: 22 },
      hand_l: { mode: "reach", target: "chest_l", grip: "fist" },
      hand_r: { mode: "reach", target: "chin", offsetCm: [-14, -8, -12], grip: "fist" },
      gaze: { target: "right" },
    },
    {
      at: 0.55,
      hold: 0.45,
      duration: "snap",
      initiate: "hip",
      lma: { time: 0.85, weight: 0.45, space: 0.7 },
      pelvis: { heightCm: 90, rollDeg: 34, yawDeg: 32 },
      spine: { curl: 0.05, lean: 0.45, twist: -0.15 },
      foot_l: { mode: "floor", target: [8, 0] },
      foot_r: { mode: "reach", target: [-92, 130, -6], kneePole: "up", footPitchDeg: -10 },
      hand_l: { mode: "reach", target: "chest_l", offsetCm: [12, 8, -10], grip: "fist" },
      hand_r: { mode: "reach", target: "front_present_r", offsetCm: [-8, 18, 6], grip: "fist" },
      gaze: { target: "right", headTiltDeg: -14 },
    },
    {
      at: 1.85,
      hold: 0.55,
      effort: "soft",
      pelvis: { heightCm: 94, rollDeg: 0, yawDeg: 0 },
      spine: { curl: -0.05, lean: 0 },
      foot_l: { mode: "floor", target: [6, 0] },
      foot_r: { mode: "reach", target: "inner_thigh_l", kneePole: "outward", footPitchDeg: -35 },
      hand_l: { mode: "reach", target: "chest_center", palm: "inward", grip: "open" },
      hand_r: { mode: "reach", target: "chest_center", palm: "inward", grip: "open" },
      gaze: { target: "camera" },
    },
    { at: 3.1, effort: "soft", hand_l: { mode: "rest" }, hand_r: { mode: "rest" } },
  ],
}

for (const m of MODELS) {
  assert.ok(fs.existsSync(m.pmxPath), `Missing model ${m.pmxPath}`)
  const bones = parsePmxBones(new Uint8Array(fs.readFileSync(m.pmxPath)))
  const profile = buildRigProfile(bones, m.id)
  const sem = detectPosSemantics(bones)
  assert.ok(profile.anchors["inner_thigh_l"], `${m.id} missing inner_thigh_l anchor`)

  console.log(`\n=== MULTI-CONTACT TEST: ${m.id} ===`)

  for (const [label, intent] of [
    ["yoga_flow", YOGA_FLOW],
    ["pushups", PUSHUPS],
    ["kick_tree", MARTIAL_KICK_AND_TREE],
  ] as const) {
    const res = solveMotionIntent(intent, profile, bones)
    const keys = readVmdBoneKeys(res.vmd)!
    const tracks = buildBoneTracks(keys)

    // Check ground penetration via FK terminal telemetry
    const gc = analyzeGroundContactKeys(bones, keys, { interpolated: true })
    let minTermY = Infinity
    for (const f of gc?.frames ?? []) {
      const vals = Object.values(f.terminals)
      if (vals.length > 0) minTermY = Math.min(minTermY, ...vals)
    }

    // Build critic context mirroring MCP server
    const resolved = res.resolvedBeats ?? []
    const ctx = resolved
      .map((b, i) => {
        const toks: string[] = []
        if (b.hand_l?.mode === "floor" || b.hand_r?.mode === "floor") toks.push("floor_contact;")
        if (b.pelvis) {
          toks.push("pelvis_pitched;")
          toks.push("base bend forward 1;")
        }
        if (b.foot_l?.mode === "reach" || b.foot_r?.mode === "reach") toks.push("foot_reach; kick;")
        return `@pose p_${i} {\n  ${toks.join("\n  ") || "reset;"}\n}`
      })
      .join("\n") +
      "\n@animation main {\n" +
      resolved.map((b, i) => `  ${b.at.toFixed(2)}: p_${i};`).join("\n") +
      "\n}"
    const critic = critiquePoseVmd(bones, res.vmd, ctx, [{ index: 0, start: 0, end: res.durationSec }])
    assert.ok(critic, "critic returned null")

    console.log(
      `  ${label.padEnd(10)} | ${res.solveTimeMs.toFixed(1)}ms | dur=${res.durationSec.toFixed(2)}s | minTermY=${minTermY.toFixed(2)}u | critic=${critic.passed ? "PASS" : "FAIL"} (${critic.issues.length} issues)`,
    )
    if (!critic.passed) {
      console.log("   critic issues:", critic.issues.map((i) => `${i.code}@t=${i.time}:${i.message}`))
    }
    assert.ok(minTermY >= -0.45, `${m.id}/${label} sunk underground: minTermY=${minTermY}`)
    assert.equal(critic.passed, true, `${m.id}/${label} critic failed`)

    // Scenario-specific 3D FK invariant assertions
    const sampleAt = (sec: number) => samplePoseTransforms(bones, tracks, Math.round(sec * 30), sem)!
    const idx = (jp: string) => bones.indexByJp.get(jp)!

    if (label === "yoga_flow") {
      const dog = sampleAt(1.5)
      const wl = dog.pos[idx("左手首")], wr = dog.pos[idx("右手首")]
      const ctrDog = dog.pos[idx("腰")]
      assert.ok(wl.y < 0.65 && wl.y > -0.1, `Downward dog wristL Y=${wl.y}`)
      assert.ok(wr.y < 0.65 && wr.y > -0.1, `Downward dog wristR Y=${wr.y}`)
      assert.ok(ctrDog.y > 6.5, `Downward dog pelvis elevated Y=${ctrDog.y}`)

      const cobra = sampleAt(3.3)
      const ctrCobra = cobra.pos[idx("腰")]
      const headCobra = cobra.pos[idx("頭")]
      assert.ok(ctrCobra.y >= 1.2 && ctrCobra.y <= 3.0, `Cobra pelvis near floor Y=${ctrCobra.y}`)
      assert.ok(headCobra.y > ctrCobra.y + 3.5, `Cobra chest lifted headY=${headCobra.y} vs waistY=${ctrCobra.y}`)
      console.log(`    [yoga] dogWristY=${wl.y.toFixed(2)}u, dogWaistY=${ctrDog.y.toFixed(2)}u | cobraWaistY=${ctrCobra.y.toFixed(2)}u, cobraHeadY=${headCobra.y.toFixed(2)}u`)
    }

    if (label === "pushups") {
      const top = sampleAt(0.05)
      const bot = sampleAt(0.90)
      const wlBot = bot.pos[idx("左手首")]
      const elbBot = bot.pos[idx("左ひじ")]
      const shBot = bot.pos[idx("左腕")]
      assert.ok(top.pos[idx("腰")].y > bot.pos[idx("腰")].y + 1.2, `Push-up depth insufficient`)
      assert.ok(wlBot.y < 0.65 && wlBot.y > -0.1, `Push-up wristL Y=${wlBot.y}`)
      assert.ok(elbBot.z > shBot.z, `Push-up elbow should flare back (+Z): elbZ=${elbBot.z} vs shZ=${shBot.z}`)
      console.log(`    [pushup] topWaistY=${top.pos[idx("腰")].y.toFixed(2)}u -> botWaistY=${bot.pos[idx("腰")].y.toFixed(2)}u | botWristY=${wlBot.y.toFixed(2)}u | elbBackZ=${(elbBot.z - shBot.z).toFixed(2)}u`)
    }

    if (label === "kick_tree") {
      const kick = sampleAt(0.75)
      const footL = kick.pos[idx("左足首")]
      const footR = kick.pos[idx("右足首")]
      const fkPos = new Map(kick.pos.map((p, i) => [i, [p.x, p.y, p.z] as [number, number, number]]))
      const fkRot = new Map(kick.quat.map((q, i) => [i, q]))
      const com = computeBodyCom(profile, bones, fkPos, fkRot)!
      const comErrX = Math.abs(com[0] - footL.x)
      assert.ok(footR.y > 11.5, `High side kick right ankle too low: ${footR.y}`)
      assert.ok(comErrX < 2.2, `Single-leg kick CoM X=${com[0].toFixed(2)} too far from stance footL X=${footL.x.toFixed(2)}`)

      const tree = sampleAt(2.1)
      const tFootR = tree.pos[idx("右足首")]
      const tHipL = tree.pos[idx("左足")]
      const tKneeL = tree.pos[idx("左ひざ")]
      const thighMidX = (tHipL.x + tKneeL.x) * 0.5
      const thighMidY = (tHipL.y + tKneeL.y) * 0.5
      const dTree = Math.hypot(tFootR.x - thighMidX, tFootR.y - thighMidY)
      assert.ok(dTree < 2.2, `Tree pose right ankle too far from left thigh mid: ${dTree}`)
      console.log(`    [kick] footRY=${footR.y.toFixed(2)}u (${(footR.y * 8).toFixed(0)}cm), singleLegComErrX=${comErrX.toFixed(2)}u | [tree] ankleToThighDist=${dTree.toFixed(2)}u`)
    }
  }
}

console.log("\nALL MULTI-CONTACT CHECKS PASSED")

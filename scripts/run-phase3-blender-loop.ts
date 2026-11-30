import fs from "node:fs"
import path from "node:path"
import { parsePmxBones } from "../src/lib/pmx-bones.ts"
import { buildRigProfile } from "../src/lib/rig-profile.ts"
import { solveMotionIntent, type MotionIntent } from "../src/lib/rig-solver.ts"
import { sendBlenderCommand } from "../src/lib/blender-bridge.ts"
import { renderBlenderDiagnosticSheet } from "../src/lib/blender-diagnostic.ts"

const KAFKA_PMX = "F:\\blender素材\\model\\星铁\\卡芙卡瑜伽裤\\卡芙卡瑜伽裤_MDJSN_edit_v1.1_模之屋配布用\\卡芙卡瑜伽裤_v1.1.pmx"
const TOPAZ_PMX = "F:\\blender素材\\model\\星铁\\托帕\\topaz\\topaz_full_smooth.pmx"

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
      pelvis: { heightCm: 97, rollDeg: 36, yawDeg: 32 },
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
      pelvis: { heightCm: 98, rollDeg: 0, yawDeg: 0 },
      spine: { curl: -0.05, lean: 0 },
      foot_l: { mode: "floor", target: [6, 0] },
      foot_r: { mode: "reach", target: "inner_thigh_l", kneePole: "outward", footPitchDeg: -35 },
      hand_l: { mode: "reach", target: "chest_center", offsetCm: [2, 6, -4], palm: "inward", grip: "open" },
      hand_r: { mode: "reach", target: "chest_center", offsetCm: [-2, 6, -4], palm: "inward", grip: "open" },
      gaze: { target: "camera" },
    },
    { at: 3.1, effort: "soft", hand_l: { mode: "rest" }, hand_r: { mode: "rest" } },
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

async function loadPmxAndVmdInBlender(pmxPath: string, vmdPath: string, maxFrame: number) {
  const code = `
import bpy, os
PMX_PATH = ${JSON.stringify(pmxPath)}
VMD_PATH = ${JSON.stringify(vmdPath)}

for obj in list(bpy.data.objects):
    bpy.data.objects.remove(obj, do_unlink=True)
bpy.ops.outliner.orphans_purge(do_recursive=True)

bpy.ops.mmd_tools.import_model(filepath=PMX_PATH, scale=0.08)
root = next(o for o in bpy.data.objects if getattr(o, "mmd_type", "") == "ROOT")
arm = next(c for c in root.children if c.type == "ARMATURE")
mesh = next((c for c in arm.children if c.type == "MESH" and c.data.shape_keys), None) or next((c for c in arm.children if c.type == "MESH"), None)

bpy.ops.object.select_all(action="DESELECT")
root.select_set(True)
bpy.context.view_layer.objects.active = root

bpy.ops.mmd_tools.import_vmd(
    directory=os.path.dirname(VMD_PATH),
    files=[{"name": os.path.basename(VMD_PATH)}],
    scale=0.08,
    margin=0,
    bone_mapper="PMX",
    update_scene_settings=True,
)

for pb in arm.pose.bones:
    if not getattr(pb, "is_mmd_shadow_bone", False) and pb.mmd_bone.name_j in ("左足ＩＫ", "右足ＩＫ", "左つま先ＩＫ", "右つま先ＩＫ"):
        if hasattr(pb, "mmd_ik_toggle"):
            pb.mmd_ik_toggle = False

if arm.animation_data and arm.animation_data.action:
    for fc in arm.animation_data.action.fcurves:
        for kp in fc.keyframe_points:
            kp.interpolation = "BEZIER"
            kp.handle_left_type = kp.handle_right_type = "AUTO_CLAMPED"
        fc.update()

if mesh is not None:
    mod = mesh.modifiers.get("Kinema_CorrectiveSmooth") or mesh.modifiers.new("Kinema_CorrectiveSmooth", "CORRECTIVE_SMOOTH")
    mod.factor = 0.5
    mod.iterations = 5
    mod.smooth_type = "LENGTH_WEIGHTED"
    mod.rest_source = "ORCO"
    mod.use_pin_boundary = True
    arm_idx = next((i for i, m in enumerate(mesh.modifiers) if m.type == "ARMATURE"), None)
    if arm_idx is not None:
        cur_idx = list(mesh.modifiers).index(mod)
        while cur_idx > arm_idx + 1:
            bpy.ops.object.select_all(action="DESELECT")
            mesh.select_set(True)
            bpy.context.view_layer.objects.active = mesh
            bpy.ops.object.modifier_move_up(modifier=mod.name)
            cur_idx -= 1

bpy.context.scene.frame_start = 0
bpy.context.scene.frame_end = ${maxFrame}
print("LOADED:", arm.name, mesh.name if mesh else "no_mesh")
`
  await sendBlenderCommand("execute_code", { code }, { timeoutMs: 120_000 })
}

async function runScene(
  tag: string,
  pmxPath: string,
  modelId: string,
  intent: MotionIntent,
  framesToInspect: Array<{ frame: number; name: string }>,
) {
  const bones = parsePmxBones(new Uint8Array(fs.readFileSync(pmxPath)))
  const profile = buildRigProfile(bones, modelId)
  const solved = solveMotionIntent(intent, profile, bones)
  const outVmd = path.resolve(`.tmp/phase3-${tag}.vmd`)
  fs.mkdirSync(path.dirname(outVmd), { recursive: true })
  fs.writeFileSync(outVmd, solved.vmd)

  console.log(`\n=== SCENE: ${tag} (${modelId}, ${solved.frameCount}f, ${solved.durationSec.toFixed(2)}s) ===`)
  await loadPmxAndVmdInBlender(pmxPath, outVmd, solved.frameCount)

  for (const spec of framesToInspect) {
    const outPng = path.resolve(`.tmp/diag-${tag}-f${spec.frame}.png`)
    const res = await renderBlenderDiagnosticSheet({
      frame: spec.frame,
      outPngPath: outPng,
      tileSize: 480,
      showOverlays: true,
    })
    const t = res.telemetry
    console.log(
      `  [f=${spec.frame} ${spec.name}] -> ${path.basename(outPng)} | minMeshZ=${t.minMeshZCm}cm | maxZ=${t.maxMeshZCm}cm | comInSupport=${t.comInsideSupport} | angles=${JSON.stringify(t.jointAnglesDeg)}`,
    )
    console.log(`    heights(cm): L_wrist=${t.heightsCm["左手首"] ?? "?"} R_wrist=${t.heightsCm["右手首"] ?? "?"} waist=${t.heightsCm["腰"] ?? "?"} L_ankle=${t.heightsCm["左足首"] ?? "?"} R_ankle=${t.heightsCm["右足首"] ?? "?"} head=${t.heightsCm["頭"] ?? "?"}`)
  }
}

await runScene("topaz-yoga", TOPAZ_PMX, "topaz_full_smooth", YOGA_FLOW, [
  { frame: 45, name: "downward_dog" },
  { frame: 99, name: "cobra" },
])

await runScene("topaz-kick", TOPAZ_PMX, "topaz_full_smooth", MARTIAL_KICK_AND_TREE, [
  { frame: 22, name: "high_side_kick" },
  { frame: 63, name: "tree_pose" },
])

await runScene("topaz-pushups", TOPAZ_PMX, "topaz_full_smooth", PUSHUPS, [
  { frame: 27, name: "pushup_bottom" },
  { frame: 54, name: "pushup_top" },
])

fs.mkdirSync(path.resolve("docs/images"), { recursive: true })
fs.copyFileSync(path.resolve(".tmp/diag-topaz-yoga-f45.png"), path.resolve("docs/images/topaz-yoga-dog.png"))
fs.copyFileSync(path.resolve(".tmp/diag-topaz-kick-f22.png"), path.resolve("docs/images/topaz-high-side-kick.png"))
fs.copyFileSync(path.resolve(".tmp/diag-topaz-pushups-f27.png"), path.resolve("docs/images/topaz-pushup.png"))
fs.copyFileSync(path.resolve(".tmp/diag-topaz-kick-f63.png"), path.resolve("docs/images/topaz-tree-pose.png"))

console.log("\nPHASE 3 BLENDER CAPTURE COMPLETE (Topaz showcase exported to docs/images/)")

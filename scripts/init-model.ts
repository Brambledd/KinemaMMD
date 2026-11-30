#!/usr/bin/env node
/**
 * init-model.ts — One-command MMD/PMX Model Onboarding & RigProfile Generator.
 *
 * Inspects a user-supplied .pmx file, verifies core humanoid bone topology, morph channels,
 * elliptical hulls, and semantic anchors, writes <modelId>.rig-profile.json, runs a 1-second
 * smoke solve + kinematic critic check, and optionally imports the model folder into
 * `public/models/<modelId>/` (gitignored so third-party character assets are never committed).
 *
 * Usage:
 *   npm run init-model -- "D:/Models/Miku/miku.pmx"
 *   npm run init-model -- "D:/Models/Miku/miku.pmx" --import --id miku
 */

import fs from "node:fs"
import path from "node:path"
import { parsePmxBones } from "../src/lib/pmx-bones.ts"
import { buildRigProfile, RIG_PROFILE_VERSION } from "../src/lib/rig-profile.ts"
import { solveMotionIntent, type MotionIntent } from "../src/lib/rig-solver.ts"
import { critiquePoseVmd } from "../src/lib/pose-critic.ts"

function printUsage(): void {
  console.log(`
KinemaMMD Model Onboarding CLI
Usage:
  npm run init-model -- <path/to/model.pmx> [--id <modelId>] [--import] [--rebuild]

Options:
  --id <name>    Custom modelId (default: parent folder name or .pmx stem)
  --import       Copy the .pmx folder (with textures) into public/models/<modelId>/
                 (public/models/ is gitignored — never committed to Git)
  --rebuild      Force regenerate <modelId>.rig-profile.json even if already cached
`)
}

const rawArgs = process.argv.slice(2)
if (rawArgs.length === 0 || rawArgs.includes("-h") || rawArgs.includes("--help")) {
  printUsage()
  process.exit(rawArgs.length === 0 ? 1 : 0)
}

let pmxInput = ""
let customId = ""
let doImport = false
let rebuild = false

for (let i = 0; i < rawArgs.length; i++) {
  const a = rawArgs[i]
  if (a === "--import" || a === "--copy") {
    doImport = true
  } else if (a === "--rebuild") {
    rebuild = true
  } else if (a === "--id" && rawArgs[i + 1]) {
    customId = rawArgs[++i].trim()
  } else if (!a.startsWith("-")) {
    pmxInput = a
  } else {
    console.error(`Unknown flag: ${a}`)
    printUsage()
    process.exit(1)
  }
}

if (!pmxInput) {
  console.error("Error: path to a .pmx file is required.")
  printUsage()
  process.exit(1)
}

const srcPmxAbs = path.resolve(pmxInput)
if (!fs.existsSync(srcPmxAbs) || !fs.statSync(srcPmxAbs).isFile()) {
  console.error(`Error: PMX file not found: ${srcPmxAbs}`)
  process.exit(1)
}
if (!srcPmxAbs.toLowerCase().endsWith(".pmx")) {
  console.error(`Error: expected a .pmx file, got: ${srcPmxAbs}`)
  process.exit(1)
}

const srcDir = path.dirname(srcPmxAbs)
const stem = path.basename(srcPmxAbs, path.extname(srcPmxAbs))
const parentName = path.basename(srcDir)
const rawId = customId || (parentName && parentName !== "models" ? parentName : stem)
const modelId = rawId.replace(/[^\p{L}\p{N}_-]+/gu, "_").replace(/^_+|_+$/g, "") || "custom_model"

let activePmxAbs = srcPmxAbs
if (doImport) {
  const targetDir = path.resolve("public", "models", modelId)
  const targetPmx = path.join(targetDir, path.basename(srcPmxAbs))
  if (path.resolve(srcDir).toLowerCase() !== path.resolve(targetDir).toLowerCase()) {
    fs.mkdirSync(targetDir, { recursive: true })
    fs.cpSync(srcDir, targetDir, { recursive: true, force: true })
    console.log(`[import] Copied model directory -> ${targetDir}`)
    console.log(`[import] Note: public/models/ is in .gitignore and will NOT be committed to Git.`)
  }
  activePmxAbs = targetPmx
}

console.log(`\n=== Inspecting PMX: ${activePmxAbs} (modelId="${modelId}") ===`)
const bytes = new Uint8Array(fs.readFileSync(activePmxAbs))
const bones = parsePmxBones(bytes)

const CORE_BONES = [
  "センター", "上半身", "頭",
  "左腕", "右腕", "左ひじ", "右ひじ", "左手首", "右手首",
  "左足", "右足", "左ひざ", "右ひざ", "左足首", "右足首",
]
const ENHANCE_BONES = [
  "腰", "グルーブ", "上半身2",
  "左腕捩", "右腕捩", "左手捩", "右手捩",
  "左つま先", "右つま先",
]

const missingCore = CORE_BONES.filter((jp) => !bones.indexByJp.has(jp))
const presentEnhance = ENHANCE_BONES.filter((jp) => bones.indexByJp.has(jp))
const missingEnhance = ENHANCE_BONES.filter((jp) => !bones.indexByJp.has(jp))

console.log(`  Bones parsed: ${bones.bones.length} | Morphs: ${bones.faceMorphs.length}`)
console.log(`  Core bones: ${CORE_BONES.length - missingCore.length}/${CORE_BONES.length}` + (missingCore.length ? ` (MISSING: ${missingCore.join(", ")})` : " (ALL PRESENT)"))
console.log(`  Smooth/Twist/Toe extras (${presentEnhance.length}/${ENHANCE_BONES.length}): ${presentEnhance.join(", ") || "none"}`)
if (missingEnhance.length > 0) {
  console.log(`    Optional extras absent (handled via solver fallbacks): ${missingEnhance.join(", ")}`)
}

// Build or load RigProfile
const profilePath = path.join(path.dirname(activePmxAbs), `${modelId}.rig-profile.json`)
const profile = buildRigProfile(bones, modelId)
if (rebuild || !fs.existsSync(profilePath)) {
  fs.writeFileSync(profilePath, JSON.stringify(profile, null, 2), "utf8")
} else {
  const existing = JSON.parse(fs.readFileSync(profilePath, "utf8"))
  if (existing?.version !== RIG_PROFILE_VERSION) {
    fs.writeFileSync(profilePath, JSON.stringify(profile, null, 2), "utf8")
  }
}

const m = profile.measurements
const slicedCaps = profile.capsules.filter((c) => (c.slices?.length ?? 0) > 0).length
const keyMorphChannels = ["smile", "warm_smile", "happy_squint", "blink", "mouth_a", "shy"]
  .map((ch) => `${ch}=${(profile.morphMap[ch] ?? []).join("/") || "none"}`)

console.log(`  Measurements: height=${m.heightCm}cm, shoulderHalfW=${m.shoulderHalfWidth}u, armLen=${m.armLenUnits}u, legLen=${(profile.legs.l.thighLen + profile.legs.l.shinLen).toFixed(2)}u`)
console.log(`  RigProfile v${profile.version}: ${profile.capsules.length} capsules (${slicedCaps} multi-slice), ${Object.keys(profile.anchors).length} anchors, ${profile.softTissue?.physicsNodes?.length ?? 0} physics nodes`)
console.log(`  Key morphs: ${keyMorphChannels.join(" | ")}`)

// Run 1-second smoke solve + kinematic critic check
let smokeOk = false
let smokeNotes = ""
if (missingCore.length === 0) {
  const smokeIntent: MotionIntent = {
    title: "onboarding_smoke",
    beats: [
      { at: 0.0, effort: "soft", stance: { weightShift: 0 }, hand_l: { mode: "rest" }, hand_r: { mode: "rest" } },
      {
        at: 0.65,
        effort: "soft",
        stance: { weightShift: 0.35, squat: 0.08 },
        hand_l: { mode: "reach", target: "waist_side_l", arc: "akimbo" },
        hand_r: { mode: "reach", target: "wave_r", arc: "outward", grip: "open" },
        face: { smile: 0.6 },
      },
      { at: 1.2, effort: "soft", hand_l: { mode: "rest" }, hand_r: { mode: "rest" } },
    ],
  }
  const solved = solveMotionIntent(smokeIntent, profile, bones)
  const ctx = `@pose b_1 {\n  reach hand_r to wave;\n}\n@animation main {\n  0.65: b_1;\n}`
  const critic = critiquePoseVmd(bones, solved.vmd, ctx, [{ index: 0, start: 0, end: solved.durationSec }])
  smokeOk = Boolean(critic?.passed)
  smokeNotes = `solved ${solved.frameCount}f (${solved.solveTimeMs.toFixed(1)}ms), critic=${critic?.passed ? "PASS" : `FAIL (${critic?.issues.length} issues)`}`
} else {
  smokeNotes = "skipped smoke solve due to missing core humanoid bones (check JP bone names)"
}
console.log(`  Smoke Test: ${smokeNotes}`)
console.log(`  Saved RigProfile: ${profilePath}`)

console.log("\n=== Ready-to-Use MCP Call ===")
if (doImport || path.resolve(activePmxAbs).toLowerCase().includes(`${path.sep}public${path.sep}models${path.sep}`)) {
  console.log(`Use "modelId": "${modelId}" directly in compile_motion_intent / make_motion / inspect_pmx.`)
} else {
  console.log(`Pass "pmxPath": ${JSON.stringify(activePmxAbs)} in compile_motion_intent / make_motion / inspect_pmx.`)
  console.log(`(Or re-run with "--import" to copy the folder into gitignored public/models/${modelId}/ so "modelId": "${modelId}" works automatically.)`)
}

if (missingCore.length > 0 || !smokeOk) {
  process.exitCode = 1
}

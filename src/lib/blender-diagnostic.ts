/**
 * blender-diagnostic.ts — Stage 2/3 Blender 4-View Orthographic + Hero Diagnostic Sheet Generator.
 *
 * Generates self-contained Blender 4.x Python code that:
 *   1. Scrubs to the requested animation frame & auto-frames the evaluated character bounding box.
 *   2. Spawns temporary diagnostic overlays in collection `Kinema_Diag`:
 *        - Ground contact status rings around feet/toes/hands/knees (green = flush [0..4cm], yellow = near, red = sunken <-0.8cm)
 *        - Anatomical spine polyline (腰 -> 上半身 -> 上半身2 -> 首 -> 頭)
 *        - Approximate CoM sphere + vertical plumb drop + XZ support polygon outline
 *   3. Renders 4 distortion-free views (Front Ortho, Side Ortho, 3/4 Hero Persp, Top-Down Ortho) via BLENDER_WORKBENCH.
 *   4. Composites them into a single 2x2 PNG contact sheet using pure numpy + zlib + struct (zero PIL dependency).
 *   5. Always cleans up `Kinema_Diag`, temp cameras, temp renders, and restores previous scene state in `finally`.
 *   6. Returns rich structured 3D geometry telemetry (heights in cm, actual skinned mesh min_z_cm, joint angles, spine straightness).
 */

import fs from "node:fs"
import path from "node:path"
import { sendBlenderCommand, type BlenderBridgeConfig } from "./blender-bridge.ts"

export interface BlenderDiagnosticOptions {
  /** Frame index to capture (default: current scene frame) */
  frame?: number
  /** Optional armature object name override (default: auto-detect first ARMATURE) */
  armatureName?: string
  /** Absolute output PNG path (default: <cwd>\.tmp\blender-diag-f<frame>.png) */
  outPngPath?: string
  /** Pixel size of each quadrant tile (default: 512 -> 1024x1024 final 2x2 sheet) */
  tileSize?: number
  /** Render 3D diagnostic overlays (CoM plumb line, contact rings, spine polyline). Default: true */
  showOverlays?: boolean
  /** Render engine: "workbench" (fast ~0.5s, default) or "eevee" */
  engine?: "workbench" | "eevee"
  /** Blender MCP connection config */
  blender?: BlenderBridgeConfig
}

export interface BlenderDiagnosticTelemetry {
  frame: number
  armatureName: string
  minMeshZCm: number
  maxMeshZCm: number
  heightsCm: Record<string, number>
  jointAnglesDeg: Record<string, number>
  comWorldCm: [number, number, number] | null
  groundContacts: Array<{ bone: string; zCm: number; status: "flush" | "hover" | "penetrating" }>
  comInsideSupport: boolean | null
}

export interface BlenderDiagnosticResult {
  ok: boolean
  outPngPath: string
  width: number
  height: number
  telemetry: BlenderDiagnosticTelemetry
}

/** Build the self-contained Blender Python script for one diagnostic frame. */
export function buildBlenderDiagnosticPython(params: {
  frame?: number
  armatureName?: string
  outPngPath: string
  tmpDir: string
  tileSize: number
  showOverlays: boolean
  engine: "workbench" | "eevee"
}): string {
  const frameExpr = params.frame != null ? String(Math.round(params.frame)) : "None"
  const armExpr = params.armatureName ? JSON.stringify(params.armatureName) : "None"
  const outPng = JSON.stringify(params.outPngPath)
  const tmpDir = JSON.stringify(params.tmpDir)
  const tileSize = Math.max(256, Math.min(1024, Math.round(params.tileSize)))
  const showOverlays = params.showOverlays ? "True" : "False"
  const engineChoice = JSON.stringify(params.engine)

  return `
import bpy, json, math, os, struct, zlib
import numpy as np
from mathutils import Vector, Matrix

TARGET_FRAME = ${frameExpr}
TARGET_ARM_NAME = ${armExpr}
OUT_PNG = ${outPng}
TMP_DIR = ${tmpDir}
TILE = ${tileSize}
SHOW_OVERLAYS = ${showOverlays}
ENGINE_CHOICE = ${engineChoice}
MARKER = "__KINEMA_DIAG_JSON__:"

os.makedirs(os.path.dirname(OUT_PNG), exist_ok=True)
os.makedirs(TMP_DIR, exist_ok=True)

scene = bpy.context.scene
prev_frame = scene.frame_current
prev_cam = scene.camera
prev_engine = scene.render.engine
prev_res_x = scene.render.resolution_x
prev_res_y = scene.render.resolution_y
prev_res_pct = scene.render.resolution_percentage
prev_filepath = scene.render.filepath
prev_fmt = scene.render.image_settings.file_format
prev_color_mode = scene.render.image_settings.color_mode

diag_col_name = "Kinema_Diag"
created_mats = []
created_meshes = []
created_objs = []

def cleanup_diag():
    col = bpy.data.collections.get(diag_col_name)
    if col:
        for obj in list(col.objects):
            data = obj.data
            bpy.data.objects.remove(obj, do_unlink=True)
            if data and getattr(data, "users", 0) == 0:
                if isinstance(data, bpy.types.Mesh): bpy.data.meshes.remove(data)
                elif isinstance(data, bpy.types.Camera): bpy.data.cameras.remove(data)
        bpy.data.collections.remove(col)
    for m in created_mats:
        if m and m.name in bpy.data.materials and m.users == 0:
            bpy.data.materials.remove(m)
    scene.frame_set(prev_frame)
    scene.camera = prev_cam
    scene.render.engine = prev_engine
    scene.render.resolution_x = prev_res_x
    scene.render.resolution_y = prev_res_y
    scene.render.resolution_percentage = prev_res_pct
    scene.render.filepath = prev_filepath
    scene.render.image_settings.file_format = prev_fmt
    scene.render.image_settings.color_mode = prev_color_mode

def make_mat(name, rgba):
    m = bpy.data.materials.new(name=name)
    m.diffuse_color = rgba
    m.use_nodes = True
    bsdf = m.node_tree.nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs["Base Color"].default_value = rgba
        if "Emission Color" in bsdf.inputs:
            bsdf.inputs["Emission Color"].default_value = rgba
            bsdf.inputs["Emission Strength"].default_value = 1.6
    created_mats.append(m)
    return m

def add_cyl_segment(col, name, p0, p1, radius, mat):
    v0, v1 = Vector(p0), Vector(p1)
    diff = v1 - v0
    length = diff.length
    if length < 1e-4:
        return
    bpy.ops.mesh.primitive_cylinder_add(vertices=10, radius=radius, depth=length, location=(v0 + v1) * 0.5)
    obj = bpy.context.active_object
    obj.name = name
    obj.rotation_mode = 'QUATERNION'
    obj.rotation_quaternion = diff.normalized().to_track_quat('Z', 'Y')
    obj.data.materials.append(mat)
    for c in list(obj.users_collection): c.objects.unlink(obj)
    col.objects.link(obj)
    created_objs.append(obj)

def add_ring(col, name, x, y, z, radius, mat):
    pts = 20
    for i in range(pts):
        a0 = 2.0 * math.pi * i / pts
        a1 = 2.0 * math.pi * (i + 1) / pts
        p0 = (x + math.cos(a0) * radius, y + math.sin(a0) * radius, z)
        p1 = (x + math.cos(a1) * radius, y + math.sin(a1) * radius, z)
        add_cyl_segment(col, f"{name}_{i}", p0, p1, 0.005, mat)

def add_sphere(col, name, pos, radius, mat):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=12, ring_count=8, radius=radius, location=pos)
    obj = bpy.context.active_object
    obj.name = name
    obj.data.materials.append(mat)
    for c in list(obj.users_collection): c.objects.unlink(obj)
    col.objects.link(obj)
    created_objs.append(obj)

def point_in_convex_2d(px, py, poly):
    if len(poly) < 3:
        return False
    # Gift wrap / cross sign check
    pts = sorted(set((round(x, 4), round(y, 4)) for x, y in poly))
    if len(pts) < 3: return False
    def cross(o, a, b): return (a[0]-o[0])*(b[1]-o[1]) - (a[1]-o[1])*(b[0]-o[0])
    lo, hi = [], []
    for p in pts:
        while len(lo) >= 2 and cross(lo[-2], lo[-1], p) <= 0: lo.pop()
        lo.append(p)
    for p in reversed(pts):
        while len(hi) >= 2 and cross(hi[-2], hi[-1], p) <= 0: hi.pop()
        hi.append(p)
    hull = lo[:-1] + hi[:-1]
    if len(hull) < 3: return False
    for i in range(len(hull)):
        a, b = hull[i], hull[(i+1)%len(hull)]
        if cross(a, b, (px, py)) < -1e-4:
            return False
    return True

def write_png_rgba(path_out, rgba_u8):
    h, w, _ = rgba_u8.shape
    raw = b"".join(b"\\x00" + rgba_u8[y].tobytes() for y in range(h))
    def chunk(tag, data):
        return struct.pack("!I", len(data)) + tag + data + struct.pack("!I", zlib.crc32(tag + data) & 0xffffffff)
    ihdr = struct.pack("!IIBBBBB", w, h, 8, 6, 0, 0, 0)
    png = b"\\x89PNG\\r\\n\\x1a\\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(raw, 6)) + chunk(b"IEND", b"")
    with open(path_out, "wb") as f:
        f.write(png)

try:
    if TARGET_FRAME is not None:
        scene.frame_set(TARGET_FRAME)
    depsgraph = bpy.context.evaluated_depsgraph_get()

    arm = bpy.data.objects.get(TARGET_ARM_NAME) if TARGET_ARM_NAME else next((o for o in bpy.data.objects if o.type == 'ARMATURE'), None)
    if not arm:
        raise RuntimeError("No ARMATURE found in active Blender scene")

    # Collect evaluated skinned mesh vertices belonging to character meshes
    mesh_objs = [o for o in bpy.data.objects if o.type == 'MESH' and (o.parent == arm or any(m.type == 'ARMATURE' and m.object == arm for m in o.modifiers)) and o.name != diag_col_name]
    if not mesh_objs:
        mesh_objs = [o for o in bpy.data.objects if o.type == 'MESH' and not o.name.startswith("Kinema_")]

    bb_min = Vector((1e9, 1e9, 1e9))
    bb_max = Vector((-1e9, -1e9, -1e9))
    for mo in mesh_objs:
        eval_obj = mo.evaluated_get(depsgraph)
        me = eval_obj.to_mesh()
        if me and len(me.vertices) > 0:
            n_verts = len(me.vertices)
            co = np.empty(n_verts * 3, dtype=np.float32)
            me.vertices.foreach_get("co", co)
            pts = co.reshape((-1, 3))
            mw = np.array(eval_obj.matrix_world, dtype=np.float32)
            w_pts = (pts @ mw[:3, :3].T) + mw[:3, 3]
            vmin = w_pts.min(axis=0)
            vmax = w_pts.max(axis=0)
            bb_min = Vector((min(bb_min.x, float(vmin[0])), min(bb_min.y, float(vmin[1])), min(bb_min.z, float(vmin[2]))))
            bb_max = Vector((max(bb_max.x, float(vmax[0])), max(bb_max.y, float(vmax[1])), max(bb_max.z, float(vmax[2]))))
        eval_obj.to_mesh_clear()

    if bb_min.x > 1e8:
        bb_min, bb_max = Vector((-0.6, -0.6, 0.0)), Vector((0.6, 0.6, 1.8))

    jp_map = {}
    for pb in arm.pose.bones:
        if getattr(pb, "is_mmd_shadow_bone", False):
            continue
        mmd_b = getattr(pb, "mmd_bone", None)
        jname = getattr(mmd_b, "name_j", "") if mmd_b else ""
        if jname:
            jp_map[jname] = pb
        if pb.name not in jp_map:
            jp_map[pb.name] = pb

    def bone_w(jp):
        pb = jp_map.get(jp) or arm.pose.bones.get(jp)
        return (arm.matrix_world @ pb.head) if pb else None

    key_jps = ["腰", "下半身", "上半身", "上半身2", "首", "頭", "左肩", "右肩", "左腕", "右腕", "左ひじ", "右ひじ", "左手首", "右手首", "左足", "右足", "左ひざ", "右ひざ", "左足首", "右足首", "左つま先", "右つま先"]
    pts_w = {jp: bone_w(jp) for jp in key_jps if bone_w(jp) is not None}
    heights_cm = {jp: round(float(v.z) * 100.0, 2) for jp, v in pts_w.items()}

    def ang_deg(a_jp, b_jp, c_jp):
        a, b, c = pts_w.get(a_jp), pts_w.get(b_jp), pts_w.get(c_jp)
        if not (a and b and c): return None
        v1 = (a - b)
        v2 = (c - b)
        if v1.length < 1e-5 or v2.length < 1e-5: return None
        return round(math.degrees(v1.angle(v2)), 1)

    joint_angles = {}
    for label, tri in [
        ("knee_l", ("左足", "左ひざ", "左足首")),
        ("knee_r", ("右足", "右ひざ", "右足首")),
        ("elbow_l", ("左腕", "左ひじ", "左手首")),
        ("elbow_r", ("右腕", "右ひじ", "右手首")),
        ("spine_bend", ("腰", "上半身", "上半身2")),
    ]:
        val = ang_deg(*tri)
        if val is not None:
            joint_angles[label] = val

    # CoM estimate
    com_weights = [("頭", 0.08), ("上半身2", 0.28), ("上半身", 0.14), ("腰", 0.18), ("左腕", 0.045), ("右腕", 0.045), ("左ひざ", 0.115), ("右ひざ", 0.115)]
    com_sum, w_tot = Vector((0, 0, 0)), 0.0
    for jp, w in com_weights:
        p = pts_w.get(jp)
        if p:
            com_sum += p * w
            w_tot += w
    com_w = (com_sum / w_tot) if w_tot > 0 else None

    contact_candidates = ["左手首", "右手首", "左足首", "右足首", "左つま先", "右つま先", "左ひざ", "右ひざ"]
    ground_contacts = []
    support_pts = []
    for jp in contact_candidates:
        p = pts_w.get(jp)
        if not p: continue
        z_cm = p.z * 100.0
        limit_cm = 12.0 if "足首" in jp else 5.0
        if z_cm < -0.8:
            st = "penetrating"
        elif z_cm <= limit_cm:
            st = "flush"
            support_pts.append(p)
        elif z_cm <= limit_cm + 6.0:
            st = "hover"
        else:
            st = None
        if st:
            ground_contacts.append({"bone": jp, "zCm": round(z_cm, 2), "status": st})

    com_inside = point_in_convex_2d(com_w.x, com_w.y, [(p.x, p.y) for p in support_pts]) if (com_w and len(support_pts) >= 3) else None

    # Create temporary Kinema_Diag collection
    old_col = bpy.data.collections.get(diag_col_name)
    if old_col: bpy.data.collections.remove(old_col)
    diag_col = bpy.data.collections.new(diag_col_name)
    scene.collection.children.link(diag_col)

    if SHOW_OVERLAYS:
        mat_green = make_mat("Diag_Green", (0.1, 0.95, 0.25, 1.0))
        mat_yellow = make_mat("Diag_Yellow", (1.0, 0.85, 0.1, 1.0))
        mat_red = make_mat("Diag_Red", (1.0, 0.15, 0.15, 1.0))
        mat_cyan = make_mat("Diag_Cyan", (0.1, 0.9, 1.0, 1.0))
        mat_mag = make_mat("Diag_Magenta", (1.0, 0.15, 0.85, 1.0))

        spine_seq = [pts_w[jp] for jp in ["腰", "上半身", "上半身2", "首", "頭"] if jp in pts_w]
        for i in range(len(spine_seq) - 1):
            add_cyl_segment(diag_col, f"Spine_{i}", spine_seq[i], spine_seq[i+1], 0.009, mat_cyan)

        for gc in ground_contacts:
            p = pts_w[gc["bone"]]
            m = mat_green if gc["status"] == "flush" else (mat_yellow if gc["status"] == "hover" else mat_red)
            add_ring(diag_col, f"Contact_{gc['bone']}", p.x, p.y, 0.003, 0.07, m)

        if com_w:
            add_sphere(diag_col, "CoM_Sphere", com_w, 0.032, mat_mag)
            add_cyl_segment(diag_col, "CoM_Plumb", com_w, (com_w.x, com_w.y, 0.004), 0.007, mat_mag)
            add_ring(diag_col, "CoM_GroundProj", com_w.x, com_w.y, 0.005, 0.055, mat_mag)

        if len(support_pts) >= 2:
            cx = sum(p.x for p in support_pts) / len(support_pts)
            cy = sum(p.y for p in support_pts) / len(support_pts)
            ordered = sorted(support_pts, key=lambda p: math.atan2(p.y - cy, p.x - cx))
            for i in range(len(ordered)):
                a, b = ordered[i], ordered[(i + 1) % len(ordered)]
                add_cyl_segment(diag_col, f"Support_{i}", (a.x, a.y, 0.004), (b.x, b.y, 0.004), 0.005, mat_cyan)

    # Setup Camera & 4 Views
    center = (bb_min + bb_max) * 0.5
    size = bb_max - bb_min
    ortho_scale = max(size.x, size.y, size.z, 0.55) * 1.28
    dist = ortho_scale * 2.4

    cam_data = bpy.data.cameras.new("Kinema_DiagCam")
    cam_obj = bpy.data.objects.new("Kinema_DiagCam", cam_data)
    diag_col.objects.link(cam_obj)
    scene.camera = cam_obj

    if ENGINE_CHOICE == "eevee":
        scene.render.engine = 'BLENDER_EEVEE_NEXT' if 'BLENDER_EEVEE_NEXT' in [e.identifier for e in bpy.types.RenderSettings.bl_rna.properties['engine'].enum_items] else 'BLENDER_EEVEE'
    else:
        scene.render.engine = 'BLENDER_WORKBENCH'
        scene.display.shading.color_type = 'TEXTURE'
        scene.display.shading.light = 'STUDIO'
        scene.display.shading.show_specular_highlight = False
        scene.display.shading.background_type = 'VIEWPORT'
        scene.display.shading.background_color = (0.14, 0.15, 0.17)

    scene.render.resolution_x = TILE
    scene.render.resolution_y = TILE
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = 'PNG'
    scene.render.image_settings.color_mode = 'RGBA'

    def aim_cam(eye, target, up_hint, ortho=True):
        fwd = (Vector(target) - Vector(eye)).normalized()
        right = fwd.cross(Vector(up_hint)).normalized()
        up = right.cross(fwd).normalized()
        rot = Matrix((right, up, -fwd)).transposed().to_4x4()
        cam_obj.matrix_world = Matrix.Translation(Vector(eye)) @ rot
        cam_data.type = 'ORTHO' if ortho else 'PERSP'
        if ortho:
            cam_data.ortho_scale = ortho_scale
        else:
            cam_data.lens = 50.0

    views = [
        ("front", (center.x, center.y - dist, center.z), center, (0, 0, 1), True),
        ("side",  (center.x + dist, center.y, center.z), center, (0, 0, 1), True),
        ("hero",  (center.x + 0.65 * dist, center.y - 0.80 * dist, center.z + 0.35 * dist), center, (0, 0, 1), False),
        ("top",   (center.x, center.y, center.z + dist), center, (0, 1, 0), True),
    ]

    tiles = []
    for name_v, eye, tgt, up_v, is_ortho in views:
        aim_cam(eye, tgt, up_v, is_ortho)
        p_out = os.path.join(TMP_DIR, f"_diag_{name_v}.png")
        scene.render.filepath = p_out
        bpy.ops.render.render(write_still=True)
        img = bpy.data.images.load(p_out, check_existing=False)
        px = np.empty(TILE * TILE * 4, dtype=np.float32)
        img.pixels.foreach_get(px)
        bpy.data.images.remove(img)
        # Blender images are bottom-to-top -> flip vertically cleanly for PNG top-to-bottom
        arr = np.clip(px.reshape((TILE, TILE, 4))[::-1] * 255.0, 0, 255).astype(np.uint8)
        tiles.append(arr)
        try: os.remove(p_out)
        except Exception: pass

    grid = np.zeros((TILE * 2, TILE * 2, 4), dtype=np.uint8)
    grid[0:TILE, 0:TILE] = tiles[0]
    grid[0:TILE, TILE:TILE*2] = tiles[1]
    grid[TILE:TILE*2, 0:TILE] = tiles[2]
    grid[TILE:TILE*2, TILE:TILE*2] = tiles[3]
    # Crisp 2px grid divider lines
    grid[TILE-1:TILE+1, :, :] = [70, 78, 90, 255]
    grid[:, TILE-1:TILE+1, :] = [70, 78, 90, 255]
    write_png_rgba(OUT_PNG, grid)

    telemetry = {
        "frame": int(scene.frame_current),
        "armatureName": arm.name,
        "minMeshZCm": round(float(bb_min.z) * 100.0, 2),
        "maxMeshZCm": round(float(bb_max.z) * 100.0, 2),
        "heightsCm": heights_cm,
        "jointAnglesDeg": joint_angles,
        "comWorldCm": [round(com_w.x * 100.0, 1), round(com_w.y * 100.0, 1), round(com_w.z * 100.0, 1)] if com_w else None,
        "groundContacts": ground_contacts,
        "comInsideSupport": com_inside,
    }
    print(MARKER + json.dumps(telemetry, ensure_ascii=False))
finally:
    cleanup_diag()
`
}

export async function renderBlenderDiagnosticSheet(
  opts: BlenderDiagnosticOptions = {},
): Promise<BlenderDiagnosticResult> {
  const tileSize = opts.tileSize ?? 512
  const outPngPath = path.resolve(
    opts.outPngPath ?? path.join(process.cwd(), ".tmp", `blender-diag-f${opts.frame ?? "cur"}.png`),
  )
  const tmpDir = path.dirname(outPngPath)
  fs.mkdirSync(tmpDir, { recursive: true })

  const code = buildBlenderDiagnosticPython({
    frame: opts.frame,
    armatureName: opts.armatureName,
    outPngPath,
    tmpDir,
    tileSize,
    showOverlays: opts.showOverlays !== false,
    engine: opts.engine ?? "workbench",
  })

  const res = await sendBlenderCommand<{ result?: string; output?: string }>("execute_code", { code }, opts.blender)
  const rawOut = typeof res?.result === "string"
    ? res.result
    : typeof res?.output === "string"
      ? res.output
      : JSON.stringify(res ?? "")

  const marker = "__KINEMA_DIAG_JSON__:"
  const idx = rawOut.lastIndexOf(marker)
  if (idx < 0) {
    throw new Error(`Blender diagnostic did not emit telemetry marker. Output:\n${rawOut}`)
  }
  const line = rawOut.slice(idx + marker.length).split(/\r?\n/)[0].trim()
  const telemetry = JSON.parse(line) as BlenderDiagnosticTelemetry

  if (!fs.existsSync(outPngPath)) {
    throw new Error(`Diagnostic PNG was not written to ${outPngPath}`)
  }

  return {
    ok: true,
    outPngPath,
    width: tileSize * 2,
    height: tileSize * 2,
    telemetry,
  }
}

<p align="center">
  <img src="logo.svg" alt="PoPo Logo" width="72" />
</p>

<h1 align="center">PoPo — Semantic-Kinematic MMD / PMX Motion Workbench</h1>

<p align="center">
  面向 <b>MMD (`.pmx` / `.vmd`)</b> 角色的三维语义运动学引擎、<b>MCP Server</b> 工具链、<b>Blender `mmd_tools`</b> 四视角视觉诊断闭环，以及基于 <b>Babylon.js + `reze-engine`</b> 的 Web 3D 实时舞台。
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Node.js-%E2%89%A522.18-339933?logo=node.js&logoColor=white" alt="Node.js >= 22.18" />
  <img src="https://img.shields.io/badge/Next.js-15.5-000000?logo=next.js" alt="Next.js 15.5" />
  <img src="https://img.shields.io/badge/Babylon.js-8.11-BB464B" alt="Babylon.js 8.11" />
  <img src="https://img.shields.io/badge/Blender-4.2%2B%20mmd__tools-EA7600?logo=blender&logoColor=white" alt="Blender 4.2+" />
  <img src="https://img.shields.io/badge/License-GPL--3.0-blue" alt="GPL-3.0" />
</p>

---

## 项目概览

**PoPo** 解决 LLM 直接编写底层骨骼欧拉角/四元数时常见的“穿地、穿模、肢体反关节、动作僵硬、质心失衡”等问题。它把任意导入的 `.pmx` 模型自动解析为带**多切片椭圆防撞包络**、**网格顶点吸附锚点**与**质量分布代理**的 `RigProfile`，并对外提供两条互补通路：

1. **高级语义-运动学编排 (`MotionIntent` / `DuoMotionIntent`)**：无需外部动作捕捉素材，大模型直接用“骨盆 6-DOF 位姿、手脚地面/空中接触目标、拉班四维力效 (LMA)、费茨定律自动时序、全身协同肌群、动态多支点质心平衡”来驱动单人复杂全身运动（瑜伽、俯卧撑、武术高侧踢、跑步与急停）以及双人交互（握手、击掌、搭肩、扶腰）。
2. **MPL2 文本姿态语言 (`mmd-mpl` WASM) + 动作原语库 (`make_motion`)**：支持 24 种参数化动作原语与自由 MPL2 脚本编译、逐帧 FK 贴地烘焙 (`ground-bake`)、运动学质量门禁 (`pose-critic`) 与实时推送至 Web 舞台。

同时内置 **Blender `mmd_tools` 四视角诊断环 (`render_blender_diagnostic_sheet`)**：一键渲染正视/侧视/3/4 主视角/顶视 2×2 诊断图，叠加地面接触环、CoM 铅垂线、支撑多边形与脊柱折线，直接形成“编译 → Blender 渲染看图 → 微调参数”的闭环。

---

## 视觉效果展示

### 1. Blender 四视角 3D 诊断闭环（全身体态、多支点质心与地面接触验证）

> 每个诊断拼图按固定四象限输出：**左上 = 正视正交 (`Front Ortho`)**、**右上 = 侧视正交 (`Side Ortho`)**、**左下 = 3/4 透视 (`Hero Persp`)**、**右下 = 顶视正交 (`Top Ortho`)**，叠加青色支撑多边形/脊柱线、品红质心 (CoM) 铅垂线，以及绿/黄/红地面接触状态环。

| 瑜伽下犬式 (`Downward Dog`, 卡芙卡) | 武术高侧踢 (`High Side Kick`, 单腿 CoM 平衡) | 标准俯卧撑 (`Push-ups`, 托帕 + 飘带防穿地) |
| :---: | :---: | :---: |
| ![下犬式4视角诊断图](docs/images/diag-yoga-downward-dog.png) | ![高侧踢4视角诊断图](docs/images/diag-high-side-kick.png) | ![俯卧撑4视角诊断图](docs/images/diag-pushup.png) |

### 2. Web 3D 实时舞台与 MPL Playground

| 自然语言起姿舞台 (`/`) | MPL2 在线编辑器与预览 (`/playground`) |
| :---: | :---: |
| ![Web 3D 舞台首页](screenshots/1.png) | ![MPL2 Playground](screenshots/2.png) |

---

## 现在能实现什么功能？

### 1. 自动模型解剖学建模 (`RigProfile`)
- **骨骼与拓扑解析**（[pmx-bones.ts](src/lib/pmx-bones.ts)、[model-geometry.ts](src/lib/model-geometry.ts)）：解析任意 `.pmx`（含标准 TDA / 星铁风格改模 / `Hip` 过渡骨 / `腕捩` 扭转骨），计算世界静止坐标、赋予层级 (grant) 关系与足底最小 Y 偏移。
- **自动骨架画像**（[rig-profile.ts](src/lib/rig-profile.ts)）：
  - 基于真实顶点切片构建头部、胸腔、腹部、骨盆、大腿、小腿的**多切片椭圆防撞包络 (`WorldHull`)**；
  - 从顶点与面部表情 Morph 自动校准语义表面锚点（`cheek_l/r`、`chin`、`mouth`、`forehead`、`heart`、`waist_side_l/r`、`wave_l/r`、`inner_thigh_l/r`、`knee_front_l/r` 等）；
  - 建立 `massProxy` 身体各段质量代理，供实时质心 (CoM) 推算与平衡补偿。

### 2. 全身多支点混合动力学求解 (`MotionIntent` → 30fps `.vmd`)
- **全身 6-DOF 骨盆与多接触约束**（[motion-contacts.ts](src/lib/motion-contacts.ts)、[rig-solver.ts](src/lib/rig-solver.ts)）：
  - `pelvis`：以人体真实髋/腰高度 (`heightCm`)、俯仰 (`pitchDeg`，正值为前倾/俯卧撑、负值为仰卧)、侧翻 (`rollDeg`)、转向 (`yawDeg`) 与 `contact: "floor"` 驱动全身基底。
  - `hand_l / hand_r`：支持 `mode: "rest" | "reach" | "floor"`；`floor` 模式支持地面坐标（cm）、手掌平贴、五指朝向 (`fingersDir`) 与肘极向量 (`elbowPole: "back_out" | "inward" | "up"`)；`reach` 模式支持面部/腰部/空中目标的肩心球面弧线与 6-DOF 手腕基底对齐，及食指-小指-前臂多点包络防穿模推离。
  - `foot_l / foot_r`：支持 `mode: "floor" | "reach" | "kneel"`，兼容地面落点、3D 空中目标（高侧踢/跨栏）、靠腿语义锚点（树式 `inner_thigh_l`）、定制膝关节极向量 (`kneePole`)、跖屈/背屈 (`footPitchDeg`) 与脚趾铰链 (`toeBendDeg`)。
  - **动态支撑多边形质心平衡**：单腿支撑时锁定 CoM 投影在支撑脚上方；四肢撑地时按二维凸包边界约束；双脚站立时按重心偏移 (`weightShift`) 自然配合重心回弹与对侧拮抗肌姿。
- **动力学质感、时间轴与真实步态**：
  - **LMA 四维力效与起动波**（[motion-lma.ts](src/lib/motion-lma.ts)）：`effort`（`soft`/`snappy`/`bouncy`/`heavy`）与 `lma`（Weight/Time/Space/Flow）驱动二阶弹簧-阻尼系统，配合 `initiate`（`eyes`/`head`/`chest`/`hip`/`hand_l/r`）产生头眼领先、躯干跟随、手腕滞后甩动的波浪层级。
  - **费茨定律因果时序**（[motion-timing.ts](src/lib/motion-timing.ts)）：可省略绝对时间戳 `at`，改用 `duration` 预设、`hold` 停顿及 `after.overlap` 因果衔接，由三维目标距离与精度自动推导过渡时长并警告超速移动。
  - **协同肌群与语义旋转基元**（[motion-synergies.ts](src/lib/motion-synergies.ts)、[motion-primitives.ts](src/lib/motion-primitives.ts)）：内置 10 组耦合肌群流形（如 `contrapposto_l/r`、`shy_inward`、`confident_open`、`alert_ready` 等）和统一右手系旋转原语，彻底杜绝坐标轴正负号写反。
  - **世界空间步态与急停**（[motion-locomotion.ts](src/lib/motion-locomotion.ts)）：支持 `idle` / `walk` / `run` / `brake` / `recover` 8 相步态与急停前倾重心控制。
  - **次级软组织与 Verlet 物理**（`rig-solver.ts` Layer 5 & 6）：支持胸部惯性软组织微动及头发/丝带/裙摆 Verlet 弹簧链（含身体包络碰撞与地面 `y ≥ 0.16u` 防穿地钳位）。

### 3. 双人协同编舞 (`DuoMotionIntent`)
- [duo.ts](src/lib/duo.ts) + [duo-solver.ts](src/lib/duo-solver.ts)：双角色在共享世界坐标下联合求解 30fps `.vmd`（支持每拍移动 root 位姿 `placementA`/`placementB`、动态 `partner:*` 手部目标、`hold_hands` / `high_five` / `pat_shoulder` / `hand_on_waist` 接触、注视同步、跨角色身体与布料避障，以及 Blender 双人根摆放坐标换算）。

### 4. MPL2 编译、24 个动作原语与质量门禁
- **动作原语库**（[motion-lexicon.ts](src/lib/motion-lexicon.ts)）：内置 `wave_hand`, `nod_yes`, `shake_head`, `bow`, `sit`, `stand_up`, `arms_up`, `jumping_jack`, `tilt_head`, `look_around`, `punch`, `idle_stand`, `idle_breathe`, `akimbo`, `salute`, `think_chin`, `shy_cheek`, `heart_chest`, `cheer`, `talk_explain`, `step_closer`, `weight_shift`, `goodbye_wave`, `squat` 共 **24 个**参数化原语，支持 `cycles`/`depth`/`tempo`/`mirror`/`targetDuration` 拼接与动作扩展。
- **全自动质量门禁**（[pose-critic.ts](src/lib/pose-critic.ts)、[pose-audit.ts](src/lib/pose-audit.ts)、[ground-bake.ts](src/lib/ground-bake.ts)）：按播放器实际逐帧曲线插值评估穿地 (`ground_penetration`)、悬空脚 (`floating_foot`)、肘过肩 (`elbow_above_shoulder`)、挡眼 (`hand_blocking_eyes`)、自穿模 (`body_clipping`) 与站姿失衡 (`spine_imbalance`)。
- **纯 Node 软渲染视图**（[pose-renderer.ts](src/lib/pose-renderer.ts)）：无需浏览器或 Blender 即可离线渲染正视/侧视/透视三视图与多帧故事板 PNG。

### 5. Blender 4.2+ 实时控制与 4 视角诊断
- [blender-bridge.ts](src/lib/blender-bridge.ts) & [blender-diagnostic.ts](src/lib/blender-diagnostic.ts)：通过 `blender_mcp.py` TCP Socket（默认 `127.0.0.1:9876`）直接驱动本地 Blender GUI，配合 [popo-blender-mmd Skill](.agents/skills/popo-blender-mmd/SKILL.md) 完成 PMX/VMD 导入、关闭残留 IK 开关、`AUTO_CLAMPED` F-Curve 平滑、`CORRECTIVE_SMOOTH` 修型及 4 视角诊断拼图渲染。

### 6. Web 3D 舞台 & 多端生态
- **Next.js Web 应用**（`http://localhost:4000`）：
  - `/`：对话式自然语言 / 图像起姿 3D 舞台（支持 OpenAI API 驱动与 MediaPipe 视觉姿态对齐，`/api/pose-generate`、`/api/pose-generate-long`）；
  - `/playground`：带语法检查的 CodeMirror MPL2 编辑器，支持导入 `.vpd`/`.vmd`/图像并导出 `.vmd`；
  - `/api/stage-push` & `?embed=1`：供 `popo-mmd` MCP 与 [dsh-stage](dsh-stage/README.md) 侧边栏实时推送 VMD 到浏览器播放。
- **Antigravity Plugin**：见 [antigravity-plugin/popo-mmd/README.md](antigravity-plugin/popo-mmd/README.md)。

---

## MCP 工具列表（15 个工具）

由 [popo-mcp-server.ts](src/mcp/popo-mcp-server.ts) 通过 stdio JSON-RPC 2.0 暴露：

| 类别 | 工具名 | 用途 |
| :--- | :--- | :--- |
| **一站式编译** | `make_motion` | 输入 MPL2 或动作原语 → 编译 → 增强/贴地烘焙 → 质量门禁 → 输出故事板 PNG & 曲线遥测（可选直推舞台） |
| **高级语义编排** | `compile_motion_intent` | 编译单人 `MotionIntent` JSON（支持 `pelvis`/`foot_l/r`/`hand(floor|reach)`/LMA/Fitts/跑步急停/物理链） |
| **双人联合编舞** | `compile_duo_motion_intent` | 编译双人 `DuoMotionIntent` JSON，联合求解双 `.vmd` 与互防穿模报告 |
| **模型检查** | `list_models` / `inspect_pmx` | 列出 `public/models` 可用角色；读取 PMX 骨骼、安全表情表、合法锚点与动作原语参数 |
| **分步 MPL 工具** | `compile_and_inspect_mpl2` | 编译并审校 MPL2 片段 |
| | `render_pose_views` | 渲染单/多帧软正交多视图 PNG |
| | `export_motion` | 按 `final`（含烘焙）或 `blocking`（供 Blender 精修）模式导出 `.mpl` / `.vmd` |
| **VMD 核验推送** | `inspect_vmd_file` / `push_vmd_to_stage` | 审校外部或 Blender 导出的 `.vmd` 文件；通过门禁后直接推送至 Web 舞台 |
| **双人检测** | `inspect_duo` | 在共享世界空间检测任意两个 `.vmd` 或 MPL 脚本的跨角色距离、穿模与 Blender 根坐标 |
| **Blender 联动** | `get_blender_scene_info` / `execute_blender_code` / `get_blender_viewport` | 检查 Blender 场景、执行 `bpy` / `mmd_tools` 脚本、截取视口 PNG |
| **4 视角诊断** | `render_blender_diagnostic_sheet` | 自动对焦并渲染 2×2 四视角诊断图（含 CoM、支撑区、接触环叠加层）+ 蒙皮最低点/关节角度遥测 |

---

## 快速开始

### 环境要求
- **Node.js ≥ 22.18**（支持直接运行 `.ts` 文件，如 Node 22.18 / 24 / 26+）
- 本地 `.pmx` 模型放在 `public/models/<modelId>/` 下（本仓库 `.gitignore` 已忽略第三方 `.pmx`/模型贴图），或在调用 MCP 工具时通过 `pmxPath` 指定任意本地 `.pmx` 路径
- *(可选)* **Blender 4.2+** + **`mmd_tools`** + **`blender_mcp.py`** 插件（默认监听 `127.0.0.1:9876`，可通过 `BLENDER_HOST` / `BLENDER_PORT` 配置）

### 1. 安装依赖与启动 Web 舞台

```bash
npm install
npm run dev
# 浏览器打开 http://localhost:4000 或 http://localhost:4000/playground
```

*(若需在首页直接使用 AI 文本起姿接口，可在 `.env.local` 配置 `OPENAI_API_KEY`；单纯使用 MCP 编译与 Playground 本地预览无需 API Key。)*

### 2. 启动 / 接入 PoPo MCP Server

```bash
node src/mcp/popo-mcp-server.ts
```

也可直接配置在 Antigravity / Claude Code / Cursor 的 MCP JSON 中（参考 [antigravity-plugin/popo-mmd/mcp_config.example.json](antigravity-plugin/popo-mmd/mcp_config.example.json)）。

### 3. `MotionIntent` 多支点动作调用示例

```json
{
  "modelId": "topaz",
  "outVmdPath": ".tmp/pushups.vmd",
  "intent": {
    "title": "standard_pushups",
    "beats": [
      {
        "at": 0.0,
        "pelvis": { "heightCm": 36, "pitchDeg": 82 },
        "hand_l": { "mode": "floor", "target": [24, -46], "elbowPole": "back_out" },
        "hand_r": { "mode": "floor", "target": [-24, -46], "elbowPole": "back_out" },
        "foot_l": { "mode": "floor", "target": [11, 86], "footPitchDeg": -58, "toeBendDeg": 45 },
        "foot_r": { "mode": "floor", "target": [-11, 86], "footPitchDeg": -58, "toeBendDeg": 45 },
        "gaze": { "target": "floor" }
      },
      {
        "at": 0.85,
        "hold": 0.15,
        "effort": "heavy",
        "pelvis": { "heightCm": 21, "pitchDeg": 86, "contact": "floor" },
        "hand_l": { "mode": "floor", "target": [24, -46], "elbowPole": "back_out" },
        "hand_r": { "mode": "floor", "target": [-24, -46], "elbowPole": "back_out" },
        "foot_l": { "mode": "floor", "target": [11, 86], "footPitchDeg": -58, "toeBendDeg": 45 },
        "foot_r": { "mode": "floor", "target": [-11, 86], "footPitchDeg": -58, "toeBendDeg": 45 },
        "gaze": { "target": "floor" }
      }
    ]
  }
}
```

---

## 目录结构

```text
PoPo/
├── src/
│   ├── mcp/popo-mcp-server.ts        # 15-tool stdio MCP Server 入口
│   ├── lib/
│   │   ├── rig-profile.ts            # PMX 自动解析：椭圆切片包络、表面锚点、massProxy
│   │   ├── rig-solver.ts             # 30fps 分层全身求解器（IK + 6-DOF 掌底 + Verlet）
│   │   ├── motion-contacts.ts        # 6-DOF 骨盆、手脚地面/空中接触、动态质心多边形
│   │   ├── motion-lma.ts             # 拉班四维力效 (LMA) 与起动波传播
│   │   ├── motion-timing.ts          # 费茨定律自动定拍与因果时序
│   │   ├── motion-synergies.ts       # 10 组人体耦合协同肌群 + 质心反补偿
│   │   ├── motion-locomotion.ts      # 8 相步态、跑动与急停求解器
│   │   ├── motion-primitives.ts      # 语义坐标系旋转基元（单一真实来源）
│   │   ├── duo.ts / duo-solver.ts    # 双人世界坐标转换与联合编舞求解
│   │   ├── blender-bridge.ts         # Blender Socket TCP 客户端
│   │   ├── blender-diagnostic.ts     # 4 视角 3D 诊断图渲染与遥测提取
│   │   ├── motion-lexicon.ts         # 24 个参数化 MPL 动作原语
│   │   ├── pose-critic.ts / pose-audit.ts / ground-bake.ts / pose-renderer.ts
│   │   └── mpl2.ts / pmx-bones.ts / fk.ts / vmd-enhancer.ts / vmd-morph.ts
│   ├── app/                          # Next.js 15 App Router（舞台 /playground / API）
│   └── components/                   # Babylon.js 3D 场景与 CodeMirror MPL 编辑器
├── .agents/skills/popo-blender-mmd/  # Blender + PoPo 联用工作流 Skill
├── antigravity-plugin/popo-mmd/      # Antigravity 独立插件配置模板
├── dsh-stage/                        # DSH 右侧栏舞台集成插件
├── docs/                             # 技术方案文档与 4 视角诊断图示例
└── scripts/                          # 自动化压力测试、MCP 测试与 Blender 联调脚本
```

---

## 验证与测试

仓库内各子系统均配有可直接执行的自动化校验脚本：

```bash
# 1. TypeScript 静态类型检查
npx tsc --noEmit

# 2. 全身求解器压力测试（topaz & caelus，10 项全量 critic 校验）
npm run test:rig

# 3. 多支点复杂动作测试（瑜伽下犬式/眼镜蛇、俯卧撑、高侧踢 + 树式）
node scripts/test-multi-contact.ts

# 4. 双人联合求解与互防穿模测试（7 项校验）
node scripts/test-duo.mjs

# 5. MCP Server 全工具契约与门禁测试（18 项端到端检查）
node scripts/test-mcp-server.mjs
```

---

## 开源协议

本项目基于 [GNU General Public License v3.0 (GPL-3.0)](LICENSE) 开源。

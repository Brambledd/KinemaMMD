<h1 align="center">KinemaMMD — Semantic-Kinematic MMD / PMX Motion Engine</h1>

<p align="center">
  面向 <b>MMD (`.pmx` / `.vmd`)</b> 角色的语义运动学求解引擎、<b>MCP Server</b> 工具链与 <b>Blender `mmd_tools`</b> 四视角视觉诊断闭环。
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Node.js-%E2%89%A522.18-339933?logo=node.js&logoColor=white" alt="Node.js >= 22.18" />
  <img src="https://img.shields.io/badge/TypeScript-5.x-3178C6?logo=typescript&logoColor=white" alt="TypeScript" />
  <img src="https://img.shields.io/badge/Blender-4.2%2B%20mmd__tools-EA7600?logo=blender&logoColor=white" alt="Blender 4.2+" />
  <img src="https://img.shields.io/badge/License-GPL--3.0-blue" alt="GPL-3.0" />
</p>

---

## 项目概览

**KinemaMMD** 将任意 `.pmx` 角色模型自动解析为带有**多切片椭圆防撞包络**、**网格顶点吸附锚点**与**质量分布代理**的解剖学画像 (`RigProfile`)，使大模型无需外部动作捕捉素材，也无需手写易错的骨骼欧拉角，即可通过高级语义编排稳定生成高难度 30fps `.vmd` 动作并联动 **Blender 4.2+ `mmd_tools`** 完成四视角视觉核验：

1. **全身多支点运动学编排 (`MotionIntent` / `compile_motion_intent`)**：支持 6-DOF 骨盆 (`pelvis`)、手掌撑地 (`hand.mode="floor"`)、双足接地/踢腿/跪姿 (`foot_l/foot_r`)、动态支撑多边形质心平衡、LMA 四维力效与起动波、费茨定律自动定拍、8 相跑动与急停步态，以及带地面防穿插钳位的 Verlet 二次物理链。
2. **双人联合编舞 (`DuoMotionIntent` / `compile_duo_motion_intent`)**：共享世界坐标下双角色协同求解、动态 `partner:*` 手部接触（握手/击掌/搭肩/扶腰）与跨角色防穿模避障。
3. **MPL2 DSL 与动作原语库 (`make_motion`)**：支持 24 种参数化动作原语与 MPL2 文本脚本编译、逐帧贴地烘焙 (`ground-bake`) 与运动学门禁 (`pose-critic`)。
4. **Blender 四视角 3D 诊断闭环 (`render_blender_diagnostic_sheet`)**：一键渲染正视/侧视/3/4 主视角/顶视 2×2 诊断拼图，自动叠加接地状态环、质心铅垂线、支撑凸包与脊柱折线，并返回真实蒙皮最低点高度与关节角度遥测。

---

## 视觉效果展示（Topaz Blender 实机渲染）

| 四视角诊断闭环：标准俯卧撑 (`Push-up`) | 8 相生物力学步态：跑步腾空 (`Run Flight`) | 动力学制动：紧急刹车 (`Emergency Brake`) |
| :---: | :---: | :---: |
| ![Topaz 俯卧撑四视角诊断图](docs/images/topaz-pushup-diag.png) | ![Topaz 跑步腾空 Blender 渲染](docs/images/topaz-run.png) | ![Topaz 跑步急停 Blender 渲染](docs/images/topaz-brake.png) |

> **左图四视角象限说明**：左上 = 正视正交 (`Front Ortho`)，右上 = 侧视正交 (`Side Ortho`)，左下 = 3/4 透视 (`Hero Persp`)，右下 = 顶视正交 (`Top Ortho`)。可见托帕双手掌面平贴绿环、前足跖屈支撑、CoM 品红铅垂落于支撑凸包正中，长飘带被 Layer 6 Verlet 地面钳位顺滑托在垫面上。

---

## 核心功能模块

### 1. 自动 PMX 解剖学建模 (`RigProfile`)
- **骨骼与拓扑解析**（[pmx-bones.ts](src/lib/pmx-bones.ts)、[model-geometry.ts](src/lib/model-geometry.ts)）：解析任意 `.pmx`（支持标准 TDA、星铁等高自由度改模、`Hip` 过渡骨与 `腕捩` 扭转骨），计算静止世界坐标、赋予层级 (grant) 关系与足底最小 Y 偏移。
- **自动骨架画像**（[rig-profile.ts](src/lib/rig-profile.ts)）：
  - 基于真实顶点切片抽取头、胸、腹、骨盆、大腿、小腿的**多切片椭圆防撞包络 (`WorldHull`)**；
  - 从顶点与面部 Morph 自动校准语义表面锚点（`cheek_l/r`、`chin`、`mouth`、`forehead`、`heart`、`waist_side_l/r`、`wave_l/r`、`inner_thigh_l/r`、`knee_front_l/r` 等）；
  - 构建 `massProxy` 分段质量代理与开放/闭合表情双通道映射（保持微笑睁眼、眨眼避让已闭眼帧）。

### 2. 全身多支点混合动力学求解 (`MotionIntent` → 30fps `.vmd`)
- **6-DOF 骨盆与多接触约束**（[motion-contacts.ts](src/lib/motion-contacts.ts)、[rig-solver.ts](src/lib/rig-solver.ts)）：
  - `pelvis`：以人体真实腰/髋高度 (`heightCm`)、俯仰 (`pitchDeg`)、侧翻 (`rollDeg`)、转向 (`yawDeg`) 及 `contact: "floor"` 驱动全身基底。
  - `hand_l / hand_r`：支持 `mode: "rest" | "reach" | "floor"`；撑地模式支持地面 `[xCm, zCm]` 落点、手掌平贴、五指朝向 (`fingersDir`) 与肘极向量 (`elbowPole: "back_out" | "inward" | "up"`)；抓取/接触模式采用肩心球面弧线、6-DOF 掌面基底对齐及五指+前臂多点包络防穿模。
  - `foot_l / foot_r`：支持 `mode: "floor" | "reach" | "kneel"`，兼容地面落点、3D 空中踢腿目标、靠腿语义锚点（树式 `inner_thigh_l`）、膝盖朝向 (`kneePole`)、跖屈/背屈 (`footPitchDeg`) 与脚趾铰链 (`toeBendDeg`)。
  - **动态支撑多边形质心平衡 (`computeMultiContactBalance`)**：单腿支撑时锁定 CoM 投影在支撑脚上方；四肢撑地时按二维凸包边界收敛；双脚站立时随重心偏移生成自然髋滚与对侧平衡补偿。
- **质感引擎与物理链**：
  - **LMA 四维力效与起动波**（[motion-lma.ts](src/lib/motion-lma.ts)）：驱动二阶弹簧-阻尼动态（Weight/Time/Space/Flow）与由眼/头/胸/髋发起的动作传递波。
  - **费茨定律因果定拍**（[motion-timing.ts](src/lib/motion-timing.ts)）：支持省略绝对时间戳 `at`，按三维位移与目标精度自动推算 `duration` 并处理 `hold` 与 `after.overlap` 动作衔接。
  - **10 组协同肌群与统一旋转基元**（[motion-synergies.ts](src/lib/motion-synergies.ts)、[motion-primitives.ts](src/lib/motion-primitives.ts)）：封装右手系语义旋转原语（彻底消除轴向符号错配）与耦合姿态流形。
  - **世界空间步态与急停**（[motion-locomotion.ts](src/lib/motion-locomotion.ts)）：内置 `idle` / `walk` / `run` / `brake` / `recover` 8 相步态与支撑脚世界锁定。
  - **次级软组织与 Verlet 物理**（`rig-solver.ts` Layer 5 & 6）：胸部惯性软组织耦合 + 头发/丝带/裙摆 Verlet 链（含身体包络碰撞与地面防穿地钳位）。

### 3. 双人协同编舞 (`DuoMotionIntent`)
- [duo.ts](src/lib/duo.ts) + [duo-solver.ts](src/lib/duo-solver.ts)：共享世界坐标下的双角色联合 30fps 求解，支持每拍 root 位姿移动、动态 `partner:*` 追踪目标、声明式接触（`hold_hands` / `high_five` / `pat_shoulder` / `hand_on_waist`）、可选双向注视以及跨角色椭圆碰撞避让。

### 4. MPL2 编译、24 个动作原语与自动化门禁
- **动作原语库**（[motion-lexicon.ts](src/lib/motion-lexicon.ts)）：内置 `wave_hand`, `nod_yes`, `shake_head`, `bow`, `sit`, `stand_up`, `arms_up`, `jumping_jack`, `tilt_head`, `look_around`, `punch`, `idle_stand`, `idle_breathe`, `akimbo`, `salute`, `think_chin`, `shy_cheek`, `heart_chest`, `cheer`, `talk_explain`, `step_closer`, `weight_shift`, `goodbye_wave`, `squat` 共 **24 个**参数化原语。
- **零成本运动学门禁**（[pose-critic.ts](src/lib/pose-critic.ts)、[pose-audit.ts](src/lib/pose-audit.ts)、[ground-bake.ts](src/lib/ground-bake.ts)）：按播放器真实逐帧插值检查 `ground_penetration`、`floating_foot`、`elbow_above_shoulder`、`hand_blocking_eyes`、`body_clipping`、`spine_imbalance`。
- **离线软渲染视图**（[pose-renderer.ts](src/lib/pose-renderer.ts)）：无需打开 Blender 即可输出三视图与多帧故事板 PNG。

### 5. Blender 4.2+ 实时联动与 4 视角诊断
- [blender-bridge.ts](src/lib/blender-bridge.ts) & [blender-diagnostic.ts](src/lib/blender-diagnostic.ts)：通过 `blender_mcp.py` TCP Socket（默认 `127.0.0.1:9876`）控制本地 Blender，配合 [kinema-blender-mmd Skill](.agents/skills/kinema-blender-mmd/SKILL.md) 完成一键导入/IK 清理/F-Curve 平滑/Corrective Smooth 与四视角诊断闭环。

---

## MCP 工具列表（14 个工具）

由 [mmd-mcp-server.ts](src/mcp/mmd-mcp-server.ts) 通过 stdio JSON-RPC 2.0 暴露：

| 类别 | 工具名 | 说明 |
| :--- | :--- | :--- |
| **一站式编译** | `make_motion` | 编译 MPL2 或动作原语 → 增强/贴地烘焙 → 质量门禁 → 输出故事板 PNG 与逐帧遥测 |
| **高级全身编排** | `compile_motion_intent` | 编译单人 `MotionIntent` JSON（支持 6-DOF 骨盆、手脚地面/空中接触、LMA、Fitts、步态、Verlet） |
| **双人联合编舞** | `compile_duo_motion_intent` | 编译双人 `DuoMotionIntent` JSON，输出双 `.vmd` 与互防穿模报告 |
| **模型检查** | `list_models` / `inspect_pmx` | 列出 `public/models` 可用 `.pmx`；检查骨骼、安全表情、有效锚点与原语列表 |
| **分步 MPL 工具** | `compile_and_inspect_mpl2` | 编译并审校 MPL2 脚本 |
| | `render_pose_views` | 渲染离线正交多视图/故事板 PNG |
| | `export_motion` | 按 `final`（含烘焙）或 `blocking`（稀疏阻塞帧供 Blender 精修）导出 `.mpl` / `.vmd` |
| **外部 VMD 审校** | `inspect_vmd_file` | 对任意 `.vmd`（如 Blender 导出成品）执行逐帧 FK 贴地、碰撞与平衡审计 |
| **双人检测** | `inspect_duo` | 在共享世界空间检查两个 `.vmd` 或 MPL 的距离、穿模与 Blender 根坐标 |
| **Blender 控制** | `get_blender_scene_info` / `execute_blender_code` / `get_blender_viewport` | 查询 Blender 场景、执行 `bpy` / `mmd_tools` 脚本、截取当前视口 PNG |
| **4 视角诊断** | `render_blender_diagnostic_sheet` | 自动对焦并渲染 2×2 四视角诊断图（接地环/CoM/支撑区/脊柱线）与蒙皮/关节遥测 |

---

## 快速开始

### 环境要求
- **Node.js ≥ 22.18**（支持原生运行 `.ts` 文件，如 Node 22.18 / 24 / 26+）
- 将 `.pmx` 模型放在 `public/models/<modelId>/` 下（第三方 `.pmx` 资源已加入 `.gitignore`），或在 MCP 参数中直接传本地 `pmxPath`
- *(可选)* **Blender 4.2+** + **`mmd_tools`** + **`blender_mcp.py`** 插件（默认 `127.0.0.1:9876`，可通过 `BLENDER_HOST` / `BLENDER_PORT` 调整）

### 1. 安装依赖与启动 MCP Server

```bash
npm install
npm run mcp
# 等价于: node src/mcp/mmd-mcp-server.ts
```

可在支持 MCP 的编辑器或 Agent 中接入（配置模板见 [antigravity-plugin/kinemammd/mcp_config.example.json](antigravity-plugin/kinemammd/mcp_config.example.json)）。

### 2. 初始化并适配你自己的 `.pmx` 模型（私有资产不入库）

本仓库**不包含任何第三方 `.pmx` 角色模型或贴图资产**（[`.gitignore`](.gitignore) 已忽略 `/public/models/`、`*.pmx`、`*.pmd` 与 `*.rig-profile.json`）。拿到仓库后，只需一行命令即可把任意本地 MMD 模型适配进工作区：

```bash
# 方式 A（推荐）：复制整套模型目录（含贴图）到受 .gitignore 保护的 public/models/<id>/ 并完成体检与建模
npm run init-model -- "D:/Models/MyChar/model.pmx" --import --id mychar

# 方式 B：不复制文件，原地校验骨骼/表情/锚点并生成 <id>.rig-profile.json（随后直接传 pmxPath 调用）
npm run init-model -- "D:/Models/MyChar/model.pmx"
```

`init-model`（[scripts/init-model.ts](scripts/init-model.ts)）会自动完成 4 件事：
1. 检查 15 根核心人形骨骼（`センター`, `上半身`, `頭`, 双臂/腿 IK 链）与 9 根平滑扩展骨（`腰`, `グルーブ`, `腕捩`, `手捩`, `つま先`；缺少扩展骨时求解器会自动走降级兼容路径）。
2. 自动抽取多切片椭圆防撞包络、网格吸附锚点与面部 Morph 映射，生成 `<id>.rig-profile.json` 缓存。
3. 运行一次 37 帧的实时运动学与贴地自检（Smoke Test）确认该模型可直接出片。
4. 完成后即可在 MCP 工具中用 `"modelId": "mychar"`（或省略 `modelId`，自动选用本地第一个模型）直接编排动作。

### 3. `MotionIntent` 多支点编排示例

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
KinemaMMD/
├── src/
│   ├── mcp/mmd-mcp-server.ts         # 14-tool stdio MCP Server 主入口
│   └── lib/
│       ├── rig-profile.ts            # PMX 自动解析：椭圆切片包络、表面锚点、massProxy
│       ├── rig-solver.ts             # 30fps 分层全身求解器（IK + 6-DOF 掌底 + Verlet）
│       ├── motion-contacts.ts        # 6-DOF 骨盆、手脚地面/空中接触、动态质心多边形
│       ├── motion-lma.ts             # 拉班四维力效 (LMA) 与起动波传播
│       ├── motion-timing.ts          # 费茨定律自动定拍与因果时序
│       ├── motion-synergies.ts       # 10 组人体耦合协同肌群 + 质心反补偿
│       ├── motion-locomotion.ts      # 8 相步态、跑动与急停求解器
│       ├── motion-primitives.ts      # 语义坐标系旋转基元（单一真实来源）
│       ├── duo.ts / duo-solver.ts    # 双人世界坐标转换与联合编舞求解
│       ├── blender-bridge.ts         # Blender Socket TCP 客户端
│       ├── blender-diagnostic.ts     # 4 视角 3D 诊断图渲染与遥测提取
│       ├── motion-lexicon.ts         # 24 个参数化 MPL 动作原语
│       ├── pose-critic.ts / pose-audit.ts / ground-bake.ts / pose-renderer.ts
│       └── mpl2.ts / pmx-bones.ts / fk.ts / vmd-enhancer.ts / vmd-morph.ts
├── .agents/skills/kinema-blender-mmd/ # Blender + KinemaMMD 联用工作流 Skill
├── antigravity-plugin/kinemammd/     # Antigravity 插件配置模板
├── docs/                             # 技术方案文档与 Topaz 视觉效果图
└── scripts/                          # 自动化压力测试、MCP 测试与 Blender 联调脚本
```

---

## 验证与测试

```bash
# 1. TypeScript 静态类型检查
npm run typecheck

# 2. 全身求解器压力测试（topaz & caelus，10 项全量 critic 校验）
npm run test:rig

# 3. 多支点复杂动作测试（瑜伽、俯卧撑、高侧踢 + 树式）
npm run test:multi-contact

# 4. 双人联合求解与互防穿模测试（7 项校验）
npm run test:duo

# 5. MCP Server 全工具契约与门禁测试（17 项端到端检查）
npm run test:mcp
```

---

## 开源协议

本项目基于 [GNU General Public License v3.0 (GPL-3.0)](LICENSE) 开源。

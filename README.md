# KinemaMMD

给 MMD 角色（`.pmx`）生成动作（`.vmd`）的工具库 + MCP 服务，重点解决 AI 生成动画时常见的**脚底打滑、手脚穿地、关节反折、飘带乱穿模**问题，并支持直接连到本地 Blender 里导入模型、出图检查和微调动作。

不用提前准备动捕文件，也不用自己一帧一帧搓骨骼关键帧——把模型初始化好之后，直接让接了 MCP 的 AI 用自然语言描述想要什么动作（跑步急刹车、俯卧撑、瑜伽、单腿踢、双人互动），就能直接导出标准的 `.vmd` 动作文件。

---

## 实际效果（Topaz 示例）

| 标准俯卧撑（Blender 四视角检查图） | 跑步腾空 | 跑步急停 |
| :---: | :---: | :---: |
| ![Topaz 俯卧撑四视角](docs/images/topaz-pushup-diag.png) | ![Topaz 跑步](docs/images/topaz-run.png) | ![Topaz 急停](docs/images/topaz-brake.png) |

> 上面三张都是把生成好的 `.vmd` 直接导进 Blender 4.3 渲染出来的效果：俯卧撑时手掌贴地、衣摆飘带不会扎进地板里；跑步抬后脚时会自然顺着小腿垂下，急停时重心后压制动、前脚踩稳不打滑。

---

## 能用来做什么

- **常见日常动作**：用几句话直接出打招呼、鞠躬、深蹲、坐下站起、挥手、歪头等动作，自动对齐地面，不会脚悬空或沉到地底。
- **高难度全身动作**：俯卧撑、瑜伽下犬式 / 眼镜蛇式 / 树式、高侧踢等——能分别管住双手、双脚或膝盖在地面/空中的落点，自动算重心平衡。
- **跑动与急停**：指定起点、终点和朝向就能自动生成跑动步态和刹车动作，支撑脚会踩住地面不滑步。
- **双人互动动作**：让两个角色在同一场地里完成握手、击掌、搭肩、扶腰等接触动作，互相避让不穿模。
- **直接联动 Blender**：如果你本地装了 Blender，AI 可以帮你把模型和动作直接导进去，自动调好 IK、曲线和修型平滑，还能一键拍正面/侧面/3/4/顶视四张图检查有没有穿模。

---

## 怎么用

### 1. 准备环境

- **Node.js >= 22.18**（直接用来运行 `.ts` 脚本和 MCP 服务）
- **你自己的 `.pmx` 模型文件**（仓库里**不带**任何角色模型）
- **（可选）Blender 4.2+** + **`mmd_tools`** + **`blender_mcp` 插件**：只有你想让 AI 直接操控本地 Blender 预览、拍检查图时才需要；纯导出 `.vmd` 文件不需要 Blender。

### 2. 下载项目并安装依赖

```bash
git clone https://github.com/Brambledd/KinemaMMD.git
cd KinemaMMD
npm install
```

### 3. 导入你自己的 MMD 模型

仓库已经把 `public/models/`、`*.pmx`、`*.pmd` 和生成的模型配置文件加进了 `.gitignore`，你的模型只会留在自己电脑上，不会随代码传到 Git 上。

用下面这行命令把你自己的模型导进来并做一次体检（把路径换成你本地的 `.pmx` 文件路径）：

```bash
# 推荐：把整个模型文件夹（连同贴图）复制到本地 public/models/<id>/ 里并自动建档、跑一遍动作测试
npm run init-model -- "D:/Models/MyChar/model.pmx" --import --id mychar
```

> 不想复制文件夹的话，也可以不加 `--import`，只跑 `npm run init-model -- "D:/Models/MyChar/model.pmx"`，程序会在模型同级目录生成一份适配缓存，之后在工具参数里传 `pmxPath` 一样能用。

命令跑完后，终端会直接告诉你：
- 模型一共有多少骨骼和表情，核心人体骨骼齐不齐（缺 `腰`、`腕捩`、`つま先` 这类辅助骨也能用，程序会自动兼容）；
- 自动生成好的 `.rig-profile.json` 保存在哪里；
- 一段 37 帧的测试动作是否顺利通过检查。

### 4. 把 MCP 接入你的 AI 客户端

把下面的配置加到你使用的 AI 工具（Antigravity、Claude Code、Cursor 等）的 MCP 配置文件里，把 `<你的仓库目录>` 替换成你实际的本地绝对路径：

```json
{
  "mcpServers": {
    "kinemammd": {
      "command": "node",
      "args": ["<你的仓库目录>/src/mcp/mmd-mcp-server.ts"],
      "env": {
        "KINEMA_ROOT": "<你的仓库目录>"
      }
    }
  }
}
```

也可以直接参考仓库里的模板：[mcp_config.example.json](antigravity-plugin/kinemammd/mcp_config.example.json)。如果你想把 Skill 一起同步到 Antigravity 插件目录，执行 `npm run sync:plugin` 即可。

接好之后，直接对 AI 用大白话提需求就行了，比如：
- “用 `mychar` 生成一段开心招手再鞠躬的 4 秒动作，导出到 `.tmp/greet.vmd`”
- “让 `mychar` 从左往右跑，然后做一个有张力的急刹车”
- “让 `mychar` 做两个标准俯卧撑，导进 Blender 里拍四视图看看手脚有没有穿地”

### 5. （可选）联动本地 Blender 看效果

1. 在 Blender 里装好 `mmd_tools` 和 `blender_mcp` 插件，按 `N` 打开右侧栏的 MCP 面板并点 Connect（默认监听 `127.0.0.1:9876`，可用环境变量 `BLENDER_HOST` / `BLENDER_PORT` 修改）。
2. 在跟 AI 对话时让它把生成的 `.vmd` 导进 Blender 即可。需要 AI 帮你抓 Bug 的话，它可以调用内置的四视角检查工具，自动框住角色并渲染正视/侧视/俯视/顶视拼接图来对照修改。

---

## 里面有什么常用工具和脚本

### MCP 工具（AI 会自动按需调用）

| 你想让 AI 干嘛 | 对应的工具 | 说明 |
| :--- | :--- | :--- |
| 生成复杂全身动作 | `compile_motion_intent` | 最核心的动作生成工具（支持瑜伽、俯卧撑、踢腿、跑停等） |
| 生成日常模板/MPL 动作 | `make_motion` | 内置 24 种常用动作（招手、鞠躬、深蹲、坐下等），带分镜图输出 |
| 生成双人互动动作 | `compile_duo_motion_intent` | 同时算两个角色的动作，自动处理牵手/击掌距离和防穿模 |
| 查看有哪些模型/骨骼表情 | `list_models` / `inspect_pmx` | 看看本地导了哪些模型，查骨骼名、表情名和可抓取部位 |
| 检查已有 `.vmd` 文件 | `inspect_vmd_file` / `inspect_duo` | 对外部导入或 Blender 导出的动作做穿地/穿模检查 |
| 操作本地 Blender | `get_blender_scene_info` / `execute_blender_code` / `get_blender_viewport` | 读场景、执行 Blender Python 脚本、直接截图 |
| 在 Blender 里拍四视角检查图 | `render_blender_diagnostic_sheet` | 自动生成正/侧/3/4/顶四宫格检查图，标出脚底接地和重心位置 |

其他分步工具（`compile_and_inspect_mpl2`、`render_pose_views`、`export_motion`）也都在同一个 MCP 服务里。

### 常用 npm 命令

```bash
npm run mcp                 # 手动启动 MCP Server（正常情况下由 AI 客户端自动拉起）
npm run init-model -- ...   # 检查并初始化自己的 .pmx 模型
npm run typecheck           # TypeScript 类型检查
npm run test:rig            # 测试常规单人动作
npm run test:multi-contact  # 测试瑜伽、俯卧撑、高侧踢等复杂动作
npm run test:duo            # 测试双人动作
npm run test:mcp            # 端到端测试 MCP 全部接口
```

---

## 目录一览

- [src/mcp/mmd-mcp-server.ts](src/mcp/mmd-mcp-server.ts)：MCP 服务主入口
- [src/lib/](src/lib/)：模型解析、全身动力学求解、多支点平衡、双人求解、贴地修复、质量检查与 Blender 通信模块
- [scripts/init-model.ts](scripts/init-model.ts)：用户自定义模型导入与体检脚本
- [.agents/skills/kinema-blender-mmd/SKILL.md](.agents/skills/kinema-blender-mmd/SKILL.md)：给 Agent 看的 Blender 联调操作指南
- [antigravity-plugin/kinemammd/](antigravity-plugin/kinemammd/)：插件配置示例
- [docs/images/](docs/images/)：README 配图

---

## 开源协议

[GPL-3.0](LICENSE)

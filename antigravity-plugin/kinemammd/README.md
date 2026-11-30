# KinemaMMD Antigravity Plugin

This directory contains the Antigravity plugin definition for **KinemaMMD Workbench** (`kinemammd`), exposing all 14 MCP tools (single-actor multi-contact & duo choreography, analytical IK, per-frame ground-contact bake, orthographic PNG storyboards, plus native Blender GUI control & 4-view diagnostic rendering via `get_blender_scene_info`, `execute_blender_code`, `get_blender_viewport`, and `render_blender_diagnostic_sheet`) alongside the `kinema-blender-mmd` workflow skill.

## Prerequisites

- **Node.js ≥ 22.18** (or Node 24/26+, supporting native TypeScript execution for `node src/mcp/mmd-mcp-server.ts`).
- `.pmx` models placed under `<KINEMA_ROOT>/public/models/<modelId>/` (or pass `pmxPath` explicitly to MCP tools).
- *(Optional, for live Blender GUI polish & 4-view diagnostics)* **Blender 4.2+** with **`mmd_tools`** and **`blender_mcp.py`** listening on `127.0.0.1:9876` (configurable via `BLENDER_HOST` / `BLENDER_PORT`).

## Install into Antigravity

Copy this folder to `~/.gemini/config/plugins/kinemammd/`, create `mcp_config.json` from `mcp_config.example.json` replacing `<KINEMA_ROOT>` with your absolute clone path, and copy `<KINEMA_ROOT>/.agents/skills/kinema-blender-mmd/SKILL.md` into `~/.gemini/config/plugins/kinemammd/skills/kinema-blender-mmd/SKILL.md` (or run `npm run sync:plugin`).

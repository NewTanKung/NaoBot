import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { z } from "zod";
import type { Tool } from "./types.js";
import { globalMCPManager } from "../mcp/client-manager.js";

export const PROJECT_ROOT = fileURLToPath(new URL("../../../../", import.meta.url));
const execFileAsync = promisify(execFile);

export interface WorkspaceInfo {
  projectName: string;
  projectRoot: string;
  repositoryRoot: string | null;
  scannedWholeMachine: false;
  mcpServers: Array<{ name: string; status: string }>;
}

export const workspaceInfoTool: Tool<Record<string, never>> = {
  name: "workspace_info",
  description: "ตรวจชื่อและโฟลเดอร์โปรเจกต์จริง พร้อมยืนยัน Git repository ของโปรเจกต์นี้ ไม่สแกนทั้งเครื่อง",
  voiceEnabled: true,
  parameters: z.object({}),
  jsonSchema: { type: "object", properties: {} },
  async execute(_args, ctx) {
    let repositoryRoot: string | null = null;
    try {
      const { stdout } = await execFileAsync("git", ["rev-parse", "--show-toplevel"], {
        cwd: PROJECT_ROOT, signal: ctx.signal, timeout: 5000, windowsHide: true,
      });
      repositoryRoot = stdout.trim() || null;
    } catch {
      ctx.signal?.throwIfAborted();
    }
    const info: WorkspaceInfo = {
      projectName: path.basename(repositoryRoot || PROJECT_ROOT),
      projectRoot: PROJECT_ROOT,
      repositoryRoot,
      scannedWholeMachine: false,
      mcpServers: globalMCPManager.listServers().map(({ name, status }) => ({ name, status })),
    };
    return JSON.stringify(info);
  },
};

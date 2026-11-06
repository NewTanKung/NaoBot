import { z } from "zod";
import { exec } from "node:child_process";
import { promisify } from "node:util";
import type { Tool } from "./types.js";

const execAsync = promisify(exec);

export const gitStatusTool: Tool<Record<string, never>> = {
  name: "git_status",
  description: "ตรวจสอบสถานะ git ปัจจุบันของโปรเจกต์ (branch ปัจจุบัน, ไฟล์ที่ถูกแก้ไข)",
  parameters: z.object({}),
  jsonSchema: {
    type: "object",
    properties: {},
  },
  execute: async () => {
    try {
      const { stdout: branch } = await execAsync("git branch --show-current", { cwd: process.cwd() });
      const { stdout: status } = await execAsync("git status -s", { cwd: process.cwd() });

      const cleanBranch = branch.trim() || "unknown";
      const cleanStatus = status.trim() || "Working tree clean (ไม่มีไฟล์แก้ไข)";

      return `Branch: ${cleanBranch}\n\nChanged files:\n${cleanStatus}`;
    } catch (err: any) {
      return `Error reading git status: ${err.message}`;
    }
  },
};

export const gitLogTool: Tool<{ limit?: number }> = {
  name: "git_log",
  description: "ดูประวัติ commit ล่าสุดของโปรเจกต์",
  parameters: z.object({
    limit: z.number().int().min(1).max(20).optional().default(5).describe("จำนวน commit ล่าสุดที่ต้องการดู"),
  }),
  jsonSchema: {
    type: "object",
    properties: {
      limit: {
        type: "integer",
        description: "จำนวน commit ล่าสุดที่ต้องการดู (1 ถึง 20)",
      },
    },
  },
  execute: async ({ limit = 5 }) => {
    try {
      const { stdout } = await execAsync(`git log -n ${limit} --pretty=format:"%h - %an (%ar): %s"`, {
        cwd: process.cwd(),
      });
      return stdout.trim() || "No commits found.";
    } catch (err: any) {
      return `Error reading git log: ${err.message}`;
    }
  },
};

export const terminalExecuteTool: Tool<{ command: string }> = {
  name: "terminal_execute",
  description: "รันคำสั่ง Shell / PowerShell บนเครื่องเซิร์ฟเวอร์ (เฉพาะผู้ดูแลระบบ Admin เท่านั้น)",
  adminOnly: true,
  parameters: z.object({
    command: z.string().describe("คำสั่ง Terminal ที่ต้องการรัน เช่น dir, git status, npm test"),
  }),
  jsonSchema: {
    type: "object",
    properties: {
      command: {
        type: "string",
        description: "คำสั่ง Terminal ที่ต้องการรัน เช่น dir, git status, npm test",
      },
    },
    required: ["command"],
  },
  execute: async ({ command }, ctx) => {
    try {
      // Execute command with 10-second timeout
      const { stdout, stderr } = await execAsync(command, {
        cwd: process.cwd(),
        timeout: 10_000,
        maxBuffer: 1024 * 50, // 50KB
        windowsHide: true,
      });

      let output = "";
      if (stdout.trim()) output += stdout.trim();
      if (stderr.trim()) output += (output ? "\n[stderr]:\n" : "") + stderr.trim();

      return output.slice(0, 1500) || "[คำสั่งทำงานสำเร็จ แต่ไม่มีข้อความส่งกลับ]";
    } catch (err: any) {
      return `[เกิดข้อผิดพลาดในการรันคำสั่ง]: ${err.message}`;
    }
  },
};

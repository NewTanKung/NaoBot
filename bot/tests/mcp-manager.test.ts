import { describe, it, expect } from "vitest";
import { ToolRegistry } from "../src/llm/tools/registry.js";
import { terminalExecuteTool, gitStatusTool } from "../src/llm/tools/developer-tools.js";
import type { ToolContext } from "../src/llm/tools/types.js";

describe("Tool Registry Security & Admin Checks", () => {
  const adminCtx: ToolContext = {
    channelId: "c1",
    userId: "admin_user",
    userName: "ServerOwner",
    isAdmin: true,
    mode: "text",
  };

  const normalUserCtx: ToolContext = {
    channelId: "c1",
    userId: "normal_user",
    userName: "Member",
    isAdmin: false,
    mode: "text",
  };

  it("filters out adminOnly tools when listing tools for non-admin users", () => {
    const registry = new ToolRegistry();
    registry.register(gitStatusTool);
    registry.register(terminalExecuteTool);

    const normalTools = registry.list(normalUserCtx);
    const normalToolNames = normalTools.map((t) => t.function.name);
    expect(normalToolNames).toContain("git_status");
    expect(normalToolNames).not.toContain("terminal_execute");

    const adminTools = registry.list(adminCtx);
    const adminToolNames = adminTools.map((t) => t.function.name);
    expect(adminToolNames).toContain("git_status");
    expect(adminToolNames).toContain("terminal_execute");
  });

  it("rejects execution of adminOnly tools if called by non-admin", async () => {
    const registry = new ToolRegistry();
    registry.register(terminalExecuteTool);

    const result = await registry.call("terminal_execute", { command: "node -v" }, normalUserCtx);
    expect(result).toContain("ขออภัยค่ะ เครื่องมือนี้ถูกจำกัดสิทธิ์ให้ใช้งานได้เฉพาะผู้ดูแลระบบ");
  });

  it("allows execution of adminOnly tools if called by admin", async () => {
    const registry = new ToolRegistry();
    registry.register(terminalExecuteTool);

    const result = await registry.call("terminal_execute", { command: "node -v" }, adminCtx);
    expect(result).toMatch(/^v\d+/);
  });
});

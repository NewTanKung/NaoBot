import { describe, it, expect } from "vitest";
import { ToolRegistry } from "../src/llm/tools/registry.js";
import { terminalExecuteTool, gitStatusTool } from "../src/llm/tools/developer-tools.js";
import { webFetchTool, webSearchTool } from "../src/llm/tools/web-search.js";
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

    await expect(registry.call("terminal_execute", { command: "node -v" }, normalUserCtx))
      .rejects.toThrow("ขออภัยค่ะ เครื่องมือนี้ถูกจำกัดสิทธิ์ให้ใช้งานได้เฉพาะผู้ดูแลระบบ");
  });

  it("allows execution of adminOnly tools if called by admin", async () => {
    const registry = new ToolRegistry();
    registry.register(terminalExecuteTool);

    const result = await registry.call("terminal_execute", { command: "node -v" }, adminCtx);
    expect(result).toMatch(/^v\d+/);
  });

  it("blocks shell execution after external content, even for an admin", async () => {
    const registry = new ToolRegistry();
    registry.register(terminalExecuteTool);
    const ctx = { ...adminCtx, externalContentUsed: true };
    expect(registry.list(ctx).map((t) => t.function.name)).not.toContain("terminal_execute");
    await expect(registry.call("terminal_execute", { command: "node -v" }, ctx)).rejects.toThrow("external content");
  });

  it("only exposes opted-in web tools in voice mode and rejects direct shell calls", async () => {
    const registry = new ToolRegistry();
    for (const tool of [terminalExecuteTool, gitStatusTool, webSearchTool, webFetchTool]) registry.register(tool);
    const ctx = { ...adminCtx, mode: "voice" as const };
    expect(registry.list(ctx).map((t) => t.function.name)).toEqual(["web_search", "web_fetch"]);
    await expect(registry.call("terminal_execute", { command: "node -v" }, ctx)).rejects.toThrow("voice mode");
  });
});

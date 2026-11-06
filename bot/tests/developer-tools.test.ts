import { describe, it, expect } from "vitest";
import { gitStatusTool, gitLogTool, terminalExecuteTool } from "../src/llm/tools/developer-tools.js";
import type { ToolContext } from "../src/llm/tools/types.js";

describe("Developer Tools", () => {
  const dummyCtx: ToolContext = {
    channelId: "c123",
    userId: "u123",
    userName: "AdminBoss",
    isAdmin: true,
    mode: "text",
  };

  it("gitStatusTool returns git status info", async () => {
    expect(gitStatusTool.name).toBe("git_status");
    expect(gitStatusTool.parameters).toBeDefined();

    const result = await gitStatusTool.execute({}, dummyCtx);
    expect(typeof result).toBe("string");
    expect(result).toMatch(/Branch:/i);
  });

  it("gitLogTool returns recent commit entries", async () => {
    expect(gitLogTool.name).toBe("git_log");

    const result = await gitLogTool.execute({ limit: 2 }, dummyCtx);
    expect(typeof result).toBe("string");
    expect(result.length).toBeGreaterThan(0);
  });

  it("terminalExecuteTool has adminOnly flag set and executes safe commands", async () => {
    expect(terminalExecuteTool.name).toBe("terminal_execute");
    expect(terminalExecuteTool.adminOnly).toBe(true);

    const result = await terminalExecuteTool.execute({ command: "node -v" }, dummyCtx);
    expect(typeof result).toBe("string");
    expect(result).toMatch(/^v\d+/);
  });

  it("terminalExecuteTool catches execution errors gracefully", async () => {
    const result = await terminalExecuteTool.execute({ command: "command_that_definitely_does_not_exist_xyz123" }, dummyCtx);
    expect(typeof result).toBe("string");
    expect(result).toContain("เกิดข้อผิดพลาดในการรันคำสั่ง");
  });
});

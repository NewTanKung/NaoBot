import { describe, expect, it, vi } from "vitest";
import { mcpCommand } from "../src/discord/commands/mcp.js";

const mocks = vi.hoisted(() => ({ reload: vi.fn() }));
vi.mock("../src/llm/mcp/client-manager.js", () => ({ globalMCPManager: { reload: mocks.reload } }));
vi.mock("../src/llm/tools/registry.js", () => ({ globalToolRegistry: { list: () => [] } }));

describe("MCP management command", () => {
  it("rejects direct messages before reloading server processes", async () => {
    const interaction = {
      guild: null,
      member: null,
      options: { getSubcommand: () => "reload" },
      reply: vi.fn(),
    };
    await mcpCommand.execute(interaction as any);
    expect(interaction.reply).toHaveBeenCalledWith(expect.objectContaining({ ephemeral: true }));
    expect(mocks.reload).not.toHaveBeenCalled();
  });
});

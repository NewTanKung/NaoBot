import { beforeEach, describe, expect, it, vi } from "vitest";
import { modelCommand } from "../src/discord/commands/model.js";

const mocks = vi.hoisted(() => ({ settings: vi.fn(), save: vi.fn(), capabilities: vi.fn() }));
vi.mock("../src/memory/history.js", () => ({ getGuildSettings: mocks.settings, setGuildSettings: mocks.save }));
vi.mock("../src/llm/ollama.js", () => ({ getModelCapabilities: mocks.capabilities, listInstalledModels: vi.fn() }));
vi.mock("../src/discord/guards.js", () => ({ isAdmin: () => true }));
beforeEach(() => vi.resetAllMocks());
function interaction(model: string | null) {
  return {
    member: {}, guildId: "guild",
    options: { getString: () => model },
    deferReply: vi.fn(), editReply: vi.fn(),
  };
}

describe("Effective guild model reporting", () => {
  it("shows the saved guild model and its lack of tools instead of implying the .env model is active", async () => {
    mocks.settings.mockReturnValue({ model: "dolphin-llama3:latest" });
    mocks.capabilities.mockResolvedValue(["completion"]);
    const request = interaction(null);
    await modelCommand.execute(request as any);
    expect(mocks.capabilities).toHaveBeenCalledWith("dolphin-llama3:latest");
    expect(mocks.save).not.toHaveBeenCalled();
    expect(request.editReply).toHaveBeenCalledWith({ content: expect.stringMatching(/dolphin-llama3:latest.*ค่าของเซิร์ฟเวอร์[\s\S]*ไม่รองรับ/) });
  });

  it("does not save a model whose metadata cannot be checked", async () => {
    mocks.capabilities.mockRejectedValue(new Error("model not found"));
    const request = interaction("missing-model");
    await modelCommand.execute(request as any);
    expect(mocks.save).not.toHaveBeenCalled();
    expect(request.editReply).toHaveBeenCalledWith({ content: expect.stringContaining("model not found") });
  });
});

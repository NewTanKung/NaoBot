import { beforeEach, describe, expect, it, vi } from "vitest";
import { thinkCommand } from "../src/discord/commands/think.js";
import { memoryContext } from "../src/memory/context.js";
import { getThinkPreference } from "../src/memory/turn-preferences.js";
import { setGuildSettings } from "../src/memory/history.js";

const mocks = vi.hoisted(() => ({ resolve: vi.fn() }));
vi.mock("../src/llm/ollama.js", () => ({ resolveThinkingMode: mocks.resolve }));
function request(mode?: string, guildId: string | null = "think-test-guild", userId = "think-owner") {
  return { id: "think-interaction", guildId, channelId: "think-channel", user: { id: userId, username: "SameName" }, member: null,
    options: { getString: () => mode ?? null }, deferReply: vi.fn(), editReply: vi.fn(),
  };
}
function preference(guildId: string | null, userId: string) {
  return getThinkPreference(memoryContext({ guildId, channelId: "c", userId, userName: "SameName", text: "" }, "model", "source"));
}
beforeEach(() => {
  vi.clearAllMocks();
  mocks.resolve.mockImplementation(async (_model: string, enabled: boolean) => ({ think: enabled, enabled }));
});

describe("Private scoped Think Mode command", () => {
  it("changes only the caller's preference in the current guild or DM", async () => {
    setGuildSettings("think-test-guild", { model: "chosen-model" });
    const first = request("on");
    await thinkCommand.execute(first as any);
    expect(first.deferReply).toHaveBeenCalledWith({ ephemeral: true });
    expect(mocks.resolve).toHaveBeenCalledWith("chosen-model", true);
    expect(preference("think-test-guild", "think-owner")).toBe(true);
    expect(preference("another-guild", "think-owner")).toBe(false);
    expect(preference(null, "think-owner")).toBe(false);
    expect(preference("think-test-guild", "different-owner")).toBe(false);
    const view = request();
    await thinkCommand.execute(view as any);
    expect(view.editReply).toHaveBeenCalledWith(expect.objectContaining({ content: expect.stringContaining("**เปิด**") }));
    await thinkCommand.execute(request("off") as any);
    expect(preference("think-test-guild", "think-owner")).toBe(false);
  });

  it("keeps the requested preference but reports an unsupported model", async () => {
    mocks.resolve.mockResolvedValue({ think: false, enabled: false, note: "ไม่รองรับ Think Mode" });
    const interaction = request("on", null, "think-dm-owner");
    await thinkCommand.execute(interaction as any);
    expect(preference(null, "think-dm-owner")).toBe(true);
    expect(interaction.editReply).toHaveBeenCalledWith(expect.objectContaining({ content: expect.stringContaining("ไม่รองรับ") }));
  });
});

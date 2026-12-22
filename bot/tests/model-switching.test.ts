import { beforeEach, describe, expect, it, vi } from "vitest";
import { modelCommand } from "../src/discord/commands/model.js";
import { runTurn } from "../src/llm/conversation.js";
import { getGuildSettings, setGuildSettings } from "../src/memory/history.js";
import { config } from "../src/config.js";

const mocks = vi.hoisted(() => ({ chat: vi.fn(), capabilities: vi.fn(), extraction: vi.fn(), requests: [] as any[] }));
vi.mock("../src/discord/guards.js", () => ({ isAdmin: () => true }));
vi.mock("../src/memory/extractor.js", () => ({ queueFactExtraction: mocks.extraction }));
vi.mock("../src/llm/ollama.js", () => ({
  getModelCapabilities: mocks.capabilities,
  resolveThinkingMode: async (_model: string, enabled: boolean) => ({ think: enabled, enabled }),
  listInstalledModels: vi.fn(),
  chatWithTools: mocks.chat,
  chatStream: async function* (_messages: unknown, options: any) {
    mocks.requests.push({ ...options, path: "plain" });
    yield `answer from ${options.model}`;
  },
}));

async function select(guildId: string, name: string) {
  const request = { guildId, member: {}, options: { getString: () => name }, deferReply: vi.fn(), editReply: vi.fn() };
  await modelCommand.execute(request as any);
  expect(request.editReply).toHaveBeenCalledWith({ content: expect.stringContaining(name) });
}
async function ask(guildId: string, mode: "text" | "voice" = "text", images?: string[]) {
  let answer = "";
  for await (const chunk of runTurn({
    guildId, channelKey: `${guildId}:chat`, channelId: "chat", userId: "u", userName: "User", text: "hello", mode, images,
  })) answer += chunk;
  return answer;
}
beforeEach(() => {
  vi.clearAllMocks();
  mocks.requests.length = 0;
  mocks.capabilities.mockImplementation(async (model: string) => model === "text-model"
    ? ["completion"] : ["completion", "tools", "vision"]);
  mocks.chat.mockImplementation(async (_messages: unknown, _tools: unknown, options: any) => {
    mocks.requests.push({ ...options, path: "tools" });
    return { content: `answer from ${options.model}` };
  });
});

describe("Discord model changes through the real settings and conversation layers", () => {
  it("switches text and voice on the next turn while keeping guilds and other settings separate", async () => {
    setGuildSettings("guild-a", { ttsVoice: "custom-voice", chatChannelId: "custom-chat" });
    await select("guild-a", "tool-model");
    await select("guild-b", "text-model");
    await ask("guild-a");
    await ask("guild-b", "voice");
    expect(mocks.requests).toEqual([
      expect.objectContaining({ model: "tool-model", path: "tools" }),
      expect.objectContaining({ model: "text-model", path: "plain" }),
    ]);
    await select("guild-a", "text-model");
    await ask("guild-a");
    await ask("guild-a", "voice");
    expect(mocks.requests.slice(-2)).toEqual([
      expect.objectContaining({ model: "text-model", path: "plain" }),
      expect.objectContaining({ model: "text-model", path: "plain" }),
    ]);
    expect(getGuildSettings("guild-a")).toMatchObject({ model: "text-model", ttsVoice: "custom-voice", chatChannelId: "custom-chat" });
    expect(getGuildSettings("guild-b")!.model).toBe("text-model");
    await select("guild-a", "tool-model");
    await ask("guild-a");
    expect(mocks.requests.at(-1)).toMatchObject({ model: "tool-model", path: "tools" });
    expect(getGuildSettings("guild-b")!.model).toBe("text-model");
  });

  it("uses a selected multimodal model for images and falls back only for text-only models", async () => {
    await select("image-guild", "tool-model");
    await ask("image-guild", "text", ["image"]);
    expect(mocks.requests.at(-1).model).toBe("tool-model");
    expect(mocks.extraction).toHaveBeenLastCalledWith(expect.objectContaining({ userId: "u", displayName: "User", sourceText: "hello", model: "tool-model", scope: "guild:image-guild" }));
    await select("image-guild", "text-model");
    await ask("image-guild", "text", ["image"]);
    expect(mocks.requests.at(-1).model).toBe(config.VISION_MODEL);
    expect(getGuildSettings("image-guild")!.model).toBe("text-model");
  });

  it("keeps an in-flight answer on its original model and applies a change to the next turn", async () => {
    await select("active-guild", "tool-model");
    let release!: (value: { content: string }) => void;
    let started!: () => void;
    const ready = new Promise<void>((resolve) => { started = resolve; });
    mocks.chat.mockImplementationOnce(async (_messages: unknown, _tools: unknown, options: any) => {
      expect(options.model).toBe("tool-model");
      started();
      return new Promise((resolve) => { release = resolve; });
    });
    const inFlight = ask("active-guild");
    await ready;
    await select("active-guild", "text-model");
    release({ content: "old model answer" });
    await expect(inFlight).resolves.toBe("old model answer");
    expect(mocks.extraction).toHaveBeenLastCalledWith(expect.objectContaining({ userId: "u", sourceText: "hello", model: "tool-model", scope: "guild:active-guild" }));
    await expect(ask("active-guild")).resolves.toBe("answer from text-model");
  });
});

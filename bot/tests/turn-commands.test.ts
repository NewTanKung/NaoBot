import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { askCommand } from "../src/discord/commands/ask.js";
import { searchCommand } from "../src/discord/commands/search.js";

const mocks = vi.hoisted(() => ({ turn: vi.fn() }));
vi.mock("../src/llm/conversation.js", () => ({ runTurn: mocks.turn }));
vi.mock("../src/discord/guards.js", () => ({ isAdmin: () => false }));
beforeEach(() => { vi.useFakeTimers(); vi.clearAllMocks(); });
afterEach(() => vi.useRealTimers());
function interaction(think: boolean | null) {
  return { guildId: "g", channelId: "c", user: { id: "u", username: "Name" }, member: { nick: "Nick" },
    options: { getString: () => "question", getAttachment: () => null, getBoolean: () => think },
    deferReply: vi.fn(), editReply: vi.fn().mockResolvedValue({}), channel: { send: vi.fn() },
  };
}

describe("Slash turn status integration", () => {
  it.each([askCommand, searchCommand])("edits the deferred reply through thinking and completion", async command => {
    const request = interaction(true);
    mocks.turn.mockImplementation(async function* (input) {
      expect(input.think).toBe(true);
      expect(input.userName).toBe("Nick");
      await input.onState({ phase: "thinking" });
      await vi.advanceTimersByTimeAsync(1500);
      yield "answer";
    });
    await command.execute(request as any);
    expect(request.deferReply).toHaveBeenCalledOnce();
    expect(request.editReply.mock.calls.some(call => call[0].content.includes("กำลังคิด"))).toBe(true);
    expect(request.editReply.mock.calls.at(-1)![0].content).toContain("answer");
    expect(request.editReply.mock.calls.at(-1)![0].content).toContain("เสร็จแล้ว");
    expect(request.channel.send).not.toHaveBeenCalled();
  });

  it("does not replace an explicit false override with the saved preference", async () => {
    mocks.turn.mockImplementation(async function* (input) { expect(input.think).toBe(false); yield "answer"; });
    await askCommand.execute(interaction(false) as any);
  });

  it("shows generation errors in the original response and stops updating", async () => {
    const request = interaction(null);
    mocks.turn.mockImplementation(async function* () { throw new Error("model offline"); });
    await searchCommand.execute(request as any);
    expect(request.editReply.mock.calls.at(-1)![0].content).toContain("model offline");
    expect(request.editReply.mock.calls.at(-1)![0].content).toContain("เกิดข้อผิดพลาด");
    const count = request.editReply.mock.calls.length;
    await vi.advanceTimersByTimeAsync(5000);
    expect(request.editReply).toHaveBeenCalledTimes(count);
    expect(request.channel.send).not.toHaveBeenCalled();
  });
});

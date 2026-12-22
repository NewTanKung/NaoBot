import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StreamingMessageUpdater } from "../src/discord/discord-text.js";

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(10_000); });
afterEach(() => vi.useRealTimers());
function fixture() {
  const messages: Array<{ content: string; edit: ReturnType<typeof vi.fn> }> = [];
  const create = vi.fn(async ({ content }: any) => {
    const message = { content, edit: vi.fn(async ({ content }: any) => { message.content = content; }) };
    messages.push(message);
    return message;
  });
  const channel = { send: create } as any;
  const reply = { reply: create } as any;
  return { updater: new StreamingMessageUpdater(channel, reply), create, messages, channel, reply };
}

describe("Editable turn status and streaming replies", () => {
  it("edits the original reply throughout thinking, tools, answering, and completion", async () => {
    const { updater, messages, create } = fixture();
    await updater.start();
    expect(messages[0].content).toContain("กำลังเตรียม");
    await updater.setState({ phase: "thinking" });
    await vi.advanceTimersByTimeAsync(1500);
    expect(messages[0].content).toContain("กำลังคิด");
    expect(messages[0].content).toContain("1 วินาที");
    await updater.setState({ phase: "tool", detail: "web_search" });
    await vi.advanceTimersByTimeAsync(1500);
    expect(messages[0].content).toContain("web_search");
    await updater.append("คำตอบ @everyone");
    await vi.advanceTimersByTimeAsync(1500);
    expect(messages[0].content).toContain("กำลังตอบ");
    await updater.finish();
    expect(messages[0].content).toContain("เสร็จแล้ว");
    expect(create).toHaveBeenCalledOnce();
    const edits = messages[0].edit.mock.calls.length;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(messages[0].edit).toHaveBeenCalledTimes(edits);
    expect(create.mock.calls[0][0].allowedMentions).toMatchObject({ parse: [], repliedUser: false });
  });

  it("keeps every character of a large answer and respects the Discord limit", async () => {
    const { updater, messages } = fixture();
    const answer = "ก".repeat(1799) + "😏" + "ข".repeat(6000);
    await updater.start();
    await updater.append(answer);
    await updater.finish();
    expect(messages.every(message => message.content.length <= 2000)).toBe(true);
    expect(messages.map(message => message.content.split("\n\n-#")[0]).join("")).toBe(answer);
    expect(messages.slice(0, -1).every(message => !message.content.includes("กำลัง"))).toBe(true);
  });

  it.each(["error", "cancelled"])("finishes %s in the same message and ignores late tokens", async state => {
    const { updater, messages, create } = fixture();
    await updater.start();
    await updater.append("partial");
    if (state === "error") await updater.fail(new Error("offline"));
    else await updater.cancel();
    await updater.append("stale answer");
    await vi.advanceTimersByTimeAsync(5000);
    expect(create).toHaveBeenCalledOnce();
    expect(messages[0].content).toContain(state === "error" ? "เกิดข้อผิดพลาด" : "หยุดแล้ว");
    expect(messages[0].content).not.toContain("stale answer");
  });

  it("uses editReply for slash status and answer without posting a second response", async () => {
    const interaction = { editReply: vi.fn().mockResolvedValue({}), followUp: vi.fn(), channel: { send: vi.fn() } };
    const updater = StreamingMessageUpdater.forInteraction(interaction as any);
    await updater.start();
    await updater.append("answer");
    await updater.finish();
    expect(interaction.editReply.mock.calls[0][0].content).toContain("กำลังเตรียม");
    expect(interaction.editReply.mock.calls.at(-1)![0].content).toContain("answer");
    expect(interaction.followUp).not.toHaveBeenCalled();
    expect(interaction.channel.send).not.toHaveBeenCalled();
  });

  it("keeps simultaneous replies bound to their own messages", async () => {
    const a = fixture(), b = fixture();
    await Promise.all([a.updater.start(), b.updater.start()]);
    await Promise.all([a.updater.append("answer-a"), b.updater.append("answer-b")]);
    await Promise.all([a.updater.finish(), b.updater.finish()]);
    expect(a.messages[0].content).toContain("answer-a");
    expect(a.messages[0].content).not.toContain("answer-b");
    expect(b.messages[0].content).toContain("answer-b");
  });
});

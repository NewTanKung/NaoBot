import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isMemoryStatement, queueFactExtraction } from "../src/memory/extractor.js";
import { memoryContext } from "../src/memory/context.js";
import { clearMemories, listMemories, setAutoMemory, touchProfile } from "../src/memory/store.js";
import { handleMemoryRequest } from "../src/memory/requests.js";
const mocks = vi.hoisted(() => ({ chat: vi.fn() }));
vi.mock("../src/llm/ollama.js", () => ({ ollamaClient: { chat: mocks.chat } }));
const ctx = (userId: string, model: string, text = "ผมกำลังทำโปรเจกต์ NaoBot", scope = "g") => memoryContext({ guildId: scope, channelId: "c", userId, userName: "User", text }, model, `source:${text}`);
beforeEach(() => { vi.useFakeTimers(); mocks.chat.mockReset().mockResolvedValue({ message: { content: '{"memories":[]}' } }); });
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); });
describe("Scoped automatic memory", () => {
  it("keeps queues separate by owner, scope and selected model", async () => {
    queueFactExtraction(ctx("queues", "model-one"));
    queueFactExtraction(ctx("queues", "model-two"));
    queueFactExtraction(ctx("queues", "model-one", "ผมกำลังทำโปรเจกต์อื่น", "other"));
    await vi.advanceTimersByTimeAsync(30_000);
    expect(mocks.chat).toHaveBeenCalledTimes(3);
    expect(mocks.chat.mock.calls.map(([request]) => request.model).sort()).toEqual(["model-one", "model-one", "model-two"]);
  });
  it("rejects questions, quotations, hypothetical and sensitive sources", async () => {
    for (const text of ["repo ที่เข้าถึงมีอะไรบ้าง", '"ผมชอบชา"', "สมมติผมชอบชา", "ผมชอบจำรหัสผ่าน password123", "บอสชอบกาแฟ"]) queueFactExtraction(ctx("reject", "m", text));
    await vi.advanceTimersByTimeAsync(30_000);
    expect(mocks.chat).not.toHaveBeenCalled();
    expect(isMemoryStatement("ผมชอบชา")).toBe(true);
  });
  it("does not restore facts when a clear or auto-off happens during an in-flight extraction", async () => {
    for (const action of ["clear", "off"] as const) {
      const context = ctx(`race-${action}`, "m"); touchProfile(context);
      let finish!: (value: unknown) => void;
      mocks.chat.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
      queueFactExtraction(context);
      await vi.advanceTimersByTimeAsync(30_000);
      if (action === "clear") clearMemories(context); else setAutoMemory(context, false);
      finish({ message: { content: JSON.stringify({ memories: [{ category: "preference", key: "drink", value: "กาแฟ", evidence: context.sourceText, sourceId: context.sourceId }] }) } });
      await vi.advanceTimersByTimeAsync(0);
      expect(listMemories(context)).toEqual([]);
    }
  });
  it("cancels a queued fact even when natural-language forget cannot find an existing row yet", async () => {
    const context = ctx("forget-race", "m"); touchProfile(context);
    queueFactExtraction(context);
    handleMemoryRequest({ ...context, sourceText: "ลืมเรื่องกาแฟ" });
    await vi.advanceTimersByTimeAsync(30_000);
    expect(mocks.chat).not.toHaveBeenCalled();
  });
  it("requires a real source and stores source text rather than invented model facts", async () => {
    const context = ctx("proof", "chosen-model"); touchProfile(context);
    mocks.chat.mockResolvedValue({ message: { content: JSON.stringify({ memories: [
      { category: "preference", key: "drink", value: "ผู้ใช้เป็นเจ้าของ web-shop", evidence: context.sourceText, sourceId: context.sourceId },
      { category: "project", key: "fake", value: "web-shop", evidence: "ผมเป็นเจ้าของ web-shop", sourceId: context.sourceId },
    ] }) } });
    queueFactExtraction(context);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(listMemories(context).map((m) => m.value)).toEqual([context.sourceText]);
  });
  it("does not lose unrelated batches when the same user switches models", async () => {
    mocks.chat.mockImplementation(async (request) => {
      const turn = JSON.parse(request.messages[1].content).turns[0];
      return { message: { content: JSON.stringify({ memories: [{ category: "preference", key: request.model, value: turn.text,
        evidence: turn.text.replace(/^ผม/, ""), sourceId: turn.sourceId }] }) } };
    });
    const first = ctx("model-batches", "model-one", "ผมชอบทำสวน");
    const second = ctx("model-batches", "model-two", "ผมชอบชา");
    queueFactExtraction(first); queueFactExtraction(second);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(listMemories(first)).toHaveLength(2);
  });
  it("remembers unambiguous preferences without asking a model to invent or paraphrase them", async () => {
    const context = ctx("simple-hobby", "m", "ผมชอบทำสวนเป็นงานอดิเรก");
    queueFactExtraction(context);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(mocks.chat).not.toHaveBeenCalled();
    expect(listMemories(context)[0].sourceText).toBe(context.sourceText);
  });
});

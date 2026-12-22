import { afterEach, describe, expect, it, vi } from "vitest";
import { chatStream, chatWithTools, resolveThinkingMode } from "../src/llm/ollama.js";

afterEach(() => vi.unstubAllGlobals());
function ndjson(chunks: unknown[]) {
  return new Response(chunks.map(chunk => JSON.stringify(chunk)).join("\n") + "\n", { headers: { "content-type": "application/x-ndjson" } });
}

describe("Thinking transport and model compatibility", () => {
  it("retains the completion reason and token count for a thinking-only tool response", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ndjson([
      { message: { thinking: "private unfinished trace" } },
      { message: { content: "" }, done: true, done_reason: "length", eval_count: 4096 },
    ])));
    await expect(chatWithTools([], [], { think: true, stream: true })).resolves.toMatchObject({
      content: "", doneReason: "length", evalCount: 4096,
    });
  });

  it.each(["length", "stop"])("signals a thinking-only stream ending with %s without exposing its trace", async reason => {
    vi.stubGlobal("fetch", vi.fn(async () => ndjson([
      { message: { thinking: "private unfinished trace" } },
      { message: { content: "" }, done: true, done_reason: reason, eval_count: 4096 },
    ])));
    const stream = chatStream([], { think: true });
    await expect(stream.next()).rejects.toMatchObject({ name: "ThinkingIncompleteError", doneReason: reason, evalCount: 4096 });
  });

  it("does not retry or discard an answer that was already produced", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ndjson([
      { message: { thinking: "private trace" } },
      { message: { content: "visible answer" }, done: true, done_reason: "length" },
    ])));
    let answer = "";
    for await (const chunk of chatStream([], { think: true })) answer += chunk;
    expect(answer).toBe("visible answer");
  });
  it("uses discovered on/off controls and falls back honestly on a non-thinking model", async () => {
    const fetch = vi.fn(async (_url: unknown, init: RequestInit) => {
      const { model } = JSON.parse(init.body as string);
      return new Response(JSON.stringify(model === "thinking-boolean"
        ? { capabilities: ["thinking"], thinking: { values: [false, true], default: true } }
        : { capabilities: ["completion"] }));
    });
    vi.stubGlobal("fetch", fetch);
    await expect(resolveThinkingMode("thinking-boolean", true)).resolves.toEqual({ think: true, enabled: true });
    await expect(resolveThinkingMode("thinking-boolean", false)).resolves.toEqual({ think: false, enabled: false });
    await expect(resolveThinkingMode("thinking-unsupported", true)).resolves.toMatchObject({ think: false, enabled: false, note: expect.stringContaining("ไม่รองรับ") });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("supports named levels and reports when a model cannot disable thinking", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      capabilities: ["thinking"], thinking: { values: ["low", "medium", "high"], default: "medium" },
    }))));
    await expect(resolveThinkingMode("thinking-named", true)).resolves.toMatchObject({ think: "medium", enabled: true });
    await expect(resolveThinkingMode("thinking-named", false)).resolves.toMatchObject({ think: "low", enabled: true, note: expect.stringContaining("ปิดการคิดไม่ได้") });
  });

  it("emits phase callbacks but yields only answer content", async () => {
    const fetch = vi.fn(async (_url: unknown, _init: RequestInit) => ndjson([
      { message: { thinking: "private reasoning" } }, { message: { thinking: " more" } },
      { message: { content: "final " } }, { message: { content: "answer" }, done: true },
    ]));
    vi.stubGlobal("fetch", fetch);
    const states: string[] = [];
    let answer = "";
    for await (const token of chatStream([], { think: true,
      onThinking: async () => { states.push("thinking"); }, onAnswering: async () => { states.push("answering"); },
    })) answer += token;
    expect(answer).toBe("final answer");
    expect(states).toEqual(["thinking", "answering"]);
    expect(JSON.parse(fetch.mock.calls[0][1]?.body as string)).toMatchObject({ think: true, stream: true });
  });

  it("accumulates tool-call thinking for the next model request without sending it to callbacks", async () => {
    const tool = { function: { name: "lookup", arguments: { query: "x" } } };
    vi.stubGlobal("fetch", vi.fn(async () => ndjson([
      { message: { thinking: "hidden " } }, { message: { thinking: "plan", tool_calls: [tool] }, done: true },
    ])));
    const thinking = vi.fn();
    await expect(chatWithTools([], [], { think: true, stream: true, onThinking: thinking })).resolves.toEqual({
      content: "", thinking: "hidden plan", tool_calls: [tool],
    });
    expect(thinking).toHaveBeenCalledOnce();
    expect(thinking).toHaveBeenCalledWith();
  });

  it("cancels while thinking before any answer token exists", async () => {
    let started!: () => void;
    const ready = new Promise<void>(resolve => { started = resolve; });
    vi.stubGlobal("fetch", vi.fn(async (_url: unknown, init: RequestInit) => new Response(new ReadableStream({
      start(stream) {
        stream.enqueue(new TextEncoder().encode(JSON.stringify({ message: { thinking: "private" } }) + "\n"));
        init.signal?.addEventListener("abort", () => stream.error(init.signal!.reason), { once: true });
      },
    }), { headers: { "content-type": "application/x-ndjson" } })));
    const controller = new AbortController();
    const response = chatStream([], { think: true, signal: controller.signal, onThinking: async () => { started(); } }).next();
    const rejected = expect(response).rejects.toMatchObject({ name: "AbortError" });
    await ready;
    controller.abort();
    await rejected;
  });
});

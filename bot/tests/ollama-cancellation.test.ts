import { afterEach, describe, expect, it, vi } from "vitest";
import { chatStream, chatWithTools } from "../src/llm/ollama.js";

afterEach(() => vi.unstubAllGlobals());

describe("Ollama request cancellation", () => {
  it.each([false, true])("serializes tool_name for stream=%s", async (streaming) => {
    const fetch = vi.fn((_url: unknown, _init: RequestInit) => Promise.resolve(new Response(
      streaming
        ? JSON.stringify({ message: { content: "ok" }, done: true }) + "\n"
        : JSON.stringify({ message: { content: "ok" } }),
      { headers: { "content-type": streaming ? "application/x-ndjson" : "application/json" } },
    )));
    vi.stubGlobal("fetch", fetch);
    const messages = [{ role: "tool" as const, tool_name: "server__lookup", content: "result" }];
    if (streaming) { for await (const _ of chatStream(messages)) { /* drain */ } }
    else await chatWithTools(messages, []);
    const body = JSON.parse(fetch.mock.calls[0][1].body as string);
    expect(body.messages[0]).toEqual(messages[0]);
    expect(body.messages[0]).not.toHaveProperty("name");
  });

  it("aborts a non-streaming request without cancelling another user's request", async () => {
    const pending: Array<(response: Response) => void> = [];
    vi.stubGlobal("fetch", vi.fn((_url: unknown, init: RequestInit) => new Promise<Response>((resolve, reject) => {
      pending.push(resolve);
      init.signal?.addEventListener("abort", () => reject(init.signal!.reason), { once: true });
    })));
    const controller = new AbortController();
    const cancelled = chatWithTools([], [], { signal: controller.signal });
    const other = chatWithTools([], []);
    const rejected = expect(cancelled).rejects.toMatchObject({ name: "AbortError" });
    controller.abort();
    pending[1](new Response(JSON.stringify({ message: { content: "ok" } }), { headers: { "content-type": "application/json" } }));
    await rejected;
    await expect(other).resolves.toMatchObject({ content: "ok" });
  });

  it("aborts while waiting for the next streamed token", async () => {
    vi.stubGlobal("fetch", vi.fn((_url: unknown, init: RequestInit) => {
      const body = new ReadableStream({
        start(stream) {
          stream.enqueue(new TextEncoder().encode(JSON.stringify({ message: { content: "first" } }) + "\n"));
          init.signal?.addEventListener("abort", () => stream.error(init.signal!.reason), { once: true });
        },
      });
      return Promise.resolve(new Response(body, { headers: { "content-type": "application/x-ndjson" } }));
    }));
    const controller = new AbortController();
    const stream = chatStream([], { signal: controller.signal });
    await expect(stream.next()).resolves.toMatchObject({ value: "first" });
    const next = stream.next();
    const rejected = expect(next).rejects.toMatchObject({ name: "AbortError" });
    controller.abort();
    await rejected;
  });
});

import { afterEach, describe, expect, it, vi } from "vitest";
import { getModelCapabilities } from "../src/llm/ollama.js";

afterEach(() => vi.unstubAllGlobals());

describe("Ollama capability discovery", () => {
  it("uses per-model metadata and caches successful lookups", async () => {
    const fetch = vi.fn().mockImplementation(async (_url: string, init: RequestInit) => {
      const { model } = JSON.parse(init.body as string);
      return new Response(JSON.stringify({ capabilities: model === "completion-test" ? ["completion"] : ["completion", "tools"] }));
    });
    vi.stubGlobal("fetch", fetch);
    await expect(getModelCapabilities("completion-test")).resolves.toEqual(["completion"]);
    await expect(getModelCapabilities("completion-test")).resolves.toEqual(["completion"]);
    await expect(getModelCapabilities("tool-test")).resolves.toContain("tools");
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("does not cache transport errors as a lack of tool support", async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: "temporarily unavailable" }), { status: 503 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ capabilities: ["completion", "tools"] })));
    vi.stubGlobal("fetch", fetch);
    await expect(getModelCapabilities("retry-test")).rejects.toThrow("temporarily unavailable");
    await expect(getModelCapabilities("retry-test")).resolves.toContain("tools");
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("forwards cancellation while waiting for metadata", async () => {
    vi.stubGlobal("fetch", vi.fn((_url: string, init: RequestInit) => new Promise((_resolve, reject) => {
      init.signal!.addEventListener("abort", () => reject(init.signal!.reason), { once: true });
    })));
    const controller = new AbortController();
    const result = getModelCapabilities("cancel-test", controller.signal);
    const rejected = expect(result).rejects.toMatchObject({ name: "AbortError" });
    controller.abort();
    await rejected;
  });
});

import { afterEach, describe, expect, it, vi } from "vitest";
import { searchWeb, webFetchTool } from "../src/llm/tools/web-search.js";
import { readPublicWebpage } from "../src/llm/tools/public-web.js";

vi.mock("../src/llm/tools/public-web.js", () => ({ readPublicWebpage: vi.fn() }));
afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); });

describe("Web tool failure reporting", () => {
  it("reports an outage when all search providers fail", async () => {
    vi.stubGlobal("fetch", vi.fn().mockImplementation(async () => new Response("unavailable", { status: 503 })));
    await expect(searchWeb("topic")).rejects.toThrow("ไม่สามารถเชื่อมต่อ");
  });

  it("retains results from working providers", async () => {
    vi.stubGlobal("fetch", vi.fn().mockImplementation(async (url: string) => url.includes("wikipedia.org")
      ? new Response(JSON.stringify({ query: { search: [{ title: "Topic", snippet: "a result" }] } }))
      : new Response("unavailable", { status: 503 })));
    await expect(searchWeb("topic")).resolves.toEqual([expect.objectContaining({ title: "Topic", source: "Wikipedia" })]);
  });

  it("distinguishes a successful search with no matches from an outage", async () => {
    vi.stubGlobal("fetch", vi.fn().mockImplementation(async () => new Response("{}")));
    await expect(searchWeb("topic")).resolves.toEqual([]);
  });

  it("cancels in-flight searches", async () => {
    vi.stubGlobal("fetch", vi.fn((_url: string, init: RequestInit) => new Promise((_resolve, reject) => {
      init.signal!.addEventListener("abort", () => reject(init.signal!.reason), { once: true });
    })));
    const controller = new AbortController();
    const promise = searchWeb("topic", 4, controller.signal);
    const rejected = expect(promise).rejects.toMatchObject({ name: "AbortError" });
    controller.abort();
    await rejected;
  });

  it("does not turn a failed page fetch into a successful tool output", async () => {
    vi.mocked(readPublicWebpage).mockRejectedValue(new Error("blocked destination"));
    await expect(webFetchTool.execute({ url: "http://127.0.0.1" }, {
      userId: "u", userName: "User", channelId: "c", mode: "text",
    })).rejects.toThrow("blocked destination");
  });
});

import { beforeEach, describe, expect, it, vi } from "vitest";
import { runToolLoop } from "../src/llm/tool-loop.js";
import type { ChatMessage } from "../src/llm/ollama.js";
import type { ToolContext } from "../src/llm/tools/types.js";

const mocks = vi.hoisted(() => ({ chat: vi.fn(), list: vi.fn(), call: vi.fn(), capabilities: vi.fn() }));
vi.mock("../src/llm/ollama.js", () => ({ chatWithTools: mocks.chat, getModelCapabilities: mocks.capabilities }));
vi.mock("../src/llm/tools/registry.js", () => ({ globalToolRegistry: { list: mocks.list, call: mocks.call } }));
const context = (): ToolContext => ({ channelId: "c", userId: "u", userName: "User", mode: "text" });
const tool = (args: Record<string, unknown> = {}) => ({ function: { name: "test_tool", arguments: args } });
const options = { model: "test-model" };
beforeEach(() => {
  vi.resetAllMocks();
  mocks.capabilities.mockResolvedValue(["completion", "tools"]);
  mocks.list.mockReturnValue([{ type: "function", function: { name: "test_tool", parameters: { type: "object", properties: {} } } }]);
  mocks.call.mockResolvedValue("tool result");
});

describe("Bounded tool calling loop", () => {
  it("preserves thinking only in the transient tool-call history", async () => {
    const messages: ChatMessage[] = [];
    mocks.chat.mockResolvedValueOnce({ content: "", thinking: "private plan", tool_calls: [tool()] }).mockResolvedValueOnce({ content: "final answer" });
    await expect(runToolLoop(messages, context(), { ...options, think: true })).resolves.toBe("final answer");
    expect(mocks.chat.mock.calls.every(call => call[2].think === true)).toBe(true);
    expect(messages.find(message => message.role === "assistant")).toMatchObject({ thinking: "private plan" });
  });

  it("signals incomplete thinking to the conversation without restarting any tool calls", async () => {
    mocks.chat.mockResolvedValue({ content: "", thinking: "unfinished plan", doneReason: "length", evalCount: 4096 });
    await expect(runToolLoop([], context(), { ...options, think: true })).rejects.toMatchObject({
      name: "ThinkingIncompleteError", doneReason: "length", evalCount: 4096,
    });
    expect(mocks.chat).toHaveBeenCalledOnce();
    expect(mocks.call).not.toHaveBeenCalled();
  });
  it("skips native tools on completion-only models without inventing a tool failure", async () => {
    mocks.capabilities.mockResolvedValue(["completion"]);
    const messages: ChatMessage[] = [{ role: "user", content: "question with retrieved references" }];
    await expect(runToolLoop(messages, context(), options)).resolves.toBeUndefined();
    expect(mocks.chat).not.toHaveBeenCalled();
    expect(mocks.call).not.toHaveBeenCalled();
    expect(messages).toHaveLength(1);
  });
  it("returns a completed answer without requesting another generation", async () => {
    mocks.chat.mockResolvedValue({ content: "final answer" });
    await expect(runToolLoop([], context(), options)).resolves.toBe("final answer");
    expect(mocks.chat).toHaveBeenCalledOnce();
    expect(mocks.call).not.toHaveBeenCalled();
  });

  it("feeds tool results back with tool_name and exposes execution failures to the UI", async () => {
    const messages: ChatMessage[] = [];
    mocks.chat.mockResolvedValueOnce({ content: "", tool_calls: [tool()] }).mockResolvedValueOnce({ content: "failed" });
    mocks.call.mockRejectedValue(new Error("permission denied"));
    const finished = vi.fn();
    await expect(runToolLoop(messages, context(), { ...options, onToolFinish: finished })).resolves.toBe("failed");
    expect(messages.at(-1)).toEqual({ role: "tool", tool_name: "test_tool", content: expect.stringContaining("permission denied") });
    expect(finished).toHaveBeenCalledWith("test_tool", {}, expect.stringContaining("permission denied"), true);
  });

  it("blocks repeated side effects even if argument key order changes", async () => {
    mocks.chat
      .mockResolvedValueOnce({ tool_calls: [tool({ a: 1, b: 2 })] })
      .mockResolvedValueOnce({ tool_calls: [tool({ b: 2, a: 1 })] })
      .mockResolvedValueOnce({ content: "done" });
    const messages: ChatMessage[] = [];
    await runToolLoop(messages, context(), options);
    expect(mocks.call).toHaveBeenCalledOnce();
    expect(messages.some((m) => m.content.includes("Duplicate tool call blocked"))).toBe(true);
  });

  it("does not retry a failed tool with the same arguments", async () => {
    mocks.call.mockRejectedValue(new Error("uncertain outcome"));
    mocks.chat.mockResolvedValue({ tool_calls: [tool()] });
    await runToolLoop([], context(), options);
    expect(mocks.call).toHaveBeenCalledOnce();
    expect(mocks.chat).toHaveBeenCalledTimes(4);
  });

  it("caps a single large batch at eight calls and records the limit for the final answer", async () => {
    mocks.chat.mockResolvedValue({ tool_calls: Array.from({ length: 20 }, (_, i) => tool({ i })) });
    const messages: ChatMessage[] = [];
    await expect(runToolLoop(messages, context(), options)).resolves.toBeUndefined();
    expect(mocks.call).toHaveBeenCalledTimes(8);
    expect(messages.find((m) => m.role === "assistant")!.tool_calls).toHaveLength(8);
    expect(messages.at(-1)).toMatchObject({ role: "system", content: expect.stringContaining("ขีดจำกัด") });
  });

  it("rejects tools not offered to the model", async () => {
    mocks.chat.mockResolvedValueOnce({ tool_calls: [{ function: { name: "hidden_tool", arguments: {} } }] }).mockResolvedValueOnce({ content: "done" });
    const finished = vi.fn();
    await runToolLoop([], context(), { ...options, onToolFinish: finished });
    expect(mocks.call).not.toHaveBeenCalled();
    expect(finished).toHaveBeenCalledWith("hidden_tool", {}, expect.stringContaining("not offered"), true);
  });

  it("stops on cancellation without executing the next tool", async () => {
    const controller = new AbortController();
    mocks.chat.mockResolvedValue({ tool_calls: [tool({ n: 1 }), tool({ n: 2 })] });
    mocks.call.mockImplementation(async () => { controller.abort(); return "late result"; });
    await expect(runToolLoop([], { ...context(), signal: controller.signal }, options)).rejects.toMatchObject({ name: "AbortError" });
    expect(mocks.call).toHaveBeenCalledOnce();
  });

  it("does not repeat or skip execution when a status callback fails", async () => {
    mocks.chat.mockResolvedValueOnce({ tool_calls: [tool()] }).mockResolvedValueOnce({ content: "done" });
    await expect(runToolLoop([], context(), {
      ...options,
      onToolStart: vi.fn().mockRejectedValue(new Error("Discord unavailable")),
      onToolFinish: vi.fn().mockRejectedValue(new Error("Discord unavailable")),
    })).resolves.toBe("done");
    expect(mocks.call).toHaveBeenCalledOnce();
  });

  it("runs the same tool-selection flow in voice mode", async () => {
    mocks.chat.mockResolvedValueOnce({ tool_calls: [tool()] }).mockResolvedValueOnce({ content: "voice answer" });
    const ctx = { ...context(), mode: "voice" as const };
    await expect(runToolLoop([], ctx, options)).resolves.toBe("voice answer");
    expect(mocks.call).toHaveBeenCalledWith("test_tool", {}, ctx);
  });
});

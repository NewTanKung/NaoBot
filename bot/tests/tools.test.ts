import { describe, it, expect } from "vitest";
import { z } from "zod";
import { ToolRegistry } from "../src/llm/tools/registry.js";
import type { Tool, ToolContext } from "../src/llm/tools/types.js";

describe("ToolRegistry", () => {
  it("starts empty by default", () => {
    const registry = new ToolRegistry();
    expect(registry.list()).toEqual([]);
  });

  it("registers and calls a tool successfully", async () => {
    const registry = new ToolRegistry();

    const mockTool: Tool<{ query: string }> = {
      name: "search_mock",
      description: "A mock search tool",
      parameters: z.object({ query: z.string() }),
      async execute(args) {
        return `Result for: ${args.query}`;
      },
    };

    registry.register(mockTool);
    expect(registry.has("search_mock")).toBe(true);

    const ctx: ToolContext = {
      channelId: "c1",
      userId: "u1",
      userName: "Boss",
      mode: "text",
    };

    const output = await registry.call("search_mock", { query: "KMITL" }, ctx);
    expect(output).toBe("Result for: KMITL");
  });

  it("rejects invalid arguments via zod schema", async () => {
    const registry = new ToolRegistry();
    const mockTool: Tool<{ count: number }> = {
      name: "counter",
      description: "Counter tool",
      parameters: z.object({ count: z.number() }),
      async execute(args) {
        return `Count is ${args.count}`;
      },
    };

    registry.register(mockTool);
    const ctx: ToolContext = {
      channelId: "c1",
      userId: "u1",
      userName: "Boss",
      mode: "text",
    };

    await expect(registry.call("counter", { count: "not a number" }, ctx)).rejects.toThrow();
  });
});

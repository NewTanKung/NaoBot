import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { MCPClientManager } from "../src/llm/mcp/client-manager.js";
import type { ToolContext } from "../src/llm/tools/types.js";

const mocks = vi.hoisted(() => ({ clients: [] as any[] }));
vi.mock("@modelcontextprotocol/sdk/client/index.js", () => ({
  Client: class {
    connect = vi.fn();
    close = vi.fn();
    listTools = vi.fn().mockResolvedValue({ tools: [{ name: "save_document", inputSchema: { type: "object", properties: {} } }] });
    callTool = vi.fn().mockResolvedValue({ content: [{ type: "text", text: "ok" }] });
    constructor() { mocks.clients.push(this); }
  },
}));
vi.mock("@modelcontextprotocol/sdk/client/stdio.js", () => ({
  StdioClientTransport: class { close = vi.fn(); },
}));

const dirs: string[] = [];
const managers: MCPClientManager[] = [];
afterEach(async () => {
  for (const manager of managers.splice(0)) await manager.shutdown();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  mocks.clients.length = 0;
});
const user: ToolContext = { userId: "u", userName: "User", channelId: "c", mode: "text" };

async function managerFor(servers: Record<string, unknown>) {
  const dir = mkdtempSync(path.join(tmpdir(), "naobot-mcp-"));
  dirs.push(dir);
  const file = path.join(dir, "servers.json");
  writeFileSync(file, JSON.stringify({ mcpServers: servers }));
  const manager = new MCPClientManager(file);
  managers.push(manager);
  await manager.initialize();
  return manager;
}

describe("MCP policy and routing", () => {
  it("requires admin by default even for names outside the old keyword filter", async () => {
    const manager = await managerFor({ docs: { command: "mock" } });
    expect(manager.listOllamaTools(user)).toEqual([]);
    await expect(manager.callTool("docs__save_document", {}, user)).rejects.toThrow("administrator");
    await expect(manager.callTool("docs__save_document", {})).rejects.toThrow("administrator");
    expect(mocks.clients[0].callTool).not.toHaveBeenCalled();
    await expect(manager.callTool("docs__save_document", {}, { ...user, isAdmin: true })).resolves.toBe("ok");
  });

  it("allows explicitly public tools and routes identical names to their own servers", async () => {
    const server = { command: "mock", publicTools: ["save_document"] };
    const manager = await managerFor({ first: server, second: server });
    expect(manager.listOllamaTools(user).map((t) => t.function.name)).toEqual(["first__save_document", "second__save_document"]);
    await manager.callTool("second__save_document", { id: 2 }, { ...user });
    expect(mocks.clients[0].callTool).not.toHaveBeenCalled();
    expect(mocks.clients[1].callTool).toHaveBeenCalledWith(
      { name: "save_document", arguments: { id: 2 } }, undefined,
      expect.objectContaining({ timeout: 30_000 }),
    );
    expect(manager.hasTool("save_document")).toBe(false);
  });

  it("denies privileged tools after external content has been read", async () => {
    const manager = await managerFor({ docs: { command: "mock" } });
    const ctx = { ...user, isAdmin: true, externalContentUsed: true };
    expect(manager.listOllamaTools(ctx)).toEqual([]);
    await expect(manager.callTool("docs__save_document", {}, ctx)).rejects.toThrow("external content");
  });

  it("fails closed when the public tool allowlist has the wrong shape", async () => {
    const manager = await managerFor({ docs: { command: "mock", publicTools: "save_document" } });
    expect(manager.listOllamaTools(user)).toEqual([]);
    await expect(manager.callTool("docs__save_document", {}, user)).rejects.toThrow("administrator");
  });

  it("propagates MCP isError rather than treating it as success", async () => {
    const manager = await managerFor({ docs: { command: "mock" } });
    mocks.clients[0].callTool.mockResolvedValue({ isError: true, content: [{ type: "text", text: "file is read only" }] });
    await expect(manager.callTool("docs__save_document", {}, { ...user, isAdmin: true })).rejects.toThrow("file is read only");
  });

  it("forwards cancellation to the SDK and propagates aborts", async () => {
    const manager = await managerFor({ docs: { command: "mock" } });
    const controller = new AbortController();
    mocks.clients[0].callTool.mockImplementation((_args: unknown, _schema: unknown, options: any) => new Promise((_resolve, reject) => {
      expect(options.signal).toBe(controller.signal);
      options.signal.addEventListener("abort", () => reject(options.signal.reason), { once: true });
    }));
    const result = manager.callTool("docs__save_document", {}, { ...user, isAdmin: true, signal: controller.signal });
    const rejected = expect(result).rejects.toMatchObject({ name: "AbortError" });
    controller.abort();
    await rejected;
  });

  it("does not expose MCP tools in voice mode even when public", async () => {
    const manager = await managerFor({ docs: { command: "mock", publicTools: ["save_document"] } });
    const ctx = { ...user, mode: "voice" as const };
    expect(manager.listOllamaTools(ctx)).toEqual([]);
    await expect(manager.callTool("docs__save_document", {}, ctx)).rejects.toThrow("voice mode");
  });
});

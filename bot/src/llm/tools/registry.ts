import type { Tool, ToolContext, OllamaToolDefinition } from "./types.js";
import { webSearchTool, webFetchTool } from "./web-search.js";
import { gitStatusTool, gitLogTool, terminalExecuteTool } from "./developer-tools.js";
import { globalMCPManager } from "../mcp/client-manager.js";
import { workspaceInfoTool } from "./workspace-info.js";
import { memoryTool } from "./memory.js";

export class ToolRegistry {
  private tools: Map<string, Tool> = new Map();

  register(tool: Tool): void {
    if (this.tools.has(tool.name)) {
      console.warn(`[ToolRegistry] Overwriting tool: ${tool.name}`);
    }
    this.tools.set(tool.name, tool);
    console.log(`[ToolRegistry] Registered tool: ${tool.name}`);
  }

  get(name: string): Tool | undefined {
    return this.tools.get(name);
  }

  has(name: string): boolean {
    return this.tools.has(name) || globalMCPManager.hasTool(name);
  }

  list(ctx?: ToolContext): OllamaToolDefinition[] {
    const list: OllamaToolDefinition[] = [];

    // 1. Local tools
    for (const tool of this.tools.values()) {
      if (tool.name === "memory_manage" && (!ctx?.memory || ctx.externalContentUsed)) continue;
      if (ctx?.mode === "voice" && !tool.voiceEnabled) continue;
      // If tool is adminOnly and context is non-admin, filter out
      if (tool.adminOnly && (!ctx?.isAdmin || ctx.externalContentUsed)) {
        continue;
      }

      list.push({
        type: "function",
        function: {
          name: tool.name,
          description: tool.description,
          parameters: tool.jsonSchema || {
            type: "object",
            properties: {},
          },
        },
      });
    }

    // 2. External MCP tools
    const mcpTools = globalMCPManager.listOllamaTools(ctx);
    list.push(...mcpTools);

    return list;
  }

  async call(name: string, rawArgs: unknown, ctx: ToolContext): Promise<string> {
    ctx.signal?.throwIfAborted();
    // 1. Check local tools
    const tool = this.tools.get(name);
    if (tool) {
      if (ctx.mode === "voice" && !tool.voiceEnabled) {
        throw new Error(`Tool "${name}" is not available in voice mode.`);
      }
      if (tool.adminOnly && !ctx.isAdmin) {
        throw new Error("ขออภัยค่ะ เครื่องมือนี้ถูกจำกัดสิทธิ์ให้ใช้งานได้เฉพาะผู้ดูแลระบบ (Administrator) เท่านั้นนะคะ");
      }
      if (tool.adminOnly && ctx.externalContentUsed) {
        throw new Error("Privileged tools cannot run in a turn that reads external content. Send a separate direct request.");
      }

      const parseResult = tool.parameters.safeParse(rawArgs || {});
      if (!parseResult.success) {
        throw Object.assign(new Error(`Invalid arguments for tool "${name}": ${parseResult.error.message}`), name === "memory_manage" ? { outcome: "rejected" } : {});
      }

      try {
        return await tool.execute(parseResult.data, ctx);
      } catch (err: any) {
        console.error(`[ToolRegistry] Error executing tool "${name}":`, err);
        throw err;
      }
    }

    // 2. Check MCP tools
    if (globalMCPManager.hasTool(name)) {
      return await globalMCPManager.callTool(name, (rawArgs as any) || {}, ctx);
    }

    throw new Error(`Tool "${name}" not found in local registry or connected MCP servers.`);
  }
}

// Global default tool registry singleton
export const globalToolRegistry = new ToolRegistry();
globalToolRegistry.register(webSearchTool);
globalToolRegistry.register(webFetchTool);
globalToolRegistry.register(gitStatusTool);
globalToolRegistry.register(gitLogTool);
globalToolRegistry.register(terminalExecuteTool);
globalToolRegistry.register(workspaceInfoTool);
globalToolRegistry.register(memoryTool);

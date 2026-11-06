import type { Tool, ToolContext, OllamaToolDefinition } from "./types.js";
import { webSearchTool, webFetchTool } from "./web-search.js";
import { gitStatusTool, gitLogTool, terminalExecuteTool } from "./developer-tools.js";
import { globalMCPManager } from "../mcp/client-manager.js";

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
      // If tool is adminOnly and context is non-admin, filter out
      if (tool.adminOnly && ctx && !ctx.isAdmin) {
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
    const mcpTools = globalMCPManager.listOllamaTools();
    list.push(...mcpTools);

    return list;
  }

  async call(name: string, rawArgs: unknown, ctx: ToolContext): Promise<string> {
    // 1. Check local tools
    const tool = this.tools.get(name);
    if (tool) {
      if (tool.adminOnly && !ctx.isAdmin) {
        return "⚠️ ขออภัยค่ะ เครื่องมือนี้ถูกจำกัดสิทธิ์ให้ใช้งานได้เฉพาะผู้ดูแลระบบ (Administrator) เท่านั้นนะคะ";
      }

      const parseResult = tool.parameters.safeParse(rawArgs || {});
      if (!parseResult.success) {
        throw new Error(`Invalid arguments for tool "${name}": ${parseResult.error.message}`);
      }

      try {
        return await tool.execute(parseResult.data, ctx);
      } catch (err: any) {
        console.error(`[ToolRegistry] Error executing tool "${name}":`, err);
        return `Error executing tool "${name}": ${err.message || String(err)}`;
      }
    }

    // 2. Check MCP tools
    if (globalMCPManager.hasTool(name)) {
      const lower = name.toLowerCase();
      const isDangerous =
        lower.includes("write") ||
        lower.includes("delete") ||
        lower.includes("create") ||
        lower.includes("modify") ||
        lower.includes("remove") ||
        lower.includes("execute");

      if (isDangerous && !ctx.isAdmin) {
        return "⚠️ ขออภัยค่ะ การปรับปรุงแก้ไขไฟล์หรือรันคำสั่งผ่าน MCP Server ถูกจำกัดสิทธิ์ให้ใช้งานได้เฉพาะผู้ดูแลระบบ (Administrator) เท่านั้นนะคะ";
      }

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

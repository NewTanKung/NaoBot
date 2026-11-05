import type { Tool, ToolContext, OllamaToolDefinition } from "./types.js";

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
    return this.tools.has(name);
  }

  list(ctx?: ToolContext): OllamaToolDefinition[] {
    const list: OllamaToolDefinition[] = [];
    for (const tool of this.tools.values()) {
      // If admin only check is needed, filter here
      // For now, translate zod schema or basic parameter definition
      list.push({
        type: "function",
        function: {
          name: tool.name,
          description: tool.description,
          parameters: {
            type: "object",
            properties: {},
          },
        },
      });
    }
    return list;
  }

  async call(name: string, rawArgs: unknown, ctx: ToolContext): Promise<string> {
    const tool = this.tools.get(name);
    if (!tool) {
      throw new Error(`Tool "${name}" not found in registry.`);
    }

    const parseResult = tool.parameters.safeParse(rawArgs);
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
}

// Global default tool registry singleton (empty by default)
export const globalToolRegistry = new ToolRegistry();

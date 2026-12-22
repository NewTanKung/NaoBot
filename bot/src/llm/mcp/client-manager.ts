import fs from "node:fs";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import type { OllamaToolDefinition, ToolContext } from "../tools/types.js";

export interface MCPServerConfig {
  command: string;
  args?: string[];
  env?: Record<string, string>;
  enabled?: boolean;
  // Operator-maintained allowlist; all other tools require admin permission.
  publicTools?: string[];
}

export interface MCPConfigFile {
  mcpServers?: Record<string, MCPServerConfig>;
}

export interface ConnectedServerInfo {
  name: string;
  status: "connected" | "error" | "disabled";
  error?: string;
  tools: Array<{ name: string; description?: string }>;
}

export interface RegisteredMCPTool {
  serverName: string;
  originalName: string;
  qualifiedName: string;
  description: string;
  inputSchema: any;
  adminOnly: boolean;
}

export class MCPClientManager {
  private clients: Map<string, { client: Client; transport: StdioClientTransport }> = new Map();
  private tools: Map<string, RegisteredMCPTool> = new Map();
  private serverStatuses: Map<string, { status: "connected" | "error" | "disabled"; error?: string }> = new Map();
  private configPath: string;

  constructor(configPath?: string) {
    this.configPath = configPath ?? this.resolveConfigPath();
  }

  private resolveConfigPath(): string {
    const candidates = [
      path.resolve(process.cwd(), "config", "mcp-servers.json"),
      path.resolve(process.cwd(), "..", "config", "mcp-servers.json"),
      path.resolve(process.cwd(), "mcp-servers.json"),
    ];
    for (const p of candidates) {
      if (fs.existsSync(p)) return p;
    }
    return candidates[0];
  }

  async initialize(): Promise<void> {
    console.log("[MCP] Initializing Model Context Protocol Client Manager...");
    await this.reload();
  }

  private reloadQueue: Promise<void> = Promise.resolve();
  reload(): Promise<void> {
    const operation = this.reloadQueue.then(() => this.reloadInternal());
    this.reloadQueue = operation.catch(() => {});
    return operation;
  }

  private async reloadInternal(): Promise<void> {
    // 1. Disconnect existing transports
    for (const [name, entry] of this.clients.entries()) {
      try {
        console.log(`[MCP] Closing connection to server: ${name}`);
        await entry.client.close();
        await entry.transport.close();
      } catch (err) {
        console.warn(`[MCP] Error disconnecting server ${name}:`, err);
      }
    }

    this.clients.clear();
    this.tools.clear();
    this.serverStatuses.clear();

    // 2. Read config file
    if (!fs.existsSync(this.configPath)) {
      console.log(`[MCP] No mcp-servers.json found at ${this.configPath}`);
      return;
    }

    let parsedConfig: MCPConfigFile = {};
    try {
      const raw = fs.readFileSync(this.configPath, "utf-8");
      parsedConfig = JSON.parse(raw);
    } catch (err: any) {
      console.error(`[MCP] Failed to parse ${this.configPath}:`, err.message);
      return;
    }

    const servers = parsedConfig.mcpServers || {};

    // 3. Connect to each enabled server
    for (const [serverName, srv] of Object.entries(servers)) {
      if (srv.enabled === false) {
        this.serverStatuses.set(serverName, { status: "disabled" });
        continue;
      }

      try {
        console.log(`[MCP] Connecting to server "${serverName}" via stdio: ${srv.command} ${(srv.args || []).join(" ")}`);

        const safeEnv: Record<string, string> = {};
        for (const [k, v] of Object.entries(process.env)) {
          if (typeof v === "string") safeEnv[k] = v;
        }
        if (srv.env) {
          Object.assign(safeEnv, srv.env);
        }

        const transport = new StdioClientTransport({
          command: srv.command,
          args: srv.args || [],
          env: safeEnv,
        });

        const client = new Client(
          { name: "NaoBot", version: "1.0.0" },
          { capabilities: {} }
        );

        await client.connect(transport);

        this.clients.set(serverName, { client, transport });
        this.serverStatuses.set(serverName, { status: "connected" });

        // Query available tools
        const listResult = await client.listTools();
        const serverTools = listResult.tools || [];

        for (const t of serverTools) {
          const qualifiedName = `${serverName}__${t.name}`;
          this.tools.set(qualifiedName, {
            serverName,
            originalName: t.name,
            qualifiedName,
            description: t.description || `Tool from ${serverName}`,
            inputSchema: t.inputSchema || { type: "object", properties: {} },
            adminOnly: !(Array.isArray(srv.publicTools) && srv.publicTools.includes(t.name)),
          });
        }

        console.log(`[MCP] Connected to "${serverName}" (${serverTools.length} tools registered)`);
      } catch (err: any) {
        console.error(`[MCP] Failed to connect to server "${serverName}":`, err.message);
        this.serverStatuses.set(serverName, { status: "error", error: err.message });
      }
    }
  }

  hasTool(name: string): boolean {
    return this.tools.has(name);
  }

  getTool(name: string): RegisteredMCPTool | undefined {
    return this.tools.get(name);
  }

  listOllamaTools(ctx?: ToolContext): OllamaToolDefinition[] {
    if (ctx?.mode === "voice") return [];
    const list: OllamaToolDefinition[] = [];
    const seenServerOriginal = new Set<string>();

    for (const t of this.tools.values()) {
      if (t.adminOnly && (!ctx?.isAdmin || ctx.externalContentUsed)) continue;
      const key = `${t.serverName}::${t.originalName}`;
      if (seenServerOriginal.has(key)) continue;
      seenServerOriginal.add(key);

      list.push({
        type: "function",
        function: {
          name: t.qualifiedName,
          description: `[MCP: ${t.serverName}] ${t.description}`,
          parameters: t.inputSchema || { type: "object", properties: {} },
        },
      });
    }

    return list;
  }

  async callTool(name: string, rawArgs: Record<string, unknown>, ctx?: ToolContext): Promise<string> {
    if (ctx?.mode === "voice") throw new Error("MCP tools are not available in voice mode.");
    const tool = this.tools.get(name);
    if (!tool) {
      throw new Error(`MCP tool "${name}" not found.`);
    }
    if (tool.adminOnly && !ctx?.isAdmin) {
      throw new Error(`MCP tool "${name}" requires administrator permission.`);
    }
    if (tool.adminOnly && ctx?.externalContentUsed) {
      throw new Error("Privileged MCP tools cannot run in a turn that reads external content.");
    }
    ctx?.signal?.throwIfAborted();

    const clientEntry = this.clients.get(tool.serverName);
    if (!clientEntry) {
      throw new Error(`MCP server "${tool.serverName}" is not currently connected.`);
    }

    try {
      // MCP output is untrusted regardless of whether the tool is public.
      if (ctx) ctx.externalContentUsed = true;
      const response = await clientEntry.client.callTool({
        name: tool.originalName,
        arguments: rawArgs,
      }, undefined, { signal: ctx?.signal, timeout: 30_000 });
      ctx?.signal?.throwIfAborted();

      if (response.isError) {
        const details = Array.isArray(response.content)
          ? response.content.filter((c: any) => c.type === "text").map((c: any) => c.text).join("\n")
          : "";
        throw new Error(details.slice(0, 4000) || `MCP tool "${name}" failed.`);
      }

      if (!response || !Array.isArray(response.content)) {
        return JSON.stringify(response);
      }

      const textParts = response.content
        .filter((c: any) => c.type === "text")
        .map((c: any) => c.text);

      return textParts.join("\n").slice(0, 4000) || "[MCP Tool execution completed with empty output]";
    } catch (err: any) {
      console.error(`[MCP] Error invoking tool "${name}":`, err);
      throw err;
    }
  }

  async shutdown(): Promise<void> {
    for (const [name, entry] of this.clients.entries()) {
      try {
        console.log(`[MCP] Shutting down connection to server: ${name}`);
        await entry.client.close();
        await entry.transport.close();
      } catch (err) {
        console.warn(`[MCP] Error shutting down server ${name}:`, err);
      }
    }
    this.clients.clear();
    this.tools.clear();
    this.serverStatuses.clear();
  }

  listServers(): ConnectedServerInfo[] {
    const result: ConnectedServerInfo[] = [];

    // Group registered tools by serverName
    const toolsByServer = new Map<string, Array<{ name: string; description?: string }>>();
    for (const t of this.tools.values()) {
      if (!toolsByServer.has(t.serverName)) {
        toolsByServer.set(t.serverName, []);
      }
      // Only keep originalName
      const list = toolsByServer.get(t.serverName)!;
      if (!list.some((item) => item.name === t.originalName)) {
        list.push({ name: t.originalName, description: t.description });
      }
    }

    for (const [serverName, statusInfo] of this.serverStatuses.entries()) {
      result.push({
        name: serverName,
        status: statusInfo.status,
        error: statusInfo.error,
        tools: toolsByServer.get(serverName) || [],
      });
    }

    return result;
  }
}

export const globalMCPManager = new MCPClientManager();

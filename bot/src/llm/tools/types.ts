import { z } from "zod";

export interface ToolContext {
  guildId?: string;
  channelId: string;
  userId: string;
  userName: string;
  isAdmin?: boolean;
  externalContentUsed?: boolean;
  signal?: AbortSignal;
  mode: "text" | "voice";
  memory?: import("../../memory/context.js").MemoryContext;
}

export interface Tool<A = any> {
  name: string;
  description: string;
  parameters: z.ZodType<A>;
  jsonSchema?: {
    type: "object";
    properties: Record<string, any>;
    required?: string[];
  };
  adminOnly?: boolean;
  voiceEnabled?: boolean;
  execute(args: A, ctx: ToolContext): Promise<string>;
}

export interface OllamaToolParameterProperty {
  type: string;
  description?: string;
  enum?: string[];
}

export interface OllamaToolDefinition {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: {
      type: "object";
      properties: Record<string, OllamaToolParameterProperty>;
      required?: string[];
    };
  };
}

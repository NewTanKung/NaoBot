import { Ollama } from "ollama";
import { config } from "../config.js";
import type { OllamaToolDefinition } from "./tools/types.js";

export const ollamaClient = new Ollama({
  host: config.OLLAMA_HOST,
});

export interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  images?: string[];
  tool_calls?: any[];
  name?: string;
}

export interface ChatStreamOptions {
  model?: string;
  think?: boolean;
  maxTokens?: number;
  signal?: AbortSignal;
}

export async function chatWithTools(
  messages: ChatMessage[],
  tools: OllamaToolDefinition[],
  options: ChatStreamOptions = {}
): Promise<{ content: string; tool_calls?: any[] }> {
  const model = options.model || config.OLLAMA_MODEL;
  const think = options.think ?? false;

  const requestPayload: any = {
    model,
    messages: messages.map((m) => {
      const msg: any = {
        role: m.role,
        content: m.content,
      };
      if (m.images && m.images.length > 0) msg.images = m.images;
      if (m.tool_calls && m.tool_calls.length > 0) msg.tool_calls = m.tool_calls;
      if (m.name) msg.name = m.name;
      return msg;
    }),
    stream: false,
    think,
    keep_alive: config.OLLAMA_KEEP_ALIVE,
    options: {
      temperature: 0.7,
      num_predict: options.maxTokens ?? 1024,
      num_ctx: 16384,
    },
  };

  if (tools.length > 0) {
    requestPayload.tools = tools;
  }

  const response: any = await (ollamaClient.chat as any)(requestPayload);
  return {
    content: response.message?.content || "",
    tool_calls: response.message?.tool_calls,
  };
}

export async function* chatStream(
  messages: ChatMessage[],
  options: ChatStreamOptions = {}
): AsyncGenerator<string, void, unknown> {
  const model = options.model || config.OLLAMA_MODEL;
  const think = options.think ?? false;

  // Pass think: false directly to Ollama API to eliminate deep-thinking pause
  const requestPayload: any = {
    model,
    messages: messages.map((m) => {
      const msg: any = {
        role: m.role,
        content: m.content,
      };
      if (m.images && m.images.length > 0) {
        msg.images = m.images;
      }
      if (m.tool_calls && m.tool_calls.length > 0) {
        msg.tool_calls = m.tool_calls;
      }
      if (m.name) {
        msg.name = m.name;
      }
      return msg;
    }),
    stream: true,
    think: think,
    keep_alive: config.OLLAMA_KEEP_ALIVE,
    options: {
      temperature: 0.7,
      num_predict: options.maxTokens ?? 1024,
      num_ctx: 16384,
    },
  };

  const responseStream = await (ollamaClient.chat as any)(requestPayload);

  for await (const part of responseStream) {
    if (options.signal?.aborted) {
      break;
    }
    const token = part.message?.content || "";
    if (token) {
      yield token;
    }
  }
}

export async function listInstalledModels(): Promise<string[]> {
  try {
    const res = await ollamaClient.list();
    return res.models.map((m) => m.name);
  } catch (err) {
    console.warn("[Ollama] Could not list installed models:", err);
    return [config.OLLAMA_MODEL];
  }
}

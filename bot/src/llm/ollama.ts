import { Ollama } from "ollama";
import { config } from "../config.js";

export const ollamaClient = new Ollama({
  host: config.OLLAMA_HOST,
});

export interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
}

export interface ChatStreamOptions {
  model?: string;
  think?: boolean;
  maxTokens?: number;
  signal?: AbortSignal;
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
    messages: messages.map((m) => ({
      role: m.role,
      content: m.content,
    })),
    stream: true,
    think: think,
    keep_alive: config.OLLAMA_KEEP_ALIVE,
    options: {
      temperature: 0.7,
      num_predict: options.maxTokens ?? 1024,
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

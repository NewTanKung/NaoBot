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
  signal?: AbortSignal;
}

export async function* chatStream(
  messages: ChatMessage[],
  options: ChatStreamOptions = {}
): AsyncGenerator<string, void, unknown> {
  const model = options.model || config.OLLAMA_MODEL;
  const think = options.think ?? false;

  const responseStream = await ollamaClient.chat({
    model,
    messages: messages.map((m) => ({
      role: m.role,
      content: m.content,
    })),
    stream: true,
    keep_alive: config.OLLAMA_KEEP_ALIVE,
    options: {
      // For fast voice responsiveness, temperature ~0.7
      temperature: 0.7,
    },
  });

  for await (const part of responseStream) {
    if (options.signal?.aborted) {
      break;
    }
    // If thinking mode is off, part.message.content contains the response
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

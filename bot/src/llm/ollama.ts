import { Ollama } from "ollama";
import { config } from "../config.js";
import type { OllamaToolDefinition } from "./tools/types.js";
import { ThinkingIncompleteError } from "./generation-errors.js";

export type OllamaWorkload = "chat" | "vision" | "memory_extract";

export function resolveOllamaHost(): string {
  const router = config.SWARM_ROUTER_URL?.trim();
  if (router) {
    return `${router.replace(/\/+$/, "")}/ollama`;
  }
  return config.OLLAMA_HOST;
}

function buildWorkloadFetch(workload: OllamaWorkload, signal?: AbortSignal): typeof fetch {
  return (input, init) => {
    const mergedSignal = signal && init?.signal
      ? AbortSignal.any([signal, init.signal])
      : signal ?? init?.signal;
    let headers = init?.headers;
    if (config.SWARM_ROUTER_URL?.trim()) {
      const h = new Headers(init?.headers);
      h.set("x-nao-workload", workload);
      headers = h;
    }
    return fetch(input, {
      ...init,
      headers,
      signal: mergedSignal,
    });
  };
}

export const ollamaClient = new Ollama({
  host: resolveOllamaHost(),
  fetch: buildWorkloadFetch("memory_extract"),
});

// Each turn owns its transport signal; aborting one must not cancel other users.
function requestClient(signal?: AbortSignal, workload: OllamaWorkload = "chat"): Ollama {
  signal?.throwIfAborted();
  return new Ollama({
    host: resolveOllamaHost(),
    fetch: buildWorkloadFetch(workload, signal),
  });
}

export interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  images?: string[];
  tool_calls?: any[];
  tool_name?: string;
  thinking?: string;
}

export type ThinkingValue = boolean | string;

export interface ChatStreamOptions {
  model?: string;
  think?: ThinkingValue;
  maxTokens?: number;
  signal?: AbortSignal;
  workload?: OllamaWorkload;
  onThinking?: () => Promise<void>;
  onAnswering?: () => Promise<void>;
  stream?: boolean;
}

interface ModelInfo { capabilities: string[]; thinking?: { values?: ThinkingValue[]; default?: ThinkingValue } }
const modelCapabilities = new Map<string, { info: ModelInfo; expiresAt: number }>();

async function getModelInfo(model: string, signal?: AbortSignal): Promise<ModelInfo> {
  signal?.throwIfAborted();
  const cached = modelCapabilities.get(model);
  if (cached && cached.expiresAt > Date.now()) return cached.info;
  const timeout = AbortSignal.timeout(10_000);
  const info = await requestClient(signal ? AbortSignal.any([signal, timeout]) : timeout).show({ model }) as unknown as ModelInfo;
  signal?.throwIfAborted();
  info.capabilities = Array.isArray(info.capabilities) ? info.capabilities : [];
  modelCapabilities.set(model, { info, expiresAt: Date.now() + 5 * 60_000 });
  return info;
}

export async function getModelCapabilities(model: string, signal?: AbortSignal): Promise<string[]> {
  return (await getModelInfo(model, signal)).capabilities;
}

export async function resolveThinkingMode(model: string, requested: boolean, signal?: AbortSignal): Promise<{
  think: ThinkingValue; enabled: boolean; note?: string;
}> {
  const info = await getModelInfo(model, signal);
  const values = info.thinking?.values;
  const supported = values ? values.some(value => value !== false) : info.capabilities.includes("thinking");
  if (!supported) return { think: false, enabled: false, ...(requested ? { note: "โมเดลนี้ไม่รองรับ Think Mode จึงตอบแบบปกติ" } : {}) };
  if (!values || values.includes(requested)) return { think: requested, enabled: requested };
  // Some thinking-only models expose named levels rather than an on/off switch.
  const defaultLevel = info.thinking?.default;
  const fallback = requested
    ? (defaultLevel !== undefined && defaultLevel !== false && values.includes(defaultLevel) ? defaultLevel : values.find(value => value !== false)!)
    : (values.includes("low") ? "low" : values[0]);
  return { think: fallback, enabled: fallback !== false,
    note: requested ? `Think Mode: ${String(fallback)}` : `โมเดลนี้ปิดการคิดไม่ได้ ใช้ระดับ ${String(fallback)}` };
}

function requestPayload(messages: ChatMessage[], options: ChatStreamOptions): any {
  return {
    model: options.model || config.OLLAMA_MODEL,
    messages: messages.map(({ role, content, images, tool_calls, tool_name, thinking }) => ({
      role, content,
      ...(images?.length ? { images } : {}),
      ...(tool_calls?.length ? { tool_calls } : {}),
      ...(tool_name ? { tool_name } : {}),
      ...(thinking ? { thinking } : {}),
    })),
    think: options.think ?? false,
    keep_alive: config.OLLAMA_KEEP_ALIVE,
    options: { temperature: 0.7, num_predict: options.maxTokens ?? (options.think ? 4096 : 1024), num_ctx: 16384 },
  };
}

async function notify(callback?: () => Promise<void>): Promise<void> {
  try { await callback?.(); } catch (error) { console.warn("[Ollama] Status update failed:", error); }
}

export async function chatWithTools(
  messages: ChatMessage[],
  tools: OllamaToolDefinition[],
  options: ChatStreamOptions = {}
): Promise<{ content: string; thinking?: string; tool_calls?: any[]; doneReason?: string; evalCount?: number }> {
  const workload: OllamaWorkload = options.workload ?? (messages.some((m) => m.images?.length) ? "vision" : "chat");
  const payload = { ...requestPayload(messages, options), ...(tools.length ? { tools } : {}) };
  if (!options.stream) {
    const response: any = await requestClient(options.signal, workload).chat({ ...payload, stream: false });
    options.signal?.throwIfAborted();
    return { content: response.message?.content || "", thinking: response.message?.thinking, tool_calls: response.message?.tool_calls,
      doneReason: response.done_reason, evalCount: response.eval_count };
  }
  const responseStream = await requestClient(options.signal, workload).chat({ ...payload, stream: true });
  let content = "", thinking = "", phase = "";
  let doneReason: string | undefined, evalCount: number | undefined;
  const toolCalls: any[] = [];
  try {
    for await (const part of responseStream) {
      options.signal?.throwIfAborted();
      if (part.done_reason) doneReason = part.done_reason;
      if (part.eval_count !== undefined) evalCount = part.eval_count;
      if (part.message?.thinking) {
        thinking += part.message.thinking;
        if (phase !== "thinking") { phase = "thinking"; await notify(options.onThinking); }
      }
      if (part.message?.content) {
        content += part.message.content;
        if (phase !== "answering") { phase = "answering"; await notify(options.onAnswering); }
      }
      if (part.message?.tool_calls) toolCalls.push(...part.message.tool_calls);
    }
  } finally { responseStream.abort(); }
  return { content, ...(thinking ? { thinking } : {}), ...(toolCalls.length ? { tool_calls: toolCalls } : {}),
    ...(doneReason ? { doneReason } : {}), ...(evalCount !== undefined ? { evalCount } : {}) };
}

export async function* chatStream(
  messages: ChatMessage[],
  options: ChatStreamOptions = {}
): AsyncGenerator<string, void, unknown> {
  const workload: OllamaWorkload = options.workload ?? (messages.some((m) => m.images?.length) ? "vision" : "chat");
  const responseStream = await requestClient(options.signal, workload).chat({ ...requestPayload(messages, options), stream: true });
  let phase = "";
  let hasThinking = false, hasAnswer = false;
  let doneReason: string | undefined, evalCount: number | undefined;
  try {
    for await (const part of responseStream) {
      options.signal?.throwIfAborted();
      if (part.done_reason) doneReason = part.done_reason;
      if (part.eval_count !== undefined) evalCount = part.eval_count;
      if (part.message?.thinking) {
        hasThinking = true;
        if (phase !== "thinking") {
          phase = "thinking";
          await notify(options.onThinking);
        }
      }
      const token = part.message?.content || "";
      if (token) {
        if (token.trim()) hasAnswer = true;
        if (phase !== "answering") { phase = "answering"; await notify(options.onAnswering); }
        yield token;
      }
    }
  } finally {
    responseStream.abort();
  }
  options.signal?.throwIfAborted();
  if (!hasAnswer && (hasThinking || doneReason === "length")) throw new ThinkingIncompleteError(doneReason, evalCount);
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

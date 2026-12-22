import { chatWithTools, getModelCapabilities, type ChatMessage, type ThinkingValue } from "./ollama.js";
import { reportState, type StateListener } from "./turn-state.js";
import { globalToolRegistry } from "./tools/registry.js";
import type { ToolContext } from "./tools/types.js";
import { ThinkingIncompleteError } from "./generation-errors.js";

interface ToolLoopOptions {
  model: string;
  think?: ThinkingValue;
  onState?: StateListener;
  onToolStart?: (name: string, args: Record<string, unknown>) => Promise<void>;
  onToolFinish?: (name: string, args: Record<string, unknown>, output: string, isError: boolean) => Promise<void>;
}

function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, item) => {
    if (item && typeof item === "object" && !Array.isArray(item)) {
      return Object.fromEntries(Object.keys(item).sort().map((key) => [key, item[key]]));
    }
    return item;
  });
}

async function notify(callback: (() => Promise<void>) | undefined): Promise<void> {
  try { await callback?.(); }
  catch (err) { console.warn("[ToolLoop] Tool status update failed:", err); }
}

/** Returns a completed answer, or leaves tool results in messages for a final stream. */
export async function runToolLoop(
  messages: ChatMessage[],
  ctx: ToolContext,
  options: ToolLoopOptions,
): Promise<string | undefined> {
  // Text-only models can still answer from references retrieved by the application.
  // Do not send them a tools payload or invent a tool failure in the conversation.
  if (!(await getModelCapabilities(options.model, ctx.signal)).includes("tools")) return;
  const attempted = new Set<string>();
  const maxCalls = 8;
  let calls = 0;
  for (let round = 0; round < 4 && calls < maxCalls; round++) {
    ctx.signal?.throwIfAborted();
    const tools = globalToolRegistry.list(ctx);
    if (!tools.length) return;
    let result;
    try {
      await reportState(options.onState, { phase: "loading" });
      result = await chatWithTools(messages, tools, { model: options.model, think: options.think ?? false, signal: ctx.signal,
        stream: true,
        onThinking: () => reportState(options.onState, { phase: "thinking" }),
        onAnswering: () => reportState(options.onState, { phase: "answering" }),
      });
    } catch (err) {
      ctx.signal?.throwIfAborted();
      // Retain text-only compatibility for models that cannot select tools.
      console.warn("[ToolLoop] Tool selection failed:", err);
      messages.push({ role: "system", content: "ตอบจากข้อมูลอ้างอิงที่มีในบทสนทนานี้ หากหลักฐานยังไม่พอให้บอกสั้น ๆ ว่ายังยืนยันไม่ได้ อย่าอ้างว่าได้รันเครื่องมือที่ยังไม่มีผลลัพธ์" });
      return;
    }
    ctx.signal?.throwIfAborted();
    if (!result.tool_calls?.length) {
      if (!result.content?.trim() && (result.thinking || result.doneReason === "length")) {
        throw new ThinkingIncompleteError(result.doneReason, result.evalCount);
      }
      return result.content?.trim() ? result.content : undefined;
    }

    const batch = result.tool_calls.slice(0, maxCalls - calls);
    messages.push({ role: "assistant", content: result.content || "", tool_calls: batch,
      ...(result.thinking ? { thinking: result.thinking } : {}) });
    const offered = new Set(tools.map((tool) => tool.function.name));
    for (const call of batch) {
      ctx.signal?.throwIfAborted();
      calls++;
      const name = call.function?.name || "";
      const args = call.function?.arguments ?? {};
      await notify(options.onToolStart && (() => options.onToolStart!(name, args)));
      let output: string;
      let isError = false;
      try {
        ctx.signal?.throwIfAborted();
        if (!args || typeof args !== "object" || Array.isArray(args)) throw new Error("Tool arguments must be an object.");
        if (!offered.has(name)) throw new Error(`Tool "${name}" was not offered for this request.`);
        const key = `${name}:${canonicalJson(args)}`;
        if (attempted.has(key)) throw new Error("Duplicate tool call blocked; use the previous result or change the arguments.");
        // Include failures: retrying a command with an uncertain outcome may repeat side effects.
        attempted.add(key);
        output = (await globalToolRegistry.call(name, args, ctx)).slice(0, 8000);
      } catch (err: any) {
        ctx.signal?.throwIfAborted();
        output = name === "memory_manage"
          ? JSON.stringify({ status: err.outcome === "rejected" ? "rejected" : "unknown", error: err.message || String(err) })
          : `[Error executing tool ${name}]: ${err.message || String(err)}`;
        isError = true;
      }
      ctx.signal?.throwIfAborted();
      messages.push({ role: "tool", tool_name: name, content: output });
      await notify(options.onToolFinish && (() => options.onToolFinish!(name, args, output, isError)));
    }
  }
  ctx.signal?.throwIfAborted();
  messages.push({ role: "system", content: "ถึงขีดจำกัดการเรียกเครื่องมือของเทิร์นนี้แล้ว ให้สรุปจากผลที่ได้ ระบุงานที่ยังไม่เสร็จตามจริง และอย่าอ้างว่าเรียกเครื่องมือเพิ่มเติมแล้ว" });
}

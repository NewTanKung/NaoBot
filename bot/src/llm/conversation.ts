import fs from "node:fs";
import path from "node:path";
import { config } from "../config.js";
import { chatStream, chatWithTools, type ChatMessage } from "./ollama.js";
import { addMessage, getRecentMessages, getUserFacts } from "../memory/history.js";
import { queueFactExtraction } from "../memory/extractor.js";
import { globalToolRegistry } from "./tools/registry.js";
import type { ToolContext } from "./tools/types.js";
import { searchWeb, fetchWebpage } from "./tools/web-search.js";

// Load persona markdown dynamically
function loadPersona(): string {
  const candidates = [
    path.resolve(process.cwd(), "config", "persona.md"),
    path.resolve(process.cwd(), "..", "config", "persona.md"),
    path.resolve(process.cwd(), "persona.md"),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) {
      try {
        return fs.readFileSync(p, "utf-8");
      } catch {}
    }
  }
  return "เธอคือผู้ช่วย AI ผู้หญิงชื่อ นาโอะ (Nao) ตอบสั้นกระชับ สุภาพ น่ารัก ลงท้ายด้วย ค่ะ/นะคะ";
}

let cachedPersona = loadPersona();

export interface TurnInput {
  channelKey: string;
  guildId?: string;
  channelId: string;
  userId: string;
  userName: string;
  isAdmin?: boolean;
  text: string;
  images?: string[]; // base64 encoded images
  mode: "text" | "voice";
  forceSearch?: boolean;
  modelOverride?: string;
  signal?: AbortSignal;
  onToolStart?: (toolName: string, args: Record<string, unknown>) => Promise<void>;
  onToolFinish?: (toolName: string, args: Record<string, unknown>, output: string, isError: boolean) => Promise<void>;
}

export async function* runTurn(input: TurnInput): AsyncGenerator<string, void, unknown> {
  const hasImages = Boolean(input.images && input.images.length > 0);
  const targetModel = input.modelOverride || (hasImages ? config.VISION_MODEL : config.OLLAMA_MODEL);

  // 1. Record user message in DB
  const recordedContent = hasImages
    ? `${input.text} [แนบภาพ ${input.images!.length} ภาพ]`
    : input.text;

  addMessage({
    channelKey: input.channelKey,
    userId: input.userId,
    userName: input.userName,
    role: "user",
    content: recordedContent,
    mode: input.mode,
  });

  // 2. Internet / Web Augmentation
  let webContext = "";
  const urlMatch = input.text.match(/https?:\/\/[^\s<>()]+/i);
  if (urlMatch) {
    try {
      const pageText = await fetchWebpage(urlMatch[0]);
      webContext += `\n\n## ข้อมูลจากหน้าเว็บที่ส่งมา (${urlMatch[0]}):\n${pageText}`;
    } catch {}
  } else {
    // Check if user is asking for current information or explicitly asking to search
    const SEARCH_KEYWORDS = /(ค้นหา|ค้นเน็ต|หาในเน็ต|หาเน็ต|ค้นในเน็ต|เสิร์ชเน็ต|หาข้อมูล|เช็คเน็ต|ดูในเน็ต|เสิร์ช|search|google|กูเกิล|ข้อมูลล่าสุด|ข่าว|วันนี้|ปัจจุบัน|อัปเดต|ผลบอล|ราคาทอง|สภาพอากาศ|ใครคือ|นายก|ราคา|อันดับ|ตารางแข่ง|รอบชิง)/i;
    if (SEARCH_KEYWORDS.test(input.text) || input.forceSearch) {
      try {
        let cleanQuery = input.text
          .replace(/<@!?\d+>/g, "")
          .replace(/^(นาโอะ|นาโอ|ช่วย|ลอง|หน่อย)\s*/gi, "")
          .replace(/(หน่อย|ครับ|ค่ะ|นะ|จ๊ะ|ให้ฟังหน่อย|ให้หน่อย)$/gi, "")
          .trim();
        if (cleanQuery.length >= 2) {
          const results = await searchWeb(cleanQuery, 4);
          if (results.length > 0) {
            webContext += `\n\n## ข้อมูลล่าสุดที่ค้นพบจากอินเทอร์เน็ตเกี่ยวกับ "${cleanQuery}":\n` +
              results.map((r, i) => `${i + 1}. ${r.title}\nสรุป: ${r.snippet}\nที่มา: ${r.url}`).join("\n\n") +
              "\n(คำแนะนำ: นำข้อมูลล่าสุดด้านบนนี้มาใช้ตอบคำถามของผู้ใช้ได้อย่างถูกต้องและมั่นใจ พร้อมระบุที่มาได้หากเหมาะสม)";
          }
        }
      } catch (err) {
        console.warn("[Conversation] Web search failed:", err);
      }
    }
  }

  // 3. Fetch recent conversation history
  const history = getRecentMessages(input.channelKey, 12);

  // 4. Fetch known user facts
  const facts = getUserFacts(input.userId);
  const factsPrompt = facts.length > 0
    ? `\n\n## สิ่งที่นาโอะจำได้เกี่ยวกับคุณ ${input.userName}:\n` + facts.map((f) => `- ${f.fact}`).join("\n")
    : "";

  const timeContext = `\n\nเวลาปัจจุบัน: ${new Date().toLocaleString("th-TH", { timeZone: "Asia/Bangkok" })}`;
  const modeInstruction = input.mode === "voice"
    ? "\n\n[คำเตือนสำคัญ: ตอนนี้กำลังอยู่ในห้องสนทนาเสียง (Voice Mode)! ตอบให้สั้นกระชับ 1-3 ประโยค ห้ามใช้ markdown ห้ามมีเครื่องหมาย * หรือ # หรือรายการ bullet ห้ามมีอีโมจิเด็ดขาด!]"
    : "";

  const toolsInstruction = `\n\n## เครื่องมือและการค้นหาข้อมูลบนอินเทอร์เน็ต (Tools Instruction):
- เธอคือผู้ช่วย AI ชื่อ "นาโอะ" (Nao) สะกดด้วยสระอะเท่านั้น ห้ามสะกดว่านาโอเด็ดขาด มีเครื่องมือ \`web_search\` และ \`web_fetch\` สำหรับค้นหาข้อมูล ข่าวสาร และเหตุการณ์ปัจจุบันบนอินเทอร์เน็ตได้จริง
- ห้ามพูดว่าหาเน็ตไม่ได้ หรือไม่มีเน็ตเด็ดขาด
- เมื่อผู้ใช้บอกให้ค้นหา, ให้หาในเน็ต, ถามเหตุการณ์ปัจจุบัน หรือทักท้วงข้อมูล ให้เรียกใช้ \`web_search\` ทันทีเสมอ โดยดูหัวข้อหรือคำค้นหาจากบริบทการสนทนาที่ผ่านมา`;

  const persona = loadPersona();
  const systemContent = persona + factsPrompt + timeContext + webContext + toolsInstruction + modeInstruction;

  const messages: ChatMessage[] = [
    { role: "system", content: systemContent },
  ];

  const PREFIX_REGEX = /^(?:(?:นาโอ|นาโอะ|Nao|\*\*นาโอ\*\*|\*\*นาโอะ\*\*)\s*[:：\-]\s*|(?:หึ|ฮึ)[~!~… ]+\s*)/i;

  function sanitizeOutput(text: string): string {
    return text
      .replace(PREFIX_REGEX, "")
      .replace(/^(?:หึ|ฮึ)[~!~… ]+\s*/i, "")
      .replace(/\n+\s*[\(（][^\)）]+[\)）]\s*$/g, "")
      .replace(/\s*[\(（][^\)）]{10,}[\)）]\s*$/g, "")
      .trim();
  }

  // Add history, attaching images to the current turn
  for (let i = 0; i < history.length; i++) {
    const h = history[i];
    const isCurrentMessage = i === history.length - 1 && h.role === "user";

    if (h.role === "assistant") {
      // Clean history to prevent bad pattern loops
      const cleaned = sanitizeOutput(h.content);
      messages.push({
        role: "assistant",
        content: cleaned,
      });
    } else {
      messages.push({
        role: "user",
        content: `${h.userName ? h.userName + ": " : ""}${h.content}`,
        ...(isCurrentMessage && hasImages ? { images: input.images } : {}),
      });
    }
  }

  // 4. Agentic Tool Calling Loop
  const toolCtx: ToolContext = {
    guildId: input.guildId,
    channelId: input.channelId,
    userId: input.userId,
    userName: input.userName,
    isAdmin: input.isAdmin ?? false,
    mode: input.mode,
  };

  const availableTools = globalToolRegistry.list(toolCtx);

  // In text mode, execute tool calls if the model requests them
  if (availableTools.length > 0 && input.mode === "text") {
    let loopCount = 0;
    const maxLoops = 4;

    while (loopCount < maxLoops) {
      loopCount++;
      try {
        const checkResult = await chatWithTools(messages, availableTools, {
          model: targetModel,
          think: false,
          signal: input.signal,
        });

        if (checkResult.tool_calls && checkResult.tool_calls.length > 0) {
          messages.push({
            role: "assistant",
            content: checkResult.content || "",
            tool_calls: checkResult.tool_calls,
          });

          for (const tc of checkResult.tool_calls) {
            const toolName = tc.function?.name || "";
            const toolArgs = tc.function?.arguments || {};

            if (input.onToolStart) {
              await input.onToolStart(toolName, toolArgs);
            }

            let toolOutput = "";
            let isError = false;
            try {
              toolOutput = await globalToolRegistry.call(toolName, toolArgs, toolCtx);
            } catch (err: any) {
              toolOutput = `[Error executing tool ${toolName}]: ${err.message}`;
              isError = true;
            }

            if (input.onToolFinish) {
              await input.onToolFinish(toolName, toolArgs, toolOutput, isError);
            }

            messages.push({
              role: "tool",
              name: toolName,
              content: toolOutput,
            });
          }
        } else {
          break;
        }
      } catch (err) {
        console.warn("[Conversation] Tool calling loop check skipped:", err);
        break;
      }
    }
  }

  // 5. Stream final response from Ollama with prefix suppression
  let fullResponse = "";
  let prefixBuffer = "";
  let isPrefixChecked = false;

  try {
    for await (const chunk of chatStream(messages, {
      model: targetModel,
      think: false, // Turn off deep thinking for speed in both text and voice
      signal: input.signal,
    })) {
      if (!isPrefixChecked) {
        prefixBuffer += chunk;
        // Wait until we have enough characters or a boundary to check for "นาโอ: "
        if (prefixBuffer.length >= 12 || prefixBuffer.includes("\n") || prefixBuffer.includes(":")) {
          isPrefixChecked = true;
          const cleaned = prefixBuffer.replace(PREFIX_REGEX, "");
          if (cleaned.length > 0) {
            fullResponse += cleaned;
            yield cleaned;
          }
        }
      } else {
        fullResponse += chunk;
        yield chunk;
      }
    }

    // Flush any remaining buffered characters if the stream was short
    if (!isPrefixChecked && prefixBuffer.length > 0) {
      const cleaned = prefixBuffer.replace(PREFIX_REGEX, "");
      if (cleaned.length > 0) {
        fullResponse += cleaned;
        yield cleaned;
      }
    }
  } catch (err: any) {
    if (hasImages && (err.message?.includes("not found") || err.status_code === 404)) {
      const notice = "⚠️ นาโอะกำลังดาวน์โหลดโมเดลสายตา (Vision Model) อยู่ในระบบค่ะ เมื่อดาวน์โหลดเสร็จแล้วจะสามารถดูรูปภาพได้ทันทีนะคะ กรุณารอสักครู่ค่ะ!";
      yield notice;
      fullResponse += notice;
      return;
    }
    throw err;
  } finally {
    // 5. If any response was generated, record in DB even if aborted partway
    if (fullResponse.trim()) {
      const cleanedResponse = sanitizeOutput(fullResponse);

      addMessage({
        channelKey: input.channelKey,
        userId: "bot",
        userName: config.BOT_NAME,
        role: "assistant",
        content: cleanedResponse || fullResponse.trim(),
        mode: input.mode,
      });

      // 6. Trigger background fact extraction for this user
      queueFactExtraction(input.userId, input.userName, input.text, cleanedResponse || fullResponse.trim());
    }
  }
}

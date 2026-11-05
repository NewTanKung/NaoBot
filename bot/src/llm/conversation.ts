import fs from "node:fs";
import path from "node:path";
import { config } from "../config.js";
import { chatStream, type ChatMessage } from "./ollama.js";
import { addMessage, getRecentMessages, getUserFacts } from "../memory/history.js";
import { queueFactExtraction } from "../memory/extractor.js";
import { globalToolRegistry } from "./tools/registry.js";

// Load persona markdown
const personaPath = path.resolve(process.cwd(), "..", "config", "persona.md");
let cachedPersona = "";
try {
  cachedPersona = fs.readFileSync(personaPath, "utf-8");
} catch {
  cachedPersona = "เธอคือผู้ช่วย AI ชื่อ นาโอ (Nao) ตอบสั้นกระชับ สุภาพ เป็นกันเอง";
}

export interface TurnInput {
  channelKey: string;
  guildId?: string;
  channelId: string;
  userId: string;
  userName: string;
  text: string;
  mode: "text" | "voice";
  modelOverride?: string;
  signal?: AbortSignal;
}

export async function* runTurn(input: TurnInput): AsyncGenerator<string, void, unknown> {
  // 1. Record user message in DB
  addMessage({
    channelKey: input.channelKey,
    userId: input.userId,
    userName: input.userName,
    role: "user",
    content: input.text,
    mode: input.mode,
  });

  // 2. Fetch recent conversation history
  const history = getRecentMessages(input.channelKey, 12);

  // 3. Fetch known user facts
  const facts = getUserFacts(input.userId);
  const factsPrompt = facts.length > 0
    ? `\n\n## สิ่งที่นาโอจำได้เกี่ยวกับคุณ ${input.userName}:\n` + facts.map((f) => `- ${f.fact}`).join("\n")
    : "";

  const timeContext = `\n\nเวลาปัจจุบัน: ${new Date().toLocaleString("th-TH", { timeZone: "Asia/Bangkok" })}`;
  const modeInstruction = input.mode === "voice"
    ? "\n\n[คำเตือนสำคัญ: ตอนนี้กำลังอยู่ในห้องสนทนาเสียง (Voice Mode)! ตอบให้สั้นกระชับ 1-3 ประโยค ห้ามใช้ markdown ห้ามมีเครื่องหมาย * หรือ # หรือรายการ bullet ห้ามมีอีโมจิเด็ดขาด!]"
    : "";

  const systemContent = cachedPersona + factsPrompt + timeContext + modeInstruction;

  const messages: ChatMessage[] = [
    { role: "system", content: systemContent },
  ];

  // Add history excluding the current message that was just added
  for (const h of history) {
    messages.push({
      role: h.role,
      content: `${h.userName ? h.userName + ": " : ""}${h.content}`,
    });
  }

  // 4. Stream response from Ollama
  let fullResponse = "";
  try {
    for await (const chunk of chatStream(messages, {
      model: input.modelOverride,
      think: false, // Turn off deep thinking for speed in both text and voice
      signal: input.signal,
    })) {
      fullResponse += chunk;
      yield chunk;
    }
  } finally {
    // 5. If any response was generated, record in DB even if aborted partway
    if (fullResponse.trim()) {
      addMessage({
        channelKey: input.channelKey,
        userId: "bot",
        userName: config.BOT_NAME,
        role: "assistant",
        content: fullResponse.trim(),
        mode: input.mode,
      });

      // 6. Trigger background fact extraction for this user
      queueFactExtraction(input.userId, input.userName, input.text, fullResponse.trim());
    }
  }
}

import { ollamaClient } from "../llm/ollama.js";
import { config } from "../config.js";
import { addUserFact, getUserFacts } from "./history.js";

interface ExtractionQueueItem {
  userId: string;
  userName: string;
  userText: string;
  botText: string;
  timestamp: number;
}

const queue: Map<string, ExtractionQueueItem[]> = new Map();
const debounceTimers: Map<string, NodeJS.Timeout> = new Map();

/**
 * Queue a user conversation turn for background fact extraction.
 * Debounced by 30 seconds so consecutive messages are analyzed together.
 */
export function queueFactExtraction(
  userId: string,
  userName: string,
  userText: string,
  botText: string
): void {
  // Don't extract for bot itself or anonymous
  if (userId === "bot" || !userId) return;

  const items = queue.get(userId) || [];
  items.push({ userId, userName, userText, botText, timestamp: Date.now() });
  queue.set(userId, items);

  const existingTimer = debounceTimers.get(userId);
  if (existingTimer) {
    clearTimeout(existingTimer);
  }

  debounceTimers.set(
    userId,
    setTimeout(() => {
      processUserQueue(userId, userName).catch((err) =>
        console.error(`[MemoryExtractor] Error processing facts for user ${userId}:`, err)
      );
    }, 30_000)
  );
}

async function processUserQueue(userId: string, userName: string) {
  const items = queue.get(userId);
  if (!items || items.length === 0) return;
  queue.delete(userId);

  const conversationSnippet = items
    .map((item) => `${userName}: ${item.userText}\nนาโอะ: ${item.botText}`)
    .join("\n\n");

  const existingFacts = getUserFacts(userId).map((f) => f.fact);

  const prompt = `
คุณคือระบบสกัดข้อเท็จจริงระยะยาวเกี่ยวกับผู้ใช้ (User Fact Extractor)
บทสนทนาล่าสุด:
"""
${conversationSnippet}
"""

ข้อเท็จจริงที่บันทึกไว้อยู่แล้วของผู้ใช้คนนี้:
${existingFacts.length > 0 ? existingFacts.map((f) => "- " + f).join("\n") : "(ยังไม่มี)"}

คำสั่ง:
จงสกัดข้อเท็จจริงใหม่ที่สำคัญถาวรเกี่ยวกับ ${userName} เช่น:
- ชื่อเล่น, อายุ, อาชีพ, งานอดิเรก
- สิ่งที่ชอบหรือไม่ชอบ (กาแฟ, อาหาร, ภาษาโปรแกรม ฯลฯ)
- ข้อมูลส่วนตัวที่มีประโยชน์ในการสนทนาครั้งถัดไป

กฎ:
1. อย่าสกัดเรื่องชั่วคราว เช่น "วันนี้กำลังกินข้าว" หรือ "ตอนนี้ง่วง"
2. อย่าสกัดสิ่งที่บันทึกไว้อยู่แล้ว
3. ถ้าไม่มีข้อเท็จจริงใหม่ ตอบ []
4. ตอบในรูปแบบ JSON Array ของ String เท่านั้น ตัวอย่างเช่น: ["ชื่อเล่น บอส", "ชอบกาแฟดำไม่ใส่น้ำตาล"]
`;

  try {
    const res = await (ollamaClient.chat as any)({
      model: config.OLLAMA_MODEL,
      messages: [{ role: "user", content: prompt }],
      format: "json",
      think: false,
      options: { temperature: 0.1, num_predict: 256 },
    });

    const outputText = res.message?.content?.trim();
    if (!outputText) return;

    let parsed: any;
    try {
      parsed = JSON.parse(outputText);
    } catch {
      return;
    }

    let factsToAdd: string[] = [];
    if (Array.isArray(parsed)) {
      factsToAdd = parsed;
    } else if (parsed && Array.isArray(parsed.facts)) {
      factsToAdd = parsed.facts;
    }

    for (const fact of factsToAdd) {
      if (typeof fact === "string" && fact.trim().length > 3) {
        const clean = fact.trim();
        if (!existingFacts.includes(clean)) {
          console.log(`[MemoryExtractor] New fact saved for ${userName} (${userId}): "${clean}"`);
          addUserFact(userId, clean);
        }
      }
    }
  } catch (err) {
    console.warn(`[MemoryExtractor] Failed to extract facts:`, err);
  }
}

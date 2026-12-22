interface BotIdentity {
  name: string;
  model: string;
}

/** Answer only direct identity questions; questions about users or other models go to the LLM. */
export function getSelfKnowledgeReply(text: string, identity: BotIdentity): string | undefined {
  const normalized = text.trim()
    .replace(/[?？!！.。]+$/g, "")
    .replace(/\s*(ครับ|ค่ะ|คะ|นะครับ|นะคะ|หน่อย|ที)\s*$/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (/^(?:(?:เธอ|หนู|บอท|นาโอะ|นาโอ)\s*)?(?:ชื่ออะไร|ชื่อว่าอะไร|มีชื่อว่าอะไร)$/.test(normalized)
    || /^(?:what(?:'s| is) your name|who are you)$/i.test(normalized)) {
    return `หนูชื่อ${identity.name}ค่ะ`;
  }
  if (/^(?:ตอนนี้\s*)?(?:(?:เธอ|หนู|บอท|นาโอะ|นาโอ)\s*)?(?:(?:รัน|ทำงาน)\s*(?:ด้วย|บน)?\s*|ใช้\s*)?(?:โมเดล|model)\s*(?:อะไร|ไหน|ตัวไหน|ชื่ออะไร)(?:\s*อยู่)?$/.test(normalized)
    || /^what model (?:are you (?:using|running)|do you use)\s*$/i.test(normalized)) {
    return `ตอนนี้ตั้งไว้เป็นโมเดล ${identity.model} ค่ะ`;
  }
}

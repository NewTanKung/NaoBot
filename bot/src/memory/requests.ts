import type { MemoryContext } from "./context.js";
import { assertCurrentMemory, requestMemoryClear } from "./store.js";
import { clearMemories, getProfile, listMemories, noteCandidate, pendingQuestion, preferredName, removeMemory,
  resolvePending, saveMemory, setAutoMemory, editMemory, invalidateMemoryWork } from "./store.js";

export function handleMemoryRequest(ctx: MemoryContext): { handled: boolean; reply?: string } {
  assertCurrentMemory(ctx);
  const text = ctx.sourceText.trim().replace(/[?？!！]+$/g, "").replace(/\s*(นะครับ|นะคะ|ครับ|ค่ะ|คะ)\s*$/g, "").trim();
  if (/^(?:ผม|ฉัน|หนู|เรา|ชั้น)(?:ชื่ออะไร|ชื่อว่าอะไร|คือใคร)$|^(?:จำ|รู้)(?:ชื่อผม|ชื่อฉัน|ได้ไหมว่าผมชื่ออะไร)/.test(text)) {
    const name = preferredName(ctx);
    const custom = listMemories(ctx).some((m) => m.key === "preferred_name");
    return { handled: true, reply: custom ? `คุณขอให้หนูเรียกว่า ${name} ค่ะ` : `ชื่อที่แสดงใน Discord ของคุณคือ ${name} ค่ะ ยังไม่ได้กำหนดชื่อที่อยากให้หนูเรียก` };
  }
  if (/^(ยืนยันความจำ|ยืนยันการเปลี่ยนความจำ|ยกเลิกความจำ)$/.test(text)) {
    const accept = text.startsWith("ยืนยัน");
    return { handled: true, reply: resolvePending(ctx, accept) ? (accept ? "อัปเดตความจำแล้วค่ะ" : "ยกเลิกการเปลี่ยนความจำแล้วค่ะ") : "ไม่มีรายการเปลี่ยนความจำที่รอยืนยันในห้องนี้ค่ะ" };
  }
  if (/^(?:ปิด|หยุด|ไม่ต้อง)จำอัตโนมัติ/.test(text)) { setAutoMemory(ctx, false); return { handled: true, reply: "ปิดการจำอัตโนมัติในพื้นที่นี้แล้วค่ะ ยังสั่งให้จำโดยตรงได้" }; }
  if (/^เปิดจำอัตโนมัติ/.test(text)) { setAutoMemory(ctx, true); return { handled: true, reply: "เปิดการจำอัตโนมัติในพื้นที่นี้แล้วค่ะ" }; }
  if (/^(?:(?:ลืม|ล้าง)(?:ความจำ|เรื่องเกี่ยวกับผม|เรื่องเกี่ยวกับฉัน)ทั้งหมด|ยืนยันล้างความจำ)$/.test(text)) {
    const status = requestMemoryClear(ctx);
    return { handled: true, reply: status === "cleared" ? "ล้างความจำของคุณในพื้นที่นี้แล้ว" : "ยังไม่ได้ล้างความจำ หากต้องการล้างทั้งหมด ให้ตอบ ยืนยันล้างความจำ ภายใน 10 นาทีในห้องนี้" };
  }
  const forget = text.match(/^(?:ลืมเรื่อง|อย่าจำเรื่อง|ไม่ต้องจำเรื่อง|ลบความจำเรื่อง)\s*(.+)$/);
  if (forget) {
    invalidateMemoryWork(ctx);
    const matches = listMemories(ctx).filter((m) => m.value.includes(forget[1]) || (forget[1] === "ชื่อ" && m.key === "preferred_name"));
    if (matches.length === 1) { removeMemory(ctx, matches[0].id); return { handled: true, reply: "ลืมเรื่องนี้แล้วค่ะ" }; }
    return { handled: true, reply: matches.length ? "พบหลายรายการค่ะ เลือก ID จาก /memory view แล้วใช้ /memory forget ได้เลย" : "ไม่พบความจำเรื่องนี้ในพื้นที่นี้ค่ะ" };
  }
  if (/^(?:จำอะไรเกี่ยวกับ|จำเรื่องอะไรของ)(?:ผม|ฉัน|เรา)/.test(text)) return { handled: true, reply: "ดูความจำของคุณแบบส่วนตัวด้วย /memory view ได้เลยค่ะ" };
  const replace = text.match(/^เปลี่ยนข้อมูลเดิมจาก\s*(.+?)\s*เป็น\s*(.+)$/);
  if (replace) {
    const old = listMemories(ctx).filter((m) => m.value === replace[1]);
    if (old.length !== 1) return { handled: true, reply: "ยังระบุรายการเดิมไม่ได้ค่ะ ใช้ /memory edit พร้อม ID และข้อความใหม่ได้เลย" };
    editMemory(ctx, old[0].id, replace[2]);
    return { handled: true, reply: "แก้ความจำรายการเดิมแล้วค่ะ" };
  }
  if (/^เปลี่ยนข้อมูลเดิมเป็น/.test(text)) return { handled: true, reply: "ต้องการแก้รายการไหนคะ ดู ID ด้วย /memory view แล้วใช้ /memory edit ได้เลย" };
  const explicit = text.match(/^(?:จำไว้(?:นะ)?(?:ว่า)?|ช่วยจำ(?:ไว้)?(?:ว่า)?|บันทึกความจำ(?:ว่า)?)\s*(.+)$/);
  const payload = explicit?.[1] ?? text;
  const candidate = noteCandidate(payload);
  const directName = candidate.key === "preferred_name";
  if (explicit || directName && (getProfile(ctx).autoEnabled || /^เรียก|^เปลี่ยนชื่อ/.test(text))) {
    const correction = /^เรียก|^เปลี่ยนชื่อ/.test(payload);
    const result = saveMemory(ctx, candidate, { replace: correction });
    return { handled: true, reply: result === "pending" ? pendingQuestion(ctx)! : result === "unchanged" ? "หนูจำเรื่องนี้ไว้อยู่แล้วค่ะ" : directName ? `ได้เลยค่ะ จะเรียกคุณว่า ${candidate.value}` : "บันทึกความจำเรื่องนี้แล้วค่ะ" };
  }
  return { handled: false };
}

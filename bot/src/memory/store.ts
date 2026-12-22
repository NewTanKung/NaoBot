import { z } from "zod";
import { createHash } from "node:crypto";
import { db } from "./db.js";
import type { MemoryContext } from "./context.js";

export const candidateSchema = z.object({
  category: z.enum(["profile", "preference", "response", "project"]),
  key: z.string().trim().min(1).max(120),
  value: z.string().trim().min(1).max(500),
  evidence: z.string().trim().min(1).max(2000),
}).strict();
export type MemoryCandidate = z.infer<typeof candidateSchema>;
export interface MemoryEntry {
  id: number; category: MemoryCandidate["category"]; key: string; value: string;
  sourceId: string; sourceText: string; createdAt: number; updatedAt: number;
}
interface Profile { displayName: string; autoEnabled: number; generation: number }
const sensitive = /รหัสผ่าน|พาสเวิร์ด|password|secret|api[ _-]?key|token|โทเคน|บัตรเครดิต|บัญชีธนาคาร|เลขบัตร|เลขประจำตัว|เบอร์โทร|ที่อยู่บ้าน|สุขภาพ|โรคประจำตัว|แพ้ยา|แพ้อาหาร|ผลเลือด|การรักษา|วินิจฉัย|เงินเดือน|รายได้|หนี้สิน|gh[pousr]_[A-Za-z0-9]|sk-[A-Za-z0-9]{12}|\b\d{10,16}\b/i;
export function assertSafeMemory(text: string): void {
  if (sensitive.test(text) || /เลขบัญชี|ยอดเงิน|วันเดือนปีเกิด|หนังสือเดินทาง|ประวัติการแพทย์|ผลตรวจ|(?:ผม|ฉัน|หนู|เรา).{0,15}(?:แพ้|ป่วย|กินยา|ทานยา)/.test(text)) throw new Error("รุ่นนี้ไม่เก็บความลับ ข้อมูลการเงิน สุขภาพ หรือข้อมูลส่วนตัวอ่อนไหวเป็นความจำค่ะ");
}
function owner(ctx: MemoryContext): void {
  if (!ctx || typeof ctx !== "object" || !ctx.userId || !ctx.scope || !ctx.sourceId
    || !(ctx.scope.startsWith("guild:") || ctx.scope === `dm:${ctx.userId}`)) throw new Error("MemoryContext is required");
}
export function touchProfile(ctx: MemoryContext): Profile {
  owner(ctx);
  db.prepare(`INSERT INTO memory_profiles(scope,user_id,display_name,updated_at) VALUES(?,?,?,?)
    ON CONFLICT(scope,user_id) DO UPDATE SET display_name=excluded.display_name,updated_at=excluded.updated_at`)
    .run(ctx.scope, ctx.userId, ctx.displayName, Date.now());
  return getProfile(ctx);
}
export function getProfile(ctx: MemoryContext): Profile {
  owner(ctx);
  return (db.prepare("SELECT display_name AS displayName,auto_enabled AS autoEnabled,generation FROM memory_profiles WHERE scope=? AND user_id=?")
    .get(ctx.scope, ctx.userId) as unknown as Profile) ?? { displayName: ctx.displayName, autoEnabled: 1, generation: 0 };
}
export function listMemories(ctx: MemoryContext): MemoryEntry[] {
  owner(ctx);
  return db.prepare(`SELECT id,category,memory_key AS key,value,source_id AS sourceId,source_text AS sourceText,
    created_at AS createdAt,updated_at AS updatedAt FROM memory_entries WHERE scope=? AND user_id=? ORDER BY updated_at DESC,id DESC`)
    .all(ctx.scope, ctx.userId) as unknown as MemoryEntry[];
}
function invalidate(ctx: MemoryContext): void {
  db.prepare("UPDATE memory_profiles SET generation=generation+1 WHERE scope=? AND user_id=?").run(ctx.scope, ctx.userId);
  db.prepare("DELETE FROM memory_pending WHERE scope=? AND user_id=?").run(ctx.scope, ctx.userId);
  db.prepare("DELETE FROM memory_clear_pending WHERE scope=? AND user_id=?").run(ctx.scope, ctx.userId);
  ctx.generation = getProfile(ctx).generation;
}
export class MemoryRejectedError extends Error { readonly outcome = "rejected"; }
export function assertCurrentMemory(ctx: MemoryContext): void {
  owner(ctx);
  if (ctx.generation === undefined || ctx.generation !== getProfile(ctx).generation)
    throw new MemoryRejectedError("Memory changed since this turn began; send a new request");
}
export function requestMemoryClear(ctx: MemoryContext): "confirmation_required" | "cleared" {
  assertCurrentMemory(ctx);
  const text = ctx.sourceText.trim().replace(/(?:นะครับ|นะคะ|ครับ|ค่ะ|คะ)\s*$/, "").trim();
  if (/^(?:ยืนยันล้างความจำ|confirm clear memory)[.!！]*$/i.test(text)) {
    const pending = db.prepare("SELECT source_id,generation FROM memory_clear_pending WHERE scope=? AND user_id=? AND channel_key=? AND expires_at>?").get(ctx.scope,ctx.userId,ctx.channelKey,Date.now()) as any;
    if (!pending || pending.source_id === ctx.sourceId || pending.generation !== getProfile(ctx).generation)
      throw new MemoryRejectedError("No matching clear confirmation; request clear again");
    clearMemories(ctx);
    return "cleared";
  }
  if (!/^(?:(?:ลืม|ล้าง)(?:ความจำ|เรื่องเกี่ยวกับผม|เรื่องเกี่ยวกับฉัน)ทั้งหมด|clear (?:all )?(?:my )?memor(?:y|ies))[.!！]*$/i.test(text))
    throw new MemoryRejectedError("Clear requires an explicit user request");
  touchProfile(ctx);
  db.prepare(`INSERT INTO memory_clear_pending(scope,user_id,channel_key,source_id,generation,expires_at) VALUES(?,?,?,?,?,?)
    ON CONFLICT(scope,user_id,channel_key) DO UPDATE SET source_id=excluded.source_id,generation=excluded.generation,expires_at=excluded.expires_at`)
    .run(ctx.scope,ctx.userId,ctx.channelKey,ctx.sourceId,getProfile(ctx).generation,Date.now()+600000);
  return "confirmation_required";
}
export function invalidateMemoryWork(ctx: MemoryContext): void { touchProfile(ctx); invalidate(ctx); }
export function preferredName(ctx: MemoryContext): string {
  return listMemories(ctx).find((m) => m.category === "profile" && m.key === "preferred_name")?.value || getProfile(ctx).displayName;
}
export function saveMemory(ctx: MemoryContext, raw: unknown, options: { replace?: boolean; expectedGeneration?: number; automatic?: boolean } = {}): "saved" | "unchanged" | "pending" | "stale" {
  owner(ctx);
  const candidate = candidateSchema.parse(raw);
  if (candidate.key === "preferred_name" && candidate.category !== "profile") throw new Error("Invalid profile memory category");
  assertSafeMemory(candidate.value);
  assertSafeMemory(candidate.evidence);
  if (!ctx.sourceText.includes(candidate.evidence)) throw new Error("ความจำต้องมีหลักฐานจากข้อความต้นทางของผู้ใช้");
  touchProfile(ctx);
  if (options.expectedGeneration !== undefined && getProfile(ctx).generation !== options.expectedGeneration) return "stale";
  const entries = listMemories(ctx);
  const old = entries.find((m) => m.key === candidate.key);
  if (old?.value === candidate.value || entries.some((m) => m.value.normalize("NFKC").trim() === candidate.value.normalize("NFKC").trim())) return "unchanged";
  if (old && !options.replace) {
    db.prepare(`INSERT INTO memory_pending(scope,user_id,channel_key,candidate,source_id,source_text,generation,expires_at)
      VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(scope,user_id,channel_key) DO UPDATE SET candidate=excluded.candidate,
      source_id=excluded.source_id,source_text=excluded.source_text,generation=excluded.generation,expires_at=excluded.expires_at`)
      .run(ctx.scope, ctx.userId, ctx.channelKey, JSON.stringify(candidate), ctx.sourceId, ctx.sourceText, getProfile(ctx).generation, Date.now() + 600_000);
    return "pending";
  }
  if (!options.automatic) invalidate(ctx);
  const now = Date.now();
  db.prepare(`INSERT INTO memory_entries(scope,user_id,category,memory_key,value,source_id,source_text,model,created_at,updated_at)
    VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(scope,user_id,memory_key) DO UPDATE SET category=excluded.category,value=excluded.value,
    source_id=excluded.source_id,source_text=excluded.source_text,model=excluded.model,updated_at=excluded.updated_at`)
    .run(ctx.scope, ctx.userId, candidate.category, candidate.key, candidate.value, ctx.sourceId, candidate.evidence, ctx.model, now, now);
  return "saved";
}
export function pendingMemory(ctx: MemoryContext): { candidate: MemoryCandidate; sourceId: string; sourceText: string; generation: number } | undefined {
  owner(ctx);
  const row = db.prepare(`SELECT candidate,source_id AS sourceId,source_text AS sourceText,generation FROM memory_pending
    WHERE scope=? AND user_id=? AND channel_key=? AND expires_at>?`).get(ctx.scope, ctx.userId, ctx.channelKey, Date.now()) as any;
  return row && row.generation === getProfile(ctx).generation ? { ...row, candidate: candidateSchema.parse(JSON.parse(row.candidate)) } : undefined;
}
export function pendingQuestion(ctx: MemoryContext): string | undefined {
  const pending = pendingMemory(ctx);
  if (!pending) return;
  const old = listMemories(ctx).find((m) => m.key === pending.candidate.key);
  return `หนูจำไว้ว่า “${old?.value ?? "ข้อมูลเดิม"}” แต่ข้อมูลใหม่คือ “${pending.candidate.value}” ต้องการอัปเดตไหมคะ? ตอบ “ยืนยันความจำ” หรือ “ยกเลิกความจำ” ได้ค่ะ`;
}
export function resolvePending(ctx: MemoryContext, accept: boolean): boolean {
  const pending = pendingMemory(ctx);
  if (!pending) {
    if (!accept) return Number(db.prepare("DELETE FROM memory_clear_pending WHERE scope=? AND user_id=? AND channel_key=?").run(ctx.scope,ctx.userId,ctx.channelKey).changes) > 0;
    return false;
  }
  if (accept) saveMemory({ ...ctx, sourceId: pending.sourceId, sourceText: pending.sourceText }, pending.candidate, { replace: true, expectedGeneration: pending.generation });
  else invalidate(ctx);
  return true;
}
export function removeMemory(ctx: MemoryContext, id: number): boolean {
  touchProfile(ctx);
  invalidate(ctx);
  return Number(db.prepare("DELETE FROM memory_entries WHERE scope=? AND user_id=? AND id=?").run(ctx.scope, ctx.userId, id).changes) > 0;
}
export function clearMemories(ctx: MemoryContext): void {
  touchProfile(ctx); invalidate(ctx);
  db.prepare("DELETE FROM memory_entries WHERE scope=? AND user_id=?").run(ctx.scope, ctx.userId);
}
export function setAutoMemory(ctx: MemoryContext, enabled: boolean): void {
  touchProfile(ctx); invalidate(ctx);
  db.prepare("UPDATE memory_profiles SET auto_enabled=? WHERE scope=? AND user_id=?").run(enabled ? 1 : 0, ctx.scope, ctx.userId);
}
export function editMemory(ctx: MemoryContext, id: number, value: string): boolean {
  const old = listMemories(ctx).find((m) => m.id === id);
  if (!old) return false;
  invalidateMemoryWork(ctx);
  saveMemory(ctx, { category: old.category, key: old.key, value, evidence: value }, { replace: true });
  return true;
}
export function noteCandidate(text: string): MemoryCandidate {
  const name = text.match(/^(?:เรียก(?:ผม|ฉัน|หนู|เรา|ชั้น|เค้า)(?:ว่า|เป็น)|(?:ผม|ฉัน|หนู|เรา|ชั้น)(?:ชื่อเล่น|ชื่อ)(?:ว่า)?|เปลี่ยนชื่อ(?:เรียก)?(?:เป็น|ว่า))\s*(.{1,60})$/);
  if (name && !/อะไร|ไหม|มั้ย|หรือ|[?？]/.test(name[1])) {
    return { category: "profile", key: "preferred_name", value: name[1].replace(/(?:นะครับ|นะคะ|ครับ|ค่ะ|คะ|นะ)$/g, "").trim(), evidence: text };
  }
  if (/(?:ตอบ|อธิบาย|คุย).*(?:สั้น|กระชับ|ละเอียด|ภาษาไทย|ภาษาอังกฤษ|เป็นกันเอง|ทางการ)|(?:ชอบ|อยากให้).*(?:คำตอบ|รูปแบบการตอบ)/.test(text)) {
    const slot = /ภาษาไทย|ภาษาอังกฤษ/.test(text) ? "language" : /สั้น|กระชับ|ละเอียด/.test(text) ? "length" : "tone";
    return { category: "response", key: `response:${slot}`, value: text, evidence: text };
  }
  const project = text.match(/โปรเจกต์\s*([^\s]+)\s+(เป้าหมายคือ|ทำเสร็จแล้ว|ทำต่อคือ|ขั้นต่อไปคือ)\s*(.+)/);
  if (project) {
    const slot = project[2] === "เป้าหมายคือ" ? "goal" : project[2] === "ทำเสร็จแล้ว" ? "progress" : "next_step";
    return { category: "project", key: `project:${project[1].toLowerCase()}:${slot}`, value: text, evidence: text };
  }
  return { category: /โปรเจกต์|project|งาน|เป้าหมาย|ทำต่อ|เสร็จแล้ว/i.test(text) ? "project" : "preference",
    key: `note:${createHash("sha256").update(text.normalize("NFKC").trim()).digest("hex").slice(0, 32)}`, value: text, evidence: text };
}
export function legacyMemories(ctx: MemoryContext): Array<{ id: number; fact: string }> {
  owner(ctx);
  return db.prepare("SELECT id,fact FROM user_facts WHERE user_id=? ORDER BY id").all(ctx.userId) as any;
}
export function importLegacyMemory(ctx: MemoryContext, id: number): boolean {
  const row = legacyMemories(ctx).find((m) => m.id === id);
  if (!row) return false;
  const candidate = noteCandidate(row.fact);
  saveMemory({ ...ctx, sourceText: row.fact }, candidate);
  return true;
}
export function relevantMemories(ctx: MemoryContext, text: string): MemoryEntry[] {
  const segments = (value: string) => new Set([...new Intl.Segmenter("th", { granularity: "word" }).segment(value.toLowerCase())]
    .filter((part) => part.isWordLike && part.segment.length > 1).map((part) => part.segment));
  const words = segments(text);
  return listMemories(ctx).map((memory) => ({ memory, score: memory.category === "profile" || memory.category === "response" ? 100 :
    [...segments(memory.value + " " + memory.key)].filter((word) => words.has(word)).length }))
    .filter((item) => item.score > 0).sort((a, b) => b.score - a.score || b.memory.updatedAt - a.memory.updatedAt).slice(0, 20).map((item) => item.memory);
}

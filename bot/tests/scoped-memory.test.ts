import { describe, expect, it } from "vitest";
import { memoryContext, conversationKey, discordDisplayName } from "../src/memory/context.js";
import { candidateSchema, clearMemories, editMemory, getProfile, importLegacyMemory, legacyMemories, listMemories,
  noteCandidate, pendingQuestion, preferredName, relevantMemories, removeMemory, saveMemory, touchProfile } from "../src/memory/store.js";
import { handleMemoryRequest } from "../src/memory/requests.js";
import { db } from "../src/memory/db.js";

const context = (userId: string, text: string, guildId?: string) => memoryContext({ userId, userName: "SameName", text, guildId, channelId: "room" }, "chosen-model", `test:${text}`);
function say(ctx: ReturnType<typeof context>, text: string) { const next = { ...ctx, generation: getProfile(ctx).generation, sourceText: text, sourceId: `test:${text}` }; touchProfile(next); return handleMemoryRequest(next); }

describe("Scoped identity and memory", () => {
  it("separates identical display names and isolates the same account across two guilds and DM", () => {
    const a = context("scope-a", "เรียกผมว่าบอส", "one");
    const b = context("scope-b", "เรียกผมว่าเบส", "one");
    const other = context("scope-a", "", "two");
    const dm = context("scope-a", "");
    say(a, a.sourceText); say(b, b.sourceText); touchProfile(other); touchProfile(dm);
    expect(preferredName(a)).toBe("บอส"); expect(preferredName(b)).toBe("เบส");
    expect(listMemories(other)).toEqual([]); expect(listMemories(dm)).toEqual([]);
    const id = listMemories(a)[0].id;
    expect(removeMemory(b, id)).toBe(false); expect(editMemory(other, id, "wrong")).toBe(false);
    clearMemories(dm); expect(preferredName(a)).toBe("บอส");
  });
  it("refreshes Discord names while preserving an explicit preferred name", () => {
    const ctx = context("rename", "เรียกผมว่าบอส", "g"); say(ctx, ctx.sourceText);
    touchProfile({ ...ctx, displayName: "New Discord Name" });
    expect(getProfile(ctx).displayName).toBe("New Discord Name"); expect(preferredName(ctx)).toBe("บอส");
    say(ctx, "ลืมเรื่องชื่อ");
    expect(preferredName(ctx)).toBe("SameName");
  });
  it("uses nickname/display-name consistently and normalizes slash-command DM history", () => {
    expect(discordDisplayName({ displayName: "global", username: "login" }, { nick: "server" })).toBe("server");
    expect(discordDisplayName({ displayName: "global", username: "login" }, { displayName: "cached server" })).toBe("cached server");
    expect(conversationKey(null, "channel-a", "user")).toBe(conversationKey(undefined, "channel-b", "user"));
    expect(conversationKey("g", "c", "user")).toBe("g:c");
  });
  it("confirms an ambiguous conflicting name but applies explicit corrections immediately", () => {
    const ctx = context("conflicts", "", "g");
    say(ctx, "เรียกผมว่าบอส");
    expect(say(ctx, "ผมชื่อเบส").reply).toContain("ต้องการอัปเดต");
    expect(preferredName(ctx)).toBe("บอส");
    expect(say(ctx, "ยืนยันความจำ").reply).toContain("อัปเดต"); expect(preferredName(ctx)).toBe("เบส");
    say(ctx, "เรียกผมว่าอาร์ต"); expect(preferredName(ctx)).toBe("อาร์ต");
    expect(listMemories(ctx)).toHaveLength(1);
    expect(say(ctx, "ฉันชื่ออะไรครับ?").reply).toContain("อาร์ต");
  });
  it("does not confirm another person's or another channel's pending update", () => {
    const a = context("pending-a", "", "g"); say(a, "เรียกผมว่าบอส"); say(a, "ผมชื่อเบส");
    expect(pendingQuestion({ ...a, channelKey: "g:other" })).toBeUndefined();
    expect(say(context("pending-b", "", "g"), "ยืนยันความจำ").reply).toContain("ไม่มีรายการ");
    expect(preferredName(a)).toBe("บอส");
  });
  it("keeps explicit saving enabled after opting out of automatic memory", () => {
    const ctx = context("opt-out", "", "g");
    say(ctx, "ปิดจำอัตโนมัติ"); expect(getProfile(ctx).autoEnabled).toBe(0);
    say(ctx, "จำไว้ว่าผมชอบชา"); expect(listMemories(ctx)[0].value).toBe("ผมชอบชา");
    const before = listMemories(ctx).length; say(ctx, "ผมชื่อบอส"); expect(listMemories(ctx)).toHaveLength(before);
    say(ctx, "เรียกผมว่าบอส"); expect(preferredName(ctx)).toBe("บอส");
  });
  it("retains original provenance, deduplicates notes, validates evidence and rejects sensitive data", () => {
    const ctx = context("source", "ผมชอบชา", "g");
    saveMemory(ctx, noteCandidate(ctx.sourceText)); saveMemory(ctx, noteCandidate(ctx.sourceText));
    expect(listMemories(ctx)).toHaveLength(1);
    expect(listMemories(ctx)[0]).toMatchObject({ sourceId: ctx.sourceId, sourceText: ctx.sourceText });
    expect(() => saveMemory(ctx, { category: "project", key: "fake", value: "fake", evidence: "not in source" })).toThrow();
    expect(() => candidateSchema.parse({ category: "bad", key: "x", value: "x", evidence: "x" })).toThrow();
    expect(() => saveMemory({ ...ctx, sourceText: "password: secret" }, noteCandidate("password: secret"))).toThrow("ไม่เก็บความลับ");
  });
  it("keeps legacy entries quarantined and imports only an owner's chosen row into the current scope", () => {
    db.prepare("INSERT INTO user_facts(user_id,fact,created_at,updated_at) VALUES(?,?,?,?)").run("legacy-owner", "ชอบชา", 1, 1);
    const ctx = context("legacy-owner", "", "g"); const other = context("not-owner", "", "g");
    const legacy = legacyMemories(ctx)[0];
    expect(listMemories(ctx)).toEqual([]); expect(relevantMemories(ctx, "ชา")).toEqual([]);
    expect(importLegacyMemory(other, legacy.id)).toBe(false);
    expect(importLegacyMemory(ctx, legacy.id)).toBe(true);
    expect(listMemories(ctx)[0].value).toBe("ชอบชา");
    expect(legacyMemories(ctx)).toHaveLength(1);
    expect(listMemories(context("legacy-owner", "", "another"))).toEqual([]);
  });
  it("bounds relevant memory and omits unrelated project details", () => {
    const ctx = context("retrieval", "", "g");
    for (let i = 0; i < 25; i++) {
      const text = `โปรเจกต์ NaoBot งานที่ ${i}`;
      saveMemory({ ...ctx, sourceText: text }, { category: "project", key: `project:${i}`, value: text, evidence: text });
    }
    expect(relevantMemories(ctx, "NaoBot")).toHaveLength(20);
    expect(relevantMemories(ctx, "อาหารเย็นกินอะไร")).toEqual([]);
  });
  it("keeps communication preferences relevant and asks before changing project progress", () => {
    const ctx = context("work-progress", "", "g");
    say(ctx, "จำไว้ว่าผมชอบให้ตอบสั้น");
    expect(relevantMemories(ctx, "อธิบายโค้ด")[0].category).toBe("response");
    say(ctx, "จำไว้ว่าผมกำลังทำโปรเจกต์ NaoBot ทำเสร็จแล้ว ส่วนชื่อผู้ใช้");
    const updated = say(ctx, "จำไว้ว่าผมกำลังทำโปรเจกต์ NaoBot ทำเสร็จแล้ว ส่วนความจำ");
    expect(updated.reply).toContain("ต้องการอัปเดต");
    expect(listMemories(ctx).filter((m) => m.key === "project:naobot:progress")).toHaveLength(1);
    say(ctx, "ยืนยันความจำ");
    expect(listMemories(ctx).find((m) => m.key === "project:naobot:progress")!.value).toContain("ส่วนความจำ");
  });
});

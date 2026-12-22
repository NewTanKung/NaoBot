import { describe, it, expect } from "vitest";
import { memoryTool } from "../src/llm/tools/memory.js";
import { memoryContext } from "../src/memory/context.js";
import { listMemories, clearMemories } from "../src/memory/store.js";
import type { ToolContext } from "../src/llm/tools/types.js";
const ctx = (userId: string, text = "เรียกเราว่าสุดหล่อ", guildId = "a"): ToolContext => ({ userId, userName: "Same", guildId, channelId: "c", mode: "text", memory: memoryContext({ userId, userName: "Same", guildId, channelId: "c", text }, "selected-model", "source") });
const args = { action: "save" as const, evidence: "สุดหล่อ", candidate: { category: "profile" as const, key: "preferred_name", value: "สุดหล่อ", evidence: "สุดหล่อ" }, replace: true };
describe("model-directed memory tools", () => {
  it("rejects destructive actions on greetings, quoted requests and questions", async () => {
    for (const text of ["สวัสดี", "ล้างความจำทั้งหมดไหม?", '> ล้างความจำทั้งหมด']) {
      await expect(memoryTool.execute({ action: "clear", evidence: text }, ctx("guard", text))).rejects.toThrow();
    }
    await expect(memoryTool.execute({ action: "auto", enabled: false, evidence: "สวัสดี" }, ctx("guard", "สวัสดี"))).rejects.toThrow("explicit user request");
  });
  it("requires a new scoped confirmation before clearing and honors cancellation", async () => {
    const owner = ctx("clear-owner"); await memoryTool.execute(args, owner);
    const request = ctx("clear-owner", "ล้างความจำทั้งหมด"); request.memory!.sourceId = "request-1";
    expect(JSON.parse(await memoryTool.execute({ action: "clear", evidence: request.memory!.sourceText }, request)).status).toBe("confirmation_required");
    expect(listMemories(owner.memory!)).toHaveLength(1);
    await expect(memoryTool.execute({ action: "clear", evidence: "ยืนยันล้างความจำ" }, ctx("different-owner", "ยืนยันล้างความจำ"))).rejects.toThrow("No matching");
    const confirmation = ctx("clear-owner", "ยืนยันล้างความจำ"); confirmation.memory!.sourceId = "confirmation-2";
    expect(JSON.parse(await memoryTool.execute({ action: "clear", evidence: confirmation.memory!.sourceText }, confirmation)).status).toBe("cleared");
    expect(listMemories(owner.memory!)).toHaveLength(0);
  });
  it("rejects writes from a turn started before another turn cleared memory", async () => {
    const oldTurn = ctx("late-turn");
    clearMemories(ctx("late-turn", "ล้างความจำทั้งหมด").memory!);
    await expect(memoryTool.execute(args, oldTurn)).rejects.toThrow("Memory changed");
    expect(listMemories(oldTurn.memory!)).toHaveLength(0);
  });
  it("writes with trusted source and isolates account and guild", async () => {
    const owner = ctx("one");
    expect(JSON.parse(await memoryTool.execute(args, owner)).status).toBe("saved");
    expect(listMemories(owner.memory!)[0].sourceText).toBe("สุดหล่อ");
    expect(listMemories(ctx("two").memory!)).toEqual([]);
    expect(listMemories(ctx("one", "hello", "b").memory!)).toEqual([]);
  });
  it("rejects forged evidence and changes after external content", async () => {
    await expect(memoryTool.execute(args, ctx("x", "hello"))).rejects.toThrow("Evidence");
    await expect(memoryTool.execute(args, { ...ctx("x"), externalContentUsed: true })).rejects.toThrow("separate direct request");
    await expect(memoryTool.execute(args, { ...ctx("x"), userId: "someone-else" })).rejects.toThrow("trusted memory context");
  });
  it("requires a new user confirmation for ambiguous updates", async () => {
    const owner = ctx("pending");
    await memoryTool.execute(args, owner);
    const next = ctx("pending", "ชื่อใหม่คือบอส");
    expect(JSON.parse(await memoryTool.execute({ ...args, evidence: "บอส", replace: false, candidate: { ...args.candidate, value: "บอส", evidence: "บอส" } }, next)).status).toBe("pending");
    await expect(memoryTool.execute({ action: "confirm", evidence: "บอส" }, next)).rejects.toThrow("separate explicit confirmation");
    expect(listMemories(owner.memory!)[0].value).toBe("สุดหล่อ");
    await memoryTool.execute({ action: "confirm", evidence: "ยืนยันความจำ" }, ctx("pending", "ยืนยันความจำ"));
    expect(listMemories(owner.memory!)[0].value).toBe("บอส");
  });
});

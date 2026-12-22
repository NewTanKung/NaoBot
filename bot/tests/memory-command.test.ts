import { describe, expect, it } from "vitest";
import { vi } from "vitest";
import { memoryCommand } from "../src/discord/commands/memory.js";
import { memoryContext } from "../src/memory/context.js";
import { getProfile, listMemories } from "../src/memory/store.js";
import { db } from "../src/memory/db.js";

function command(sub: string, options: Record<string, any> = {}, userId = "command-owner", guildId: string | null = "command-guild") {
  return { id: `command-${sub}`, guildId, channelId: "c", user: { id: userId, displayName: "global", username: "login" }, member: { nick: "server" },
    options: { getSubcommand: () => sub, getString: (name: string) => options[name] ?? null,
      getInteger: (name: string) => options[name] ?? null, getBoolean: (name: string) => options[name] ?? null }, reply: vi.fn() };
}
async function run(sub: string, options: Record<string, any> = {}, userId?: string, guildId?: string | null) {
  const request = command(sub, options, userId, guildId);
  await memoryCommand.execute(request as any);
  expect(request.reply).toHaveBeenCalledWith(expect.objectContaining({ ephemeral: true, allowedMentions: { parse: [] } }));
  expect(request.reply.mock.calls[0][0].content.length).toBeLessThanOrEqual(1950);
  return request.reply.mock.calls[0][0].content as string;
}
const ctx = memoryContext({ guildId: "command-guild", channelId: "c", userId: "command-owner", userName: "server", text: "" }, "model", "test");
describe("Private memory command lifecycle", () => {
  it("adds, pages, inspects, edits and forgets only the command owner's scoped records", async () => {
    for (let i = 0; i < 8; i++) await run("add", { text: `เรื่องที่ ${i} ${"งาน".repeat(150)}` });
    expect(await run("view", { page: 2 })).toContain("หน้า 2/2");
    const row = listMemories(ctx)[0];
    expect(await run("view", { id: row.id })).toContain("ที่มา:");
    expect(await run("edit", { id: row.id, text: "updated note" }, "another-user")).toContain("ไม่พบ");
    expect(await run("edit", { id: row.id, text: "updated note" })).toContain("แก้ความจำ");
    expect(listMemories(ctx).find((m) => m.id === row.id)!.value).toBe("updated note");
    expect(await run("forget", { id: row.id }, "command-owner", "other-guild")).toContain("ไม่พบ");
    expect(await run("forget", { id: row.id })).toContain("ลืม");
    await run("auto", { state: "off" }); expect(getProfile(ctx).autoEnabled).toBe(0);
    await run("clear"); expect(listMemories(ctx)).toEqual([]);
  });
  it("keeps legacy private and requires explicit import by the same account", async () => {
    const result = db.prepare("INSERT INTO user_facts(user_id,fact,created_at,updated_at) VALUES(?,?,1,1)").run("command-owner", "ชอบชา");
    const id = Number(result.lastInsertRowid);
    expect(await run("view", { legacy: true })).toContain("ชอบชา");
    expect(await run("import", { id }, "another-user")).toContain("ไม่พบ");
    expect(await run("import", { id })).toContain("นำเข้า");
    expect(listMemories(ctx).some((m) => m.value === "ชอบชา")).toBe(true);
    expect(await run("view", {}, "command-owner", null)).not.toContain("ชอบชา");
  });
});

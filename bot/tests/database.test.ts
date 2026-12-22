import { describe, it, expect } from "vitest";
import {
  addMessage,
  getRecentMessages,
  clearChannelMessages,
  getGuildChatChannel,
  setGuildChatChannel,
} from "../src/memory/history.js";
import { memoryContext } from "../src/memory/context.js";
import { clearMemories, listMemories, noteCandidate, removeMemory, saveMemory } from "../src/memory/store.js";

describe("SQLite Memory Layer", () => {
  it("records and retrieves recent messages", () => {
    const channelKey = "test_channel_123";
    clearChannelMessages(channelKey);

    addMessage({
      channelKey,
      userId: "u1",
      userName: "Boss",
      role: "user",
      content: "สวัสดีนาโอ",
      mode: "text",
    });

    addMessage({
      channelKey,
      userId: "bot",
      userName: "นาโอ",
      role: "assistant",
      content: "สวัสดีค่ะคุณบอส",
      mode: "text",
    });

    const recent = getRecentMessages(channelKey, 10);
    expect(recent.length).toBe(2);
    expect(recent[0].content).toBe("สวัสดีนาโอ");
    expect(recent[1].content).toBe("สวัสดีค่ะคุณบอส");

    clearChannelMessages(channelKey);
    expect(getRecentMessages(channelKey, 10).length).toBe(0);
  });

  it("manages user facts (add, get, remove, clear)", () => {
    const ctx = memoryContext({ guildId: "test", channelId: "c", userId: "test_user_facts_999", userName: "User", text: "ชอบดื่มชาเขียวมัทฉะ ทำงานวิศวกรรมคอมพิวเตอร์" }, "model", "test:1");
    clearMemories(ctx);
    saveMemory(ctx, noteCandidate("ชอบดื่มชาเขียวมัทฉะ"));
    saveMemory(ctx, noteCandidate("ทำงานวิศวกรรมคอมพิวเตอร์"));
    let facts = listMemories(ctx);
    expect(facts.length).toBe(2);
    expect(facts.some((f) => f.value === "ชอบดื่มชาเขียวมัทฉะ")).toBe(true);

    removeMemory(ctx, facts.find((f) => f.value === "ชอบดื่มชาเขียวมัทฉะ")!.id);
    facts = listMemories(ctx);
    expect(facts.length).toBe(1);
    expect(facts[0].value).toBe("ทำงานวิศวกรรมคอมพิวเตอร์");

    clearMemories(ctx);
    expect(listMemories(ctx).length).toBe(0);
  });

  it("configures and retrieves guild dedicated chat channel", () => {
    const testGuildId = "test_guild_456";
    setGuildChatChannel(testGuildId, "channel_789");
    expect(getGuildChatChannel(testGuildId)).toBe("channel_789");

    setGuildChatChannel(testGuildId, null);
    expect(getGuildChatChannel(testGuildId)).toBeNull();
  });
});

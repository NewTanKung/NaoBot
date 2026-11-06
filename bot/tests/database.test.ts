import { describe, it, expect } from "vitest";
import {
  addMessage,
  getRecentMessages,
  clearChannelMessages,
  addUserFact,
  getUserFacts,
  removeUserFact,
  clearUserFacts,
  getGuildChatChannel,
  setGuildChatChannel,
} from "../src/memory/history.js";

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
    const userId = "test_user_facts_999";
    clearUserFacts(userId);

    addUserFact(userId, "ชอบดื่มชาเขียวมัทฉะ");
    addUserFact(userId, "ทำงานวิศวกรรมคอมพิวเตอร์");

    let facts = getUserFacts(userId);
    expect(facts.length).toBe(2);
    expect(facts[0].fact).toBe("ชอบดื่มชาเขียวมัทฉะ");

    removeUserFact(userId, facts[0].id);
    facts = getUserFacts(userId);
    expect(facts.length).toBe(1);
    expect(facts[0].fact).toBe("ทำงานวิศวกรรมคอมพิวเตอร์");

    clearUserFacts(userId);
    expect(getUserFacts(userId).length).toBe(0);
  });

  it("configures and retrieves guild dedicated chat channel", () => {
    const testGuildId = "test_guild_456";
    setGuildChatChannel(testGuildId, "channel_789");
    expect(getGuildChatChannel(testGuildId)).toBe("channel_789");

    setGuildChatChannel(testGuildId, null);
    expect(getGuildChatChannel(testGuildId)).toBeNull();
  });
});

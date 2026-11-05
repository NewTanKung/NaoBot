import { describe, it, expect } from "vitest";
import { SentenceSplitter } from "../src/llm/sentence-splitter.js";

describe("SentenceSplitter", () => {
  it("splits Thai sentences on space after threshold", () => {
    const splitter = new SentenceSplitter();
    const sentences = splitter.push("สวัสดีครับทุกคน วันนี้เราจะมาคุยเรื่องโปรเจกต์กัน ");
    expect(sentences.length).toBeGreaterThan(0);
    expect(sentences[0]).toContain("สวัสดีครับทุกคน");
  });

  it("splits English sentences on period and punctuation", () => {
    const splitter = new SentenceSplitter();
    const s1 = splitter.push("Hello there! ");
    const s2 = splitter.push("How are you doing today? ");
    const remaining = splitter.flush();

    const all = [...s1, ...s2, ...remaining];
    expect(all.length).toBe(2);
    expect(all[0]).toBe("Hello there!");
    expect(all[1]).toBe("How are you doing today?");
  });

  it("flushes remaining buffer at end of stream", () => {
    const splitter = new SentenceSplitter();
    splitter.push("ข้อความสั้นๆ");
    const flushed = splitter.flush();
    expect(flushed).toEqual(["ข้อความสั้นๆ"]);
  });
});

import { describe, expect, it } from "vitest";
import { getSelfKnowledgeReply } from "../src/llm/self-knowledge.js";

const identity = { name: "นาโอะ", model: "dolphin-llama3:latest" };
describe("Direct bot identity questions", () => {
  it.each(["ชื่ออะไร", "เธอชื่ออะไร", "นาโอะชื่ออะไรคะ?", "what is your name?"])("answers name question %s from application data", (question) => {
    expect(getSelfKnowledgeReply(question, identity)).toBe("หนูชื่อนาโอะค่ะ");
  });
  it.each(["ตอนนี้รันด้วยโมเดลอะไร", "ใช้โมเดลอะไร", "ตอนนี้ใช้โมเดลอะไรอยู่", "what model are you using?"])("answers model question %s from the selected model", (question) => {
    expect(getSelfKnowledgeReply(question, identity)).toContain(identity.model);
  });
  it.each(["ผมชื่ออะไร", "นายกชื่ออะไร", "โมเดลอะไรเหมาะกับงานเขียนโค้ด", "อธิบายว่าโมเดลคืออะไร", "ค้นหาว่า Siri ใช้โมเดลอะไร"])("does not intercept a different intent: %s", (question) => {
    expect(getSelfKnowledgeReply(question, identity)).toBeUndefined();
  });
});

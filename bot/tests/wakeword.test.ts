import { describe, it, expect, beforeEach } from "vitest";
import { WakeWordDetector } from "../src/voice/wakeword.js";

describe("WakeWordDetector", () => {
  let detector: WakeWordDetector;

  beforeEach(() => {
    detector = new WakeWordDetector();
  });

  it("detects wake word at the start of sentence", () => {
    const res = detector.check("นาโอ พรุ่งนี้มีประชุมกี่โมง", "user123");
    expect(res.detected).toBe(true);
    expect(res.reason).toBe("wakeword");
    expect(res.query).toBe("พรุ่งนี้มีประชุมกี่โมง");
  });

  it("detects wake word at the end of sentence", () => {
    const res = detector.check("พรุ่งนี้มีประชุมกี่โมง นาโอะ", "user123");
    expect(res.detected).toBe(true);
    expect(res.reason).toBe("wakeword");
    expect(res.query).toBe("พรุ่งนี้มีประชุมกี่โมง");
  });

  it("detects english wake word", () => {
    const res = detector.check("nao what time is it", "user123");
    expect(res.detected).toBe(true);
    expect(res.reason).toBe("wakeword");
    expect(res.query).toBe("what time is it");
  });

  it("ignores background talk without wake word", () => {
    const res = detector.check("วันนี้กินข้าวอะไรดีเพื่อนๆ", "user123");
    expect(res.detected).toBe(false);
  });

  it("activates follow-up window after bot speaks", () => {
    detector.recordBotSpoke("user123");
    // User speaks again within 15 seconds without wake word
    const res = detector.check("แล้วตอนเย็นล่ะ", "user123");
    expect(res.detected).toBe(true);
    expect(res.reason).toBe("followup");
    expect(res.query).toBe("แล้วตอนเย็นล่ะ");
  });
});

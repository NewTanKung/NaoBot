import { config } from "../config.js";

export interface WakeWordResult {
  detected: boolean;
  query: string;
  reason: "wakeword" | "followup";
}

export class WakeWordDetector {
  private wakeWords: string[];
  private lastSpeakerId: string | null = null;
  private lastSpokeTime: number = 0;
  private followupWindowMs: number;

  constructor() {
    this.wakeWords = config.WAKE_WORDS.split(",").map((w) => w.trim().toLowerCase()).filter(Boolean);
    this.followupWindowMs = config.FOLLOWUP_WINDOW_SEC * 1000;
  }

  /**
   * Record that the bot just finished speaking to a user, starting the follow-up window.
   */
  recordBotSpoke(userId: string): void {
    this.lastSpeakerId = userId;
    this.lastSpokeTime = Date.now();
  }

  /**
   * Reset conversation state (e.g. after interruption or room reset).
   */
  reset(): void {
    this.lastSpeakerId = null;
    this.lastSpokeTime = 0;
  }

  /**
   * Analyze raw transcript for wake word or follow-up conversation.
   */
  check(text: string, userId: string): WakeWordResult {
    const cleanText = text.trim();
    if (!cleanText) {
      return { detected: false, query: "", reason: "wakeword" };
    }

    const lower = cleanText.toLowerCase();

    // 1. Check direct wake words
    for (const w of this.wakeWords) {
      // Check if text starts with wake word (or wake word + punctuation/space)
      if (lower.startsWith(w)) {
        let stripped = cleanText.slice(w.length).trim();
        // Remove leading punctuation like comma or colon
        stripped = stripped.replace(/^[,:;\s]+/, "").trim();
        return {
          detected: true,
          query: stripped || cleanText,
          reason: "wakeword",
        };
      }

      // Check if wake word appears in the first ~15 characters
      const idx = lower.indexOf(w);
      if (idx !== -1 && idx <= 15) {
        let stripped = cleanText.slice(idx + w.length).trim();
        stripped = stripped.replace(/^[,:;\s]+/, "").trim();
        return {
          detected: true,
          query: stripped || cleanText,
          reason: "wakeword",
        };
      }
    }

    // 2. Check follow-up window (if this user is continuing the conversation)
    const elapsed = Date.now() - this.lastSpokeTime;
    if (this.lastSpeakerId === userId && elapsed < this.followupWindowMs) {
      return {
        detected: true,
        query: cleanText,
        reason: "followup",
      };
    }

    return { detected: false, query: cleanText, reason: "wakeword" };
  }
}

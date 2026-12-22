import { describe, expect, it, vi } from "vitest";
import { VoiceSession, activeVoiceSessions } from "../src/voice/session.js";

const mocks = vi.hoisted(() => ({ runTurn: vi.fn() }));
vi.mock("../src/llm/conversation.js", () => ({ runTurn: mocks.runTurn }));
vi.mock("../src/memory/history.js", () => ({ getGuildSettings: () => null }));

function sessionFixture() {
  // Exercise the session lifecycle without joining Discord or creating audio devices.
  const session = Object.create(VoiceSession.prototype) as VoiceSession;
  Object.assign(session, {
    guildId: "voice-test",
    voiceChannel: { id: "channel", guild: { members: { fetch: vi.fn().mockResolvedValue({ displayName: "User" }) } } },
    wakeword: { check: () => ({ detected: true, query: "hello", reason: "wakeword" }) },
    speaker: { active: false, interrupt: vi.fn(), enqueueSentence: vi.fn() },
    connection: { destroy: vi.fn() },
    receiverManager: { destroy: vi.fn() },
    currentAbortController: null,
    destroyed: false,
  });
  return session;
}

describe("Voice session cancellation", () => {
  it.each(["destroy", "barge-in"])("cancels pending generation on %s before the first audio sentence", async (action) => {
    let release!: () => void;
    let started!: () => void;
    let signal!: AbortSignal;
    const pending = new Promise<void>((resolve) => { release = resolve; });
    const ready = new Promise<void>((resolve) => { started = resolve; });
    mocks.runTurn.mockImplementation(async function* (input: any) {
      signal = input.signal;
      started();
      await pending;
      yield "stale sentence.";
    });
    const session = sessionFixture();
    activeVoiceSessions.set(session.guildId, session);
    const turn = (session as any).handleUtterance("user", "hello");
    await ready;
    expect(session.active).toBe(true);
    if (action === "destroy") session.destroy();
    else (session as any).handleBargeIn("user");
    expect(signal.aborted).toBe(true);
    release();
    await turn;
    expect(session.speaker.enqueueSentence).not.toHaveBeenCalled();
    expect(session.active).toBe(false);
    if (action === "destroy") {
      expect((session as any).receiverManager.destroy).toHaveBeenCalledOnce();
      expect(activeVoiceSessions.has(session.guildId)).toBe(false);
      session.destroy();
      expect(session.connection.destroy).toHaveBeenCalledOnce();
    }
    activeVoiceSessions.delete(session.guildId);
  });
});

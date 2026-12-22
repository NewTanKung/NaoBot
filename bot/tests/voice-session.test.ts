import { beforeEach, describe, expect, it, vi } from "vitest";
import { VoiceSession, activeVoiceSessions } from "../src/voice/session.js";
import { MAX_SPEAKER_QUEUE } from "../src/voice/speaker.js";

const mocks = vi.hoisted(() => ({
  runTurn: vi.fn(),
  joinVoiceChannel: vi.fn(),
  receiverCreated: vi.fn(),
}));
vi.mock("../src/llm/conversation.js", () => ({ runTurn: mocks.runTurn }));
vi.mock("../src/memory/history.js", () => ({ getGuildSettings: () => null }));
vi.mock("@discordjs/voice", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@discordjs/voice")>();
  return {
    ...actual,
    joinVoiceChannel: mocks.joinVoiceChannel,
  };
});
vi.mock("../src/voice/receiver.js", () => ({
  VoiceReceiverManager: vi.fn().mockImplementation((...args: unknown[]) => {
    mocks.receiverCreated(...args);
    return { destroy: vi.fn() };
  }),
}));

beforeEach(() => {
  mocks.runTurn.mockReset();
  mocks.joinVoiceChannel.mockReset();
  mocks.receiverCreated.mockReset();
});

function sessionFixture(overrides: Record<string, unknown> = {}) {
  // Exercise the session lifecycle without joining Discord or creating audio devices.
  const session = Object.create(VoiceSession.prototype) as VoiceSession;
  Object.assign(session, {
    guildId: "voice-test",
    voiceChannel: { id: "channel", name: "Voice", guild: { voiceAdapterCreator: {}, members: { fetch: vi.fn().mockResolvedValue({ displayName: "User" }) } } },
    wakeword: { check: () => ({ detected: true, query: "hello", reason: "wakeword" }) },
    speaker: {
      active: false,
      queueLength: 0,
      pendingCount: 0,
      player: {},
      interrupt: vi.fn(),
      enqueueSentence: vi.fn(),
      onFinished: vi.fn(),
    },
    connection: { destroy: vi.fn(), subscribe: vi.fn() },
    receiverManager: { destroy: vi.fn() },
    currentAbortController: null,
    destroyed: false,
    ...overrides,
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

describe("Voice session TTS mode", () => {
  it("ignores barge-in and utterances in tts mode", async () => {
    const session = sessionFixture({ mode: "tts" });
    (session as any).handleBargeIn("user");
    expect(session.speaker.interrupt).not.toHaveBeenCalled();

    await (session as any).handleUtterance("user", "นาโอะ สวัสดี");
    expect(mocks.runTurn).not.toHaveBeenCalled();
    expect(session.speaker.enqueueSentence).not.toHaveBeenCalled();
  });

  it("splits text and enqueues sentences sequentially in speakText", () => {
    const session = sessionFixture({
      mode: "tts",
      speaker: {
        active: false,
        queueLength: 0,
        pendingCount: 2,
        player: {},
        interrupt: vi.fn(),
        enqueueSentence: vi.fn(),
        onFinished: vi.fn(),
      },
    });
    const result = session.speakText("สวัสดีครับ.\nทดสอบประโยคที่สองครับ!");
    expect(result).toEqual({ queuedSentences: 2, queueLength: 2 });
    expect(session.speaker.enqueueSentence).toHaveBeenNthCalledWith(1, "สวัสดีครับ.");
    expect(session.speaker.enqueueSentence).toHaveBeenNthCalledWith(2, "ทดสอบประโยคที่สองครับ!");
  });

  it("rejects speakText in music mode and when the queue exceeds MAX_SPEAKER_QUEUE", () => {
    const musicSession = sessionFixture({ mode: "music" });
    expect(() => musicSession.speakText("สวัสดี")).toThrow(/โหมดเล่นเพลง/);

    const fullSession = sessionFixture({
      mode: "tts",
      speaker: {
        active: true,
        queueLength: MAX_SPEAKER_QUEUE,
        pendingCount: MAX_SPEAKER_QUEUE + 1,
        player: {},
        interrupt: vi.fn(),
        enqueueSentence: vi.fn(),
        onFinished: vi.fn(),
      },
    });
    expect(() => fullSession.speakText("ข้อความใหม่")).toThrow(/คิวข้อความพูดเต็มแล้ว/);
    expect(fullSession.speaker.enqueueSentence).not.toHaveBeenCalled();
  });

  it("upgrades tts mode to ai mode with selfDeaf=false and initializes receiver", () => {
    const subscribe = vi.fn();
    mocks.joinVoiceChannel.mockReturnValue({ destroy: vi.fn(), subscribe });
    const session = sessionFixture({ mode: "tts", receiverManager: undefined });
    const textChannel = { id: "txt-1" } as any;

    session.switchToAiMode(textChannel);

    expect(mocks.joinVoiceChannel).toHaveBeenCalledWith(
      expect.objectContaining({
        channelId: "channel",
        guildId: "voice-test",
        selfDeaf: false,
        selfMute: false,
      })
    );
    expect(session.mode).toBe("ai");
    expect(session.textChannel).toBe(textChannel);
    expect(subscribe).toHaveBeenCalledWith(session.speaker.player);
    expect(mocks.receiverCreated).toHaveBeenCalledOnce();
    expect(session.speaker.onFinished).toHaveBeenCalledOnce();

    const musicSession = sessionFixture({ mode: "music" });
    expect(() => musicSession.switchToAiMode()).toThrow(/โหมดเล่นเพลง/);
  });

  it("ignores barge-in from other users while active user turn is running", async () => {
    let release!: () => void;
    let started!: () => void;
    let signal!: AbortSignal;
    const pending = new Promise<void>((resolve) => { release = resolve; });
    const ready = new Promise<void>((resolve) => { started = resolve; });
    mocks.runTurn.mockImplementation(async function* (input: any) {
      signal = input.signal;
      started();
      await pending;
      yield "response.";
    });
    const session = sessionFixture({ mode: "ai" });
    const turn = (session as any).handleUtterance("user", "นาโอ สวัสดี");
    await ready;
    expect(session.active).toBe(true);
    (session.speaker.interrupt as ReturnType<typeof vi.fn>).mockClear();

    (session as any).handleBargeIn("other-user");
    expect(signal.aborted).toBe(false);
    expect(session.speaker.interrupt).not.toHaveBeenCalled();

    (session as any).handleBargeIn("user");
    expect(signal.aborted).toBe(true);
    expect(session.speaker.interrupt).toHaveBeenCalledOnce();

    release();
    await turn;
  });
});

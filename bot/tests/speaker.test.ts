import { beforeEach, describe, expect, it, vi } from "vitest";
import { EventEmitter } from "node:events";
import { Readable } from "node:stream";
import { Speaker } from "../src/voice/speaker.js";

const mocks = vi.hoisted(() => ({ synthesize: vi.fn(), players: [] as any[] }));
vi.mock("../src/voice-client.js", () => ({ voiceServiceClient: { synthesize: mocks.synthesize } }));
vi.mock("@discordjs/voice", () => ({
  AudioPlayerStatus: { Idle: "idle" }, StreamType: { Raw: "raw" },
  createAudioPlayer: () => {
    const player = Object.assign(new EventEmitter(), { play: vi.fn(), stop: vi.fn() });
    player.stop.mockImplementation(() => { player.emit("idle"); return true; });
    mocks.players.push(player);
    return player;
  },
  createAudioResource: (stream: unknown) => stream,
}));
beforeEach(() => { mocks.synthesize.mockReset(); mocks.players.length = 0; });

describe("Voice playback interruption", () => {
  it("discards an old TTS response that completes after a new turn starts", async () => {
    const pending: Array<(value: Readable) => void> = [];
    mocks.synthesize.mockImplementation(() => new Promise((resolve) => pending.push(resolve)));
    const speaker = new Speaker();
    const oldController = new AbortController();
    const finished = vi.fn();
    speaker.onFinished(finished);
    speaker.enqueueSentence("old", oldController);
    speaker.interrupt();
    expect(oldController.signal.aborted).toBe(true);
    expect(finished).not.toHaveBeenCalled();
    speaker.enqueueSentence("new", new AbortController());
    const newStream = Readable.from([Buffer.from("new")]);
    pending[1](newStream);
    await Promise.resolve();
    const oldStream = Readable.from([Buffer.from("old")]);
    pending[0](oldStream);
    await Promise.resolve();
    expect(oldStream.destroyed).toBe(true);
    expect(mocks.players[0].play).toHaveBeenCalledTimes(1);
    expect(mocks.players[0].play).toHaveBeenCalledWith(newStream);
    expect(speaker.active).toBe(true);
  });

  it("does not queue sentences from an aborted turn", () => {
    const speaker = new Speaker();
    const controller = new AbortController();
    controller.abort();
    speaker.enqueueSentence("stale", controller);
    expect(speaker.active).toBe(false);
    expect(mocks.synthesize).not.toHaveBeenCalled();
  });

  it("plays queued sentences sequentially and tracks queueLength and pendingCount", async () => {
    const resolvers: Array<(value: Readable) => void> = [];
    mocks.synthesize.mockImplementation(
      () => new Promise((resolve) => resolvers.push(resolve))
    );
    const speaker = new Speaker();
    speaker.enqueueSentence("first");
    speaker.enqueueSentence("second");
    speaker.enqueueSentence("third");

    expect(speaker.queueLength).toBe(2);
    expect(speaker.pendingCount).toBe(3);
    expect(mocks.synthesize).toHaveBeenCalledTimes(1);
    expect(mocks.synthesize.mock.calls[0][0]).toBe("first");

    const s1 = Readable.from([Buffer.from("1")]);
    resolvers[0](s1);
    await Promise.resolve();
    await Promise.resolve();
    expect(mocks.players[0].play).toHaveBeenCalledWith(s1);

    mocks.players[0].emit("idle");
    expect(speaker.queueLength).toBe(1);
    expect(speaker.pendingCount).toBe(2);
    expect(mocks.synthesize).toHaveBeenCalledTimes(2);
    expect(mocks.synthesize.mock.calls[1][0]).toBe("second");

    const s2 = Readable.from([Buffer.from("2")]);
    resolvers[1](s2);
    await Promise.resolve();
    await Promise.resolve();
    mocks.players[0].emit("idle");
    expect(speaker.queueLength).toBe(0);
    expect(speaker.pendingCount).toBe(1);
    expect(mocks.synthesize.mock.calls[2][0]).toBe("third");

    const s3 = Readable.from([Buffer.from("3")]);
    resolvers[2](s3);
    await Promise.resolve();
    await Promise.resolve();
    mocks.players[0].emit("idle");
    expect(speaker.active).toBe(false);
    expect(speaker.pendingCount).toBe(0);
  });

  it("isolates per-item AbortControllers so an aborted item does not cancel queued TTS", async () => {
    const pending: Array<{ signal?: AbortSignal; resolve: (value: Readable) => void }> = [];
    mocks.synthesize.mockImplementation(
      (_text: string, opts: { signal?: AbortSignal }) =>
        new Promise((resolve) => pending.push({ signal: opts.signal, resolve }))
    );
    const speaker = new Speaker();
    const aiController = new AbortController();
    speaker.enqueueSentence("ai-line", aiController);
    speaker.enqueueSentence("say-line");

    aiController.abort();
    expect(pending[0].signal?.aborted).toBe(true);
    const staleStream = Readable.from([Buffer.from("stale")]);
    pending[0].resolve(staleStream);
    await Promise.resolve();
    await Promise.resolve();

    expect(staleStream.destroyed).toBe(true);
    expect(mocks.synthesize).toHaveBeenCalledTimes(2);
    expect(mocks.synthesize.mock.calls[1][0]).toBe("say-line");
    expect(pending[1].signal?.aborted).toBe(false);

    const sayStream = Readable.from([Buffer.from("say")]);
    pending[1].resolve(sayStream);
    await Promise.resolve();
    await Promise.resolve();
    expect(mocks.players[0].play).toHaveBeenCalledTimes(1);
    expect(mocks.players[0].play).toHaveBeenCalledWith(sayStream);
  });

  it("aborts an in-flight TTS request on interrupt even without an external controller", () => {
    let capturedSignal: AbortSignal | undefined;
    mocks.synthesize.mockImplementation((_text: string, opts: { signal?: AbortSignal }) => {
      capturedSignal = opts.signal;
      return new Promise(() => {});
    });
    const speaker = new Speaker();
    speaker.enqueueSentence("manual say");
    expect(capturedSignal?.aborted).toBe(false);
    speaker.interrupt();
    expect(capturedSignal?.aborted).toBe(true);
    expect(speaker.active).toBe(false);
    expect(speaker.pendingCount).toBe(0);
  });
});

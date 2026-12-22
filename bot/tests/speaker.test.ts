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
});

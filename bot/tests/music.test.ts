import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { EventEmitter } from "node:events";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Readable } from "node:stream";
import { INIT_SCHEMA_SQL } from "../src/memory/schema.js";
import { MusicStore, MAX_MP3_FILE_BYTES } from "../src/music/store.js";
import { isYoutubeUrl } from "../src/music/youtube.js";
import { buildMusicCardMessage, formatClock } from "../src/music/card.js";
import { AudioPlayerStatus } from "@discordjs/voice";
import { MessageFlags } from "discord.js";

const mocks = vi.hoisted(() => ({
  joinVoiceChannel: vi.fn(),
  createAudioPlayer: vi.fn(),
  createAudioResource: vi.fn(),
  entersState: vi.fn(),
  voiceReceiverCtor: vi.fn(),
  runTurn: vi.fn(),
  spawnYoutubeAudioStream: vi.fn(() => ({
    stream: Readable.from([]),
    cleanup: vi.fn(),
  })),
}));

vi.mock("../src/music/youtube.js", async () => {
  const actual = await vi.importActual<any>("../src/music/youtube.js");
  return {
    ...actual,
    spawnYoutubeAudioStream: mocks.spawnYoutubeAudioStream,
  };
});

vi.mock("@discordjs/voice", async () => {
  const actual = await vi.importActual<any>("@discordjs/voice");
  return {
    ...actual,
    joinVoiceChannel: mocks.joinVoiceChannel,
    createAudioPlayer: mocks.createAudioPlayer,
    createAudioResource: mocks.createAudioResource,
    entersState: mocks.entersState,
  };
});

vi.mock("../src/voice/receiver.js", () => ({
  VoiceReceiverManager: class {
    destroy = vi.fn();
    constructor(...args: any[]) {
      mocks.voiceReceiverCtor(...args);
    }
  },
}));

vi.mock("../src/memory/history.js", () => ({
  getGuildSettings: () => null,
}));

vi.mock("../src/llm/conversation.js", () => ({
  runTurn: mocks.runTurn,
}));

import { VoiceSession, activeVoiceSessions } from "../src/voice/session.js";
import { MusicPlayer } from "../src/music/player.js";

const require = createRequire(import.meta.url);
const { DatabaseSync } = require("node:sqlite");

function makeFakeConnection() {
  const ee = new EventEmitter();
  return Object.assign(ee, {
    subscribe: vi.fn(),
    destroy: vi.fn(),
  });
}

function makeFakePlayer() {
  const ee = new EventEmitter();
  return Object.assign(ee, {
    play: vi.fn(),
    pause: vi.fn(() => true),
    unpause: vi.fn(() => true),
    stop: vi.fn(() => true),
  });
}

const tempDirs: string[] = [];
function createTempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "naobot-music-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  vi.clearAllMocks();
  for (const [, s] of activeVoiceSessions) s.destroy();
  activeVoiceSessions.clear();
  while (tempDirs.length) {
    const dir = tempDirs.pop()!;
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {}
  }
});

describe("MusicStore", () => {
  it("supports chunked MP3 upload, search autocomplete, and deletion", async () => {
    const db = new DatabaseSync(":memory:");
    db.exec(INIT_SCHEMA_SQL);
    const dir = createTempDir();
    const store = new MusicStore({
      db,
      musicDir: dir,
      probe: async () => 123,
    });

    // Minimal valid ID3 header + padding
    const fakeMp3 = Buffer.concat([Buffer.from("ID3\x03\x00\x00\x00\x00\x00\x00"), Buffer.alloc(1000, 0xaa)]);
    const chunkSize = 400;
    const totalChunks = Math.ceil(fakeMp3.length / chunkSize);

    const { uploadId } = store.initUpload({
      guildId: "123456789012345678",
      userId: "999",
      filename: "my-song.mp3",
      title: "My Thai Song",
      totalSize: fakeMp3.length,
      totalChunks,
    });

    for (let i = 0; i < totalChunks; i++) {
      const part = fakeMp3.subarray(i * chunkSize, (i + 1) * chunkSize);
      store.appendChunk({
        uploadId,
        guildId: "123456789012345678",
        userId: "999",
        index: i,
        data: part,
      });
    }

    const track = await store.finalizeUpload({
      uploadId,
      guildId: "123456789012345678",
      userId: "999",
    });

    expect(track.title).toBe("My Thai Song");
    expect(track.durationSec).toBe(123);
    expect(fs.existsSync(track.filePath)).toBe(true);
    expect(store.listTracks("123456789012345678")).toHaveLength(1);
    expect(store.searchTracks("123456789012345678", "thai")).toHaveLength(1);
    expect(store.searchTracks("123456789012345678", "nonexistent")).toHaveLength(0);

    expect(store.deleteTrack("123456789012345678", track.id)).toBe(true);
    expect(fs.existsSync(track.filePath)).toBe(false);
    expect(store.listTracks("123456789012345678")).toHaveLength(0);
  });

  it("rejects non-MP3 magic bytes and files exceeding 25 MB", async () => {
    const db = new DatabaseSync(":memory:");
    db.exec(INIT_SCHEMA_SQL);
    const store = new MusicStore({
      db,
      musicDir: createTempDir(),
      probe: async () => 10,
    });

    expect(() =>
      store.initUpload({
        guildId: "123456789012345678",
        userId: "1",
        filename: "bad.exe",
        title: "Bad",
        totalSize: 100,
        totalChunks: 1,
      }),
    ).toThrow(/\.mp3/);

    expect(() =>
      store.initUpload({
        guildId: "123456789012345678",
        userId: "1",
        filename: "big.mp3",
        title: "Too Big",
        totalSize: MAX_MP3_FILE_BYTES + 1,
        totalChunks: 500,
      }),
    ).toThrow(/25 MB/);

    const { uploadId } = store.initUpload({
      guildId: "123456789012345678",
      userId: "1",
      filename: "fake.mp3",
      title: "Fake",
      totalSize: 12,
      totalChunks: 1,
    });
    store.appendChunk({
      uploadId,
      guildId: "123456789012345678",
      userId: "1",
      index: 0,
      data: Buffer.from("NOT_AN_MP3!!"),
    });
    await expect(
      store.finalizeUpload({
        uploadId,
        guildId: "123456789012345678",
        userId: "1",
      }),
    ).rejects.toThrow(/MP3/);
  });
});

describe("isYoutubeUrl", () => {
  it("recognizes valid YouTube URLs and rejects search queries or other hosts", () => {
    expect(isYoutubeUrl("https://www.youtube.com/watch?v=dQw4w9WgXcQ")).toBe(true);
    expect(isYoutubeUrl("https://youtu.be/dQw4w9WgXcQ")).toBe(true);
    expect(isYoutubeUrl("https://music.youtube.com/playlist?list=PL123")).toBe(true);
    expect(isYoutubeUrl("lo-fi hip hop beats")).toBe(false);
    expect(isYoutubeUrl("https://example.com/watch?v=123")).toBe(false);
  });
});

describe("VoiceSession music mode separation", () => {
  const voiceChannel = {
    id: "vc-1",
    name: "Music Room",
    guild: { id: "g-1", voiceAdapterCreator: vi.fn() },
    members: { filter: () => ({ size: 1 }) },
  } as any;

  it("joins with selfDeaf=true and does not create VoiceReceiverManager in music mode", async () => {
    const fakeConn = makeFakeConnection();
    const speakerPlayer = makeFakePlayer();
    const musicPlayerObj = makeFakePlayer();
    mocks.joinVoiceChannel.mockReturnValue(fakeConn);
    mocks.createAudioPlayer
      .mockReturnValueOnce(speakerPlayer)
      .mockReturnValueOnce(musicPlayerObj);
    mocks.entersState.mockResolvedValue(undefined);

    const session = new VoiceSession(voiceChannel, undefined, "music");
    await session.start();

    expect(mocks.joinVoiceChannel).toHaveBeenCalledWith(
      expect.objectContaining({ selfDeaf: true, selfMute: false }),
    );
    expect(mocks.voiceReceiverCtor).not.toHaveBeenCalled();
    expect(fakeConn.subscribe).toHaveBeenCalledWith(musicPlayerObj);

    // Utterances and barge-in are completely ignored in music mode
    await (session as any).handleUtterance("u-1", "นาโอะ สวัสดี");
    (session as any).handleBargeIn("u-1");
    expect(mocks.runTurn).not.toHaveBeenCalled();

    session.destroy();
  });

  it("switches from AI mode to music mode by destroying receiver, interrupting AI, and self-deafening", async () => {
    const fakeConn = makeFakeConnection();
    const speakerPlayer = makeFakePlayer();
    const musicPlayerObj = makeFakePlayer();
    mocks.joinVoiceChannel.mockReturnValue(fakeConn);
    mocks.createAudioPlayer
      .mockReturnValueOnce(speakerPlayer)
      .mockReturnValueOnce(musicPlayerObj);
    mocks.entersState.mockResolvedValue(undefined);

    const session = new VoiceSession(voiceChannel, undefined, "ai");
    await session.start();

    expect(mocks.voiceReceiverCtor).toHaveBeenCalledOnce();
    const receiverDestroy = (session as any).receiverManager.destroy;

    session.switchToMusicMode();

    expect(session.mode).toBe("music");
    expect(receiverDestroy).toHaveBeenCalledOnce();
    expect((session as any).receiverManager).toBeUndefined();
    expect(speakerPlayer.stop).toHaveBeenCalledWith(true);
    expect(mocks.joinVoiceChannel).toHaveBeenLastCalledWith(
      expect.objectContaining({ selfDeaf: true, selfMute: false }),
    );
    expect(fakeConn.subscribe).toHaveBeenLastCalledWith(musicPlayerObj);

    session.destroy();
  });
});

describe("MusicPlayer queue state", () => {
  it("supports pause, resume, skip, stop, and repeat modes with snapshot updates", () => {
    const fakePlayer = makeFakePlayer();
    Object.assign(fakePlayer, { state: { status: AudioPlayerStatus.Playing } });
    mocks.createAudioPlayer.mockReturnValue(fakePlayer);
    mocks.createAudioResource.mockReturnValue({});

    const onIdle = vi.fn();
    const onTrackStart = vi.fn();
    const onTrackEnd = vi.fn();
    const onStateChange = vi.fn();
    const player = new MusicPlayer({ onIdle, onTrackStart, onTrackEnd, onStateChange });

    expect(player.getSnapshot()).toEqual({
      status: "idle",
      current: null,
      queue: [],
      repeatMode: "off",
      elapsedSec: 0,
    });
    expect(player.pause()).toBe(false);
    expect(player.resume()).toBe(false);
    expect(player.skip()).toBeNull();

    const t1 = {
      id: "1",
      source: "youtube" as const,
      title: "Track One",
      url: "https://www.youtube.com/watch?v=abc123",
      durationSec: 218,
      requestedBy: { id: "111111111111111111", name: "Tester" },
    };
    const t2 = {
      id: "2",
      source: "youtube" as const,
      title: "Track Two",
      url: "https://www.youtube.com/watch?v=def456",
      durationSec: 180,
      requestedBy: { id: "111111111111111111", name: "Tester" },
    };

    player.enqueue([t1]);
    expect(onTrackStart).toHaveBeenCalledTimes(1);
    expect(player.getSnapshot().current?.title).toBe("Track One");

    // Enqueue while playing updates existing card via onStateChange
    player.enqueue([t2]);
    expect(onStateChange).toHaveBeenCalledTimes(1);
    expect(onStateChange.mock.calls[0][0].queue).toHaveLength(1);

    // Pause / Resume / Repeat
    expect(player.pause()).toBe(true);
    expect(player.getSnapshot().status).toBe("paused");
    expect(player.resume()).toBe(true);
    expect(player.getSnapshot().status).toBe("playing");
    expect(player.setRepeatMode("track")).toBe("track");
    expect(player.getSnapshot().repeatMode).toBe("track");

    // Finish t1 in repeat=track -> re-queues t1 at front
    fakePlayer.emit(AudioPlayerStatus.Idle);
    expect(onTrackEnd).toHaveBeenCalledWith(
      t1,
      "finished",
      218,
      expect.objectContaining({ repeatMode: "track" }),
    );
    expect(player.getSnapshot().current?.title).toBe("Track One");
    expect(player.getSnapshot().queue).toHaveLength(1);
    expect(player.getSnapshot().queue[0].title).toBe("Track Two");

    // Switch to repeat=queue and finish -> t1 goes to back, t2 plays
    player.setRepeatMode("queue");
    fakePlayer.emit(AudioPlayerStatus.Idle);
    expect(player.getSnapshot().current?.title).toBe("Track Two");
    expect(player.getSnapshot().queue[0].title).toBe("Track One");

    // Skip t2 -> emits skipped once (no duplicate finished when Idle arrives)
    onTrackEnd.mockClear();
    const skipped = player.skip();
    expect(skipped?.title).toBe("Track Two");
    expect(onTrackEnd).toHaveBeenCalledTimes(1);
    expect(onTrackEnd.mock.calls[0][1]).toBe("skipped");
    fakePlayer.emit(AudioPlayerStatus.Idle);
    expect(onTrackEnd).toHaveBeenCalledTimes(1);
    expect(player.getSnapshot().current?.title).toBe("Track One");

    // Stop clears queue and emits stopped
    onTrackEnd.mockClear();
    player.stop();
    expect(onTrackEnd).toHaveBeenCalledTimes(1);
    expect(onTrackEnd.mock.calls[0][1]).toBe("stopped");
    expect(player.getSnapshot().queue).toHaveLength(0);
    expect(player.getSnapshot().current).toBeNull();
    expect(fakePlayer.stop).toHaveBeenCalledWith(true);
  });
});

describe("buildMusicCardMessage", () => {
  const track = {
    id: "t1",
    source: "youtube" as const,
    title: "Ex Nihilo",
    url: "https://www.youtube.com/watch?v=abc123",
    durationSec: 218,
    requestedBy: { id: "123456789012345678", name: "เฟี้ยว" },
  };

  it("renders Components V2 Container without buttons and suppresses pings", () => {
    const payload = buildMusicCardMessage({
      state: "skipped",
      track,
      elapsedSec: 0,
      repeatMode: "off",
      queue: [],
    });

    expect(payload.flags).toBe(MessageFlags.IsComponentsV2);
    expect(payload.allowedMentions).toEqual({ parse: [] });
    expect("content" in payload).toBe(false);
    expect("embeds" in payload).toBe(false);

    const json = JSON.stringify(payload.components[0].toJSON());
    expect(json).toContain("Skipped — Ex Nihilo");
    expect(json).toContain("LENGTH** 00:00 / 03:38 — **REPEAT OFF");
    expect(json).toContain("ADDED BY** <@123456789012345678>");
    expect(json).toContain("There is no track left in queue");
    expect(formatClock(3661)).toBe("01:01:01");
  });

  it("shows remaining queue count and up-next track", () => {
    const payload = buildMusicCardMessage({
      state: "playing",
      track,
      elapsedSec: 84,
      repeatMode: "queue",
      queue: [
        { ...track, id: "t2", title: "Next Song" },
        { ...track, id: "t3", title: "Third Song" },
      ],
    });
    const json = JSON.stringify(payload.components[0].toJSON());
    expect(json).toContain("Now Playing — Ex Nihilo");
    expect(json).toContain("01:24 / 03:38");
    expect(json).toContain("REPEAT QUEUE");
    expect(json).toContain("2 tracks left in queue — Up next: Next Song");
  });
});

describe("VoiceSession music card lifecycle", () => {
  it("sends a card on track start and edits the same message on pause, repeat, skip, and stop", async () => {
    const fakeConn = makeFakeConnection();
    const speakerPlayer = makeFakePlayer();
    const musicPlayerObj = makeFakePlayer();
    Object.assign(musicPlayerObj, { state: { status: AudioPlayerStatus.Playing } });
    mocks.joinVoiceChannel.mockReturnValue(fakeConn);
    mocks.createAudioPlayer
      .mockReturnValueOnce(speakerPlayer)
      .mockReturnValueOnce(musicPlayerObj);
    mocks.entersState.mockResolvedValue(undefined);
    mocks.createAudioResource.mockReturnValue({});

    const edit = vi.fn().mockResolvedValue(undefined);
    const send = vi.fn().mockResolvedValue({ edit });
    const textChannel = { id: "tc-1", send } as any;
    const voiceChannel = {
      id: "vc-1",
      name: "Music Room",
      guild: { id: "g-card", voiceAdapterCreator: vi.fn() },
      members: { filter: () => ({ size: 1 }) },
    } as any;

    const session = new VoiceSession(voiceChannel, textChannel, "music");
    await session.start();

    session.musicPlayer!.enqueue([
      {
        id: "t1",
        source: "youtube",
        title: "Ex Nihilo",
        url: "https://www.youtube.com/watch?v=abc123",
        durationSec: 218,
        requestedBy: { id: "123456789012345678", name: "เฟี้ยว" },
      },
    ]);
    session.musicPlayer!.pause();
    session.musicPlayer!.setRepeatMode("track");
    session.musicPlayer!.stop();

    await (session as any).cardChain;

    expect(send).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(send.mock.calls[0][0].components[0].toJSON())).toContain("Now Playing — Ex Nihilo");
    expect(edit).toHaveBeenCalledTimes(3);
    expect(JSON.stringify(edit.mock.calls[0][0].components[0].toJSON())).toContain("Paused — Ex Nihilo");
    expect(JSON.stringify(edit.mock.calls[1][0].components[0].toJSON())).toContain("REPEAT TRACK");
    expect(JSON.stringify(edit.mock.calls[2][0].components[0].toJSON())).toContain("Stopped — Ex Nihilo");

    session.destroy();
  });
});

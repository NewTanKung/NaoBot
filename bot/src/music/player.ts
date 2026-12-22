import { spawn } from "node:child_process";
import {
  AudioPlayer,
  AudioPlayerStatus,
  StreamType,
  createAudioPlayer,
  createAudioResource,
} from "@discordjs/voice";
import { config } from "../config.js";
import type { MusicQueueSnapshot, MusicTrack, RepeatMode } from "./types.js";
import { spawnYoutubeAudioStream } from "./youtube.js";

export interface MusicPlayerCallbacks {
  onIdle?: () => void;
  onTrackStart?: (track: MusicTrack, snapshot: MusicQueueSnapshot) => void;
  onTrackEnd?: (
    track: MusicTrack,
    reason: "finished" | "skipped" | "stopped",
    elapsedSec: number,
    snapshot: MusicQueueSnapshot,
  ) => void;
  onStateChange?: (snapshot: MusicQueueSnapshot) => void;
  onTrackError?: (track: MusicTrack, error: Error) => void;
}

export class MusicPlayer {
  public readonly player: AudioPlayer;
  private queue: MusicTrack[] = [];
  private current: MusicTrack | null = null;
  private status: "idle" | "playing" | "paused" = "idle";
  private repeatMode: RepeatMode = "off";
  private startedAtMs: number | null = null;
  private accumulatedMs = 0;
  private skipNextIdleHandling = false;
  private activeCleanup: (() => void) | null = null;
  private generation = 0;
  private callbacks: MusicPlayerCallbacks;

  constructor(callbacks: MusicPlayerCallbacks = {}) {
    this.callbacks = callbacks;
    this.player = createAudioPlayer();

    this.player.on(AudioPlayerStatus.Idle, () => {
      if (this.skipNextIdleHandling) {
        this.skipNextIdleHandling = false;
        this.playNext();
        return;
      }
      const finished = this.current;
      const elapsedSec = finished
        ? finished.durationSec && finished.durationSec > 0
          ? finished.durationSec
          : this.getElapsedSec()
        : 0;
      this.cleanupActive();
      this.current = null;
      this.status = "idle";
      this.accumulatedMs = 0;
      this.startedAtMs = null;
      if (finished) {
        if (this.repeatMode === "track") {
          this.queue.unshift({ ...finished });
        } else if (this.repeatMode === "queue") {
          this.queue.push({ ...finished });
        }
        this.callbacks.onTrackEnd?.(finished, "finished", elapsedSec, this.getSnapshot());
      }
      this.playNext();
    });

    this.player.on("error", (error) => {
      const failed = this.current;
      console.error("[MusicPlayer] Audio player error:", error.message);
      this.cleanupActive();
      this.current = null;
      this.status = "idle";
      this.accumulatedMs = 0;
      this.startedAtMs = null;
      if (failed) {
        this.callbacks.onTrackError?.(failed, error);
      }
      this.playNext();
    });
  }

  get active(): boolean {
    return (
      this.status === "playing" ||
      this.status === "paused" ||
      this.current !== null ||
      this.queue.length > 0
    );
  }

  getElapsedSec(): number {
    const runningMs =
      this.status === "playing" && this.startedAtMs !== null
        ? Math.max(0, Date.now() - this.startedAtMs)
        : 0;
    const rawSec = Math.floor((this.accumulatedMs + runningMs) / 1000);
    if (this.current?.durationSec && this.current.durationSec > 0) {
      return Math.min(rawSec, this.current.durationSec);
    }
    return rawSec;
  }

  getRepeatMode(): RepeatMode {
    return this.repeatMode;
  }

  setRepeatMode(mode: RepeatMode): RepeatMode {
    this.repeatMode = mode;
    if (this.current) {
      this.callbacks.onStateChange?.(this.getSnapshot());
    }
    return this.repeatMode;
  }

  getSnapshot(): MusicQueueSnapshot {
    return {
      status: this.status,
      current: this.current,
      queue: [...this.queue],
      repeatMode: this.repeatMode,
      elapsedSec: this.getElapsedSec(),
    };
  }

  enqueue(tracks: MusicTrack[]): { startedNow: boolean; position: number } {
    if (tracks.length === 0) {
      return { startedNow: false, position: 0 };
    }
    const wasIdle = this.current === null && this.status === "idle";
    const position = this.queue.length + 1;
    this.queue.push(...tracks);
    if (wasIdle) {
      this.playNext();
      return { startedNow: true, position: 0 };
    }
    this.callbacks.onStateChange?.(this.getSnapshot());
    return { startedNow: false, position };
  }

  skip(): MusicTrack | null {
    const skipped = this.current;
    if (!skipped && this.queue.length === 0) return null;
    const elapsedSec = this.getElapsedSec();
    this.generation++;
    this.cleanupActive();
    this.current = null;
    this.status = "idle";
    this.accumulatedMs = 0;
    this.startedAtMs = null;
    if (skipped) {
      this.callbacks.onTrackEnd?.(skipped, "skipped", elapsedSec, this.getSnapshot());
    }
    if (this.player.state?.status === AudioPlayerStatus.Idle) {
      this.playNext();
    } else {
      this.skipNextIdleHandling = true;
      this.player.stop(true);
    }
    return skipped;
  }

  pause(): boolean {
    if (this.status !== "playing") return false;
    const ok = this.player.pause();
    if (ok) {
      if (this.startedAtMs !== null) {
        this.accumulatedMs += Math.max(0, Date.now() - this.startedAtMs);
        this.startedAtMs = null;
      }
      this.status = "paused";
      this.callbacks.onStateChange?.(this.getSnapshot());
    }
    return ok;
  }

  resume(): boolean {
    if (this.status !== "paused") return false;
    const ok = this.player.unpause();
    if (ok) {
      this.startedAtMs = Date.now();
      this.status = "playing";
      this.callbacks.onStateChange?.(this.getSnapshot());
    }
    return ok;
  }

  stop(): void {
    const stopped = this.current;
    const elapsedSec = this.getElapsedSec();
    this.generation++;
    this.queue = [];
    this.cleanupActive();
    this.current = null;
    this.status = "idle";
    this.accumulatedMs = 0;
    this.startedAtMs = null;
    if (stopped) {
      this.callbacks.onTrackEnd?.(stopped, "stopped", elapsedSec, this.getSnapshot());
    }
    if (this.player.state?.status === AudioPlayerStatus.Idle) {
      this.skipNextIdleHandling = false;
      this.player.stop(true);
    } else {
      this.skipNextIdleHandling = true;
      this.player.stop(true);
    }
  }

  destroy(): void {
    this.stop();
  }

  private cleanupActive(): void {
    if (this.activeCleanup) {
      const cleanup = this.activeCleanup;
      this.activeCleanup = null;
      cleanup();
    }
  }

  private playNext(): void {
    const next = this.queue.shift();
    if (!next) {
      this.current = null;
      this.status = "idle";
      this.accumulatedMs = 0;
      this.startedAtMs = null;
      this.callbacks.onIdle?.();
      return;
    }

    const generation = ++this.generation;
    this.current = next;
    this.status = "playing";
    this.accumulatedMs = 0;
    this.startedAtMs = Date.now();

    try {
      let resource;
      if (next.source === "mp3") {
        if (!next.filePath) {
          throw new Error("ไม่พบไฟล์ MP3 ของเพลงนี้");
        }
        const ffmpeg = spawn(
          config.FFMPEG_PATH,
          [
            "-i",
            next.filePath,
            "-f",
            "s16le",
            "-ar",
            "48000",
            "-ac",
            "2",
            "-loglevel",
            "error",
            "pipe:1",
          ],
          { stdio: ["ignore", "pipe", "pipe"] },
        );
        ffmpeg.stderr.on("data", (chunk) => {
          const text = chunk.toString().trim();
          if (text) console.warn("[Music/ffmpeg-mp3]", text.slice(0, 200));
        });
        ffmpeg.on("error", (err) => {
          console.error("[Music/ffmpeg-mp3] spawn error:", err.message);
        });
        this.activeCleanup = () => {
          try {
            ffmpeg.kill("SIGKILL");
          } catch {}
        };
        resource = createAudioResource(ffmpeg.stdout, {
          inputType: StreamType.Raw,
        });
      } else {
        if (!next.url) {
          throw new Error("ไม่พบ URL ของเพลง YouTube นี้");
        }
        const yt = spawnYoutubeAudioStream(next.url, (err) => {
          if (generation !== this.generation) return;
          this.callbacks.onTrackError?.(next, err);
        });
        this.activeCleanup = yt.cleanup;
        resource = createAudioResource(yt.stream, {
          inputType: StreamType.Raw,
        });
      }

      if (generation !== this.generation) {
        this.cleanupActive();
        return;
      }

      this.player.play(resource);
      this.callbacks.onTrackStart?.(next, this.getSnapshot());
    } catch (err: any) {
      this.cleanupActive();
      this.current = null;
      this.status = "idle";
      this.accumulatedMs = 0;
      this.startedAtMs = null;
      const error = err instanceof Error ? err : new Error(String(err));
      console.error(`[MusicPlayer] Failed to play "${next.title}":`, error.message);
      this.callbacks.onTrackError?.(next, error);
      this.playNext();
    }
  }
}

import {
  createAudioPlayer,
  createAudioResource,
  AudioPlayerStatus,
  AudioPlayer,
  StreamType,
} from "@discordjs/voice";
import { Readable } from "node:stream";
import { voiceServiceClient } from "../voice-client.js";

export const MAX_SPEAKER_QUEUE = 15;

interface QueueItem {
  text: string;
  abortController?: AbortController;
}

export class Speaker {
  public player: AudioPlayer;
  private queue: QueueItem[] = [];
  private isPlaying: boolean = false;
  private activeItemController: AbortController | null = null;
  private activePlaybackController: AbortController | null = null;
  private onFinishedCallback?: () => void;
  private currentVoice?: string;
  private currentEngine?: string;
  private generation = 0;
  private interrupted = false;

  constructor() {
    this.player = createAudioPlayer();

    this.player.on(AudioPlayerStatus.Idle, () => {
      this.activePlaybackController = null;
      this.activeItemController = null;
      this.isPlaying = false;
      this.playNext();
    });

    this.player.on("error", (error) => {
      console.error("[Speaker] Audio player error:", error.message);
      this.activePlaybackController = null;
      this.activeItemController = null;
      this.isPlaying = false;
      this.playNext();
    });
  }

  setVoiceConfig(engine?: string, voice?: string) {
    this.currentEngine = engine;
    this.currentVoice = voice;
  }

  onFinished(cb: () => void) {
    this.onFinishedCallback = cb;
  }

  get active(): boolean {
    return this.isPlaying || this.queue.length > 0;
  }

  get queueLength(): number {
    return this.queue.length;
  }

  get pendingCount(): number {
    return this.queue.length + (this.isPlaying ? 1 : 0);
  }

  /**
   * Enqueue a sentence to be synthesized and spoken.
   */
  enqueueSentence(sentence: string, abortController?: AbortController) {
    if (!sentence.trim() || abortController?.signal.aborted) return;
    this.interrupted = false;
    this.queue.push({ text: sentence.trim(), abortController });
    if (!this.isPlaying) {
      this.playNext();
    }
  }

  /**
   * Barge-in interruption: immediately stop playback, clear queue, and abort ongoing requests.
   */
  interrupt() {
    this.generation++;
    this.interrupted = true;
    const queued = this.queue;
    this.queue = [];

    this.activePlaybackController?.abort();
    this.activePlaybackController = null;
    this.activeItemController?.abort();
    this.activeItemController = null;
    for (const item of queued) {
      item.abortController?.abort();
    }

    this.player.stop(true);
    this.isPlaying = false;
  }

  private async playNext() {
    let item: QueueItem | undefined;
    while (this.queue.length > 0) {
      const candidate = this.queue.shift()!;
      if (candidate.abortController?.signal.aborted) continue;
      item = candidate;
      break;
    }

    if (!item) {
      if (!this.interrupted && this.onFinishedCallback) {
        this.onFinishedCallback();
      }
      return;
    }

    const generation = this.generation;
    const playbackController = new AbortController();
    this.activePlaybackController = playbackController;
    this.activeItemController = item.abortController ?? null;
    const signal = item.abortController
      ? AbortSignal.any([item.abortController.signal, playbackController.signal])
      : playbackController.signal;
    this.isPlaying = true;

    try {
      const pcmStream = await voiceServiceClient.synthesize(item.text, {
        engine: this.currentEngine,
        voice: this.currentVoice,
        signal,
      });
      if (generation !== this.generation || signal.aborted) {
        pcmStream.destroy();
        if (generation === this.generation && this.activePlaybackController === playbackController) {
          this.activePlaybackController = null;
          this.activeItemController = null;
          this.isPlaying = false;
          if (!this.interrupted && this.queue.length > 0) {
            this.playNext();
          }
        }
        return;
      }

      // StreamType.Raw expects 48000Hz 16-bit stereo PCM
      const resource = createAudioResource(pcmStream, {
        inputType: StreamType.Raw,
      });

      this.player.play(resource);
    } catch (err: any) {
      if (generation !== this.generation) return;
      if (this.activePlaybackController === playbackController) {
        this.activePlaybackController = null;
        this.activeItemController = null;
      }
      if (err.name === "AbortError" || signal.aborted) {
        // Aborted due to barge-in or item cancellation, do not report as error
        this.isPlaying = false;
        if (!this.interrupted && this.queue.length > 0) {
          this.playNext();
        }
        return;
      }
      console.error(`[Speaker] Failed to synthesize/play sentence "${item.text}":`, err.message);
      this.isPlaying = false;
      this.playNext();
    }
  }
}

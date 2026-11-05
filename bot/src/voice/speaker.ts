import {
  createAudioPlayer,
  createAudioResource,
  AudioPlayerStatus,
  AudioPlayer,
  StreamType,
} from "@discordjs/voice";
import { Readable } from "node:stream";
import { voiceServiceClient } from "../voice-client.js";

export class Speaker {
  public player: AudioPlayer;
  private queue: string[] = [];
  private isPlaying: boolean = false;
  private abortController: AbortController | null = null;
  private onFinishedCallback?: () => void;
  private currentVoice?: string;
  private currentEngine?: string;

  constructor() {
    this.player = createAudioPlayer();

    this.player.on(AudioPlayerStatus.Idle, () => {
      this.isPlaying = false;
      this.playNext();
    });

    this.player.on("error", (error) => {
      console.error("[Speaker] Audio player error:", error.message);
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

  /**
   * Enqueue a sentence to be synthesized and spoken.
   */
  enqueueSentence(sentence: string, abortController?: AbortController) {
    if (!sentence.trim()) return;
    if (abortController) {
      this.abortController = abortController;
    }
    this.queue.push(sentence.trim());
    if (!this.isPlaying) {
      this.playNext();
    }
  }

  /**
   * Barge-in interruption: immediately stop playback, clear queue, and abort ongoing requests.
   */
  interrupt() {
    if (!this.active) return;
    console.log("[Speaker] Barge-in! Interrupting playback and clearing queue.");

    this.queue = [];
    if (this.abortController) {
      this.abortController.abort();
      this.abortController = null;
    }

    this.player.stop(true);
    this.isPlaying = false;
  }

  private async playNext() {
    if (this.queue.length === 0) {
      if (this.onFinishedCallback) {
        this.onFinishedCallback();
      }
      return;
    }

    const sentence = this.queue.shift()!;
    this.isPlaying = true;

    try {
      const pcmStream = await voiceServiceClient.synthesize(sentence, {
        engine: this.currentEngine,
        voice: this.currentVoice,
        signal: this.abortController?.signal,
      });

      // StreamType.Raw expects 48000Hz 16-bit stereo PCM
      const resource = createAudioResource(pcmStream, {
        inputType: StreamType.Raw,
      });

      this.player.play(resource);
    } catch (err: any) {
      if (err.name === "AbortError" || this.abortController?.signal.aborted) {
        // Aborted due to barge-in, do not report as error
        this.isPlaying = false;
        return;
      }
      console.error(`[Speaker] Failed to synthesize/play sentence "${sentence}":`, err.message);
      this.isPlaying = false;
      this.playNext();
    }
  }
}

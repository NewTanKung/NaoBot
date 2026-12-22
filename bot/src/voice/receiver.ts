import { VoiceConnection, EndBehaviorType } from "@discordjs/voice";
import prism from "prism-media";
import { downsample48kStereoTo16kMono } from "./audio.js";
import { voiceServiceClient } from "../voice-client.js";

export type UtteranceHandler = (userId: string, transcript: string) => Promise<void>;
export type BargeInHandler = (userId: string) => void;

const BARGE_IN_MIN_BYTES = 48_000; // ~250ms of 48kHz 16-bit stereo PCM (192,000 bytes/sec)
const BARGE_IN_RMS_THRESHOLD = 500; // ~0.015 normalized amplitude

function chunkRmsInt16(buf: Buffer): number {
  const frameCount = Math.floor(buf.length / 4);
  if (frameCount === 0) return 0;
  let sumSq = 0;
  for (let i = 0; i < frameCount; i++) {
    const sample = buf.readInt16LE(i * 4);
    sumSq += sample * sample;
  }
  return Math.sqrt(sumSq / frameCount);
}

export class VoiceReceiverManager {
  private connection: VoiceConnection;
  private onUtterance: UtteranceHandler;
  private onBargeIn?: BargeInHandler;
  private speakingUsers: Set<string> = new Set();
  private stopped = new AbortController();
  private streams = new Set<{ destroy(): unknown }>();
  private onSpeaking = (userId: string) => {
    if (this.stopped.signal.aborted) return;
    this.subscribeToUser(userId);
  };

  constructor(
    connection: VoiceConnection,
    onUtterance: UtteranceHandler,
    onBargeIn?: BargeInHandler
  ) {
    this.connection = connection;
    this.onUtterance = onUtterance;
    this.onBargeIn = onBargeIn;
    this.init();
  }

  private init() {
    const receiver = this.connection.receiver;

    receiver.speaking.on("start", this.onSpeaking);
  }

  destroy(): void {
    this.stopped.abort();
    this.connection.receiver.speaking.off("start", this.onSpeaking);
    for (const stream of this.streams) stream.destroy();
    this.streams.clear();
    this.speakingUsers.clear();
  }

  private subscribeToUser(userId: string) {
    if (this.speakingUsers.has(userId)) return;
    this.speakingUsers.add(userId);

    const receiver = this.connection.receiver;
    const opusStream = receiver.subscribe(userId, {
      end: {
        behavior: EndBehaviorType.AfterSilence,
        duration: 700, // 700ms silence marks end of utterance
      },
    });

    // Decode Opus -> 48000Hz 16-bit stereo PCM
    const decoder = new prism.opus.Decoder({
      rate: 48000,
      channels: 2,
      frameSize: 960,
    });

    const pcmChunks: Buffer[] = [];
    let audibleBytes = 0;
    let bargeInFired = false;
    this.streams.add(opusStream);
    this.streams.add(decoder);
    const cleanup = () => {
      this.speakingUsers.delete(userId);
      this.streams.delete(opusStream);
      this.streams.delete(decoder);
    };
    opusStream.once("close", () => { cleanup(); decoder.destroy(); });
    opusStream.on("error", (err) => {
      console.warn(`[VoiceReceiver] Receive error for ${userId}:`, err.message);
      cleanup();
      decoder.destroy();
    });

    opusStream.pipe(decoder);

    decoder.on("data", (chunk: Buffer) => {
      pcmChunks.push(chunk);
      if (!bargeInFired && this.onBargeIn && chunkRmsInt16(chunk) >= BARGE_IN_RMS_THRESHOLD) {
        audibleBytes += chunk.length;
        if (audibleBytes >= BARGE_IN_MIN_BYTES) {
          bargeInFired = true;
          this.onBargeIn(userId);
        }
      }
    });

    decoder.on("error", (err) => {
      console.warn(`[VoiceReceiver] Opus decoder error for user ${userId}:`, err.message);
    });

    opusStream.on("end", async () => {
      this.speakingUsers.delete(userId);

      if (this.stopped.signal.aborted || pcmChunks.length === 0) return;

      const totalPcm48k = Buffer.concat(pcmChunks);
      // Duration check: 48000 samples/sec * 4 bytes/sample = 192,000 bytes/sec
      const durationSec = totalPcm48k.length / 192000;

      // Ignore noise shorter than 0.2s (allow short wake words like "นาโอะ")
      if (durationSec < 0.2) {
        return;
      }

      try {
        const pcm16k = downsample48kStereoTo16kMono(totalPcm48k);
        const sttResult = await voiceServiceClient.transcribe(pcm16k, "th", this.stopped.signal);
        if (this.stopped.signal.aborted) return;

        const text = sttResult.text.trim();
        console.log(`[VoiceReceiver] 🎙️ Audio received (${durationSec.toFixed(2)}s) from user ${userId} -> STT: "${text || "(silence/empty)"}"`);
        if (text) {
          await this.onUtterance(userId, text);
        }
      } catch (err: any) {
        console.error(`[VoiceReceiver] STT failed for user ${userId}:`, err.message);
      }
    });
  }
}

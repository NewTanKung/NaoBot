import { VoiceConnection, EndBehaviorType } from "@discordjs/voice";
import prism from "prism-media";
import { downsample48kStereoTo16kMono } from "./audio.js";
import { voiceServiceClient } from "../voice-client.js";

export type UtteranceHandler = (userId: string, transcript: string) => Promise<void>;
export type BargeInHandler = (userId: string) => void;

export class VoiceReceiverManager {
  private connection: VoiceConnection;
  private onUtterance: UtteranceHandler;
  private onBargeIn?: BargeInHandler;
  private speakingUsers: Set<string> = new Set();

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

    receiver.speaking.on("start", (userId) => {
      // Don't listen to bot's own voice
      if (userId === this.connection.joinConfig.channelId) return;

      // Notify potential barge-in
      if (this.onBargeIn) {
        this.onBargeIn(userId);
      }

      this.subscribeToUser(userId);
    });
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

    opusStream.pipe(decoder);

    decoder.on("data", (chunk: Buffer) => {
      pcmChunks.push(chunk);
    });

    decoder.on("error", (err) => {
      console.warn(`[VoiceReceiver] Opus decoder error for user ${userId}:`, err.message);
    });

    opusStream.on("end", async () => {
      this.speakingUsers.delete(userId);

      if (pcmChunks.length === 0) return;

      const totalPcm48k = Buffer.concat(pcmChunks);
      // Duration check: 48000 samples/sec * 4 bytes/sample = 192,000 bytes/sec
      const durationSec = totalPcm48k.length / 192000;

      // Ignore noise shorter than 0.2s (allow short wake words like "นาโอะ")
      if (durationSec < 0.2) {
        return;
      }

      try {
        const pcm16k = downsample48kStereoTo16kMono(totalPcm48k);
        const sttResult = await voiceServiceClient.transcribe(pcm16k, "th");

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

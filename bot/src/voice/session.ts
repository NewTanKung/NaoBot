import {
  joinVoiceChannel,
  VoiceConnection,
  VoiceConnectionStatus,
  entersState,
} from "@discordjs/voice";
import { VoiceBasedChannel, TextBasedChannel, User } from "discord.js";
import { Speaker, MAX_SPEAKER_QUEUE } from "./speaker.js";
import { VoiceReceiverManager } from "./receiver.js";
import { WakeWordDetector } from "./wakeword.js";
import { SentenceSplitter } from "../llm/sentence-splitter.js";
import { runTurn } from "../llm/conversation.js";
import { getGuildSettings } from "../memory/history.js";
import { config } from "../config.js";
import { conversationKey, discordDisplayName } from "../memory/context.js";
import { StreamingMessageUpdater } from "../discord/discord-text.js";
import { MusicPlayer } from "../music/player.js";
import { buildMusicCardMessage } from "../music/card.js";

export type VoiceSessionMode = "ai" | "music" | "tts";

const MUSIC_IDLE_LEAVE_MS = 180_000;

export class VoiceSession {
  public guildId: string;
  public voiceChannel: VoiceBasedChannel;
  public textChannel?: TextBasedChannel;
  public mode: VoiceSessionMode;
  public connection: VoiceConnection;
  public speaker: Speaker;
  public wakeword: WakeWordDetector;
  public musicPlayer?: MusicPlayer;
  private receiverManager?: VoiceReceiverManager;
  private autoLeaveTimer?: NodeJS.Timeout;
  private musicIdleTimer?: NodeJS.Timeout;
  private currentCardMessage: { edit(payload: any): Promise<any> } | null = null;
  private cardChain: Promise<void> = Promise.resolve();
  private currentAbortController: AbortController | null = null;
  private lastSpeakingUserId: string | null = null;
  private destroyed = false;

  constructor(
    voiceChannel: VoiceBasedChannel,
    textChannel?: TextBasedChannel,
    mode: VoiceSessionMode = "ai"
  ) {
    this.guildId = voiceChannel.guild.id;
    this.voiceChannel = voiceChannel;
    this.textChannel = textChannel;
    this.mode = mode;
    this.speaker = new Speaker();
    this.wakeword = new WakeWordDetector();

    // Load guild TTS settings
    const settings = getGuildSettings(this.guildId);
    if (settings) {
      this.speaker.setVoiceConfig(settings.ttsEngine, settings.ttsVoice);
    }

    // Connect to Discord Voice Channel
    this.connection = joinVoiceChannel({
      channelId: voiceChannel.id,
      guildId: this.guildId,
      adapterCreator: voiceChannel.guild.voiceAdapterCreator,
      selfDeaf: mode === "music" || mode === "tts",
      selfMute: false,
    });

    this.connection.on("stateChange", (oldState, newState) => {
      console.log(`[VoiceSession] Connection state changed: ${oldState.status} -> ${newState.status}`);
    });

    if (mode === "music") {
      this.initMusicPlayer();
    } else {
      this.connection.subscribe(this.speaker.player);
    }
  }

  private clearMusicIdleTimer(): void {
    if (this.musicIdleTimer) {
      clearTimeout(this.musicIdleTimer);
      this.musicIdleTimer = undefined;
    }
  }

  private startMusicIdleTimer(): void {
    if (this.destroyed || this.mode !== "music") return;
    this.clearMusicIdleTimer();
    console.log(`[VoiceSession] Music queue idle. Leaving in 3 minutes...`);
    this.musicIdleTimer = setTimeout(() => {
      this.destroy();
    }, MUSIC_IDLE_LEAVE_MS);
  }

  private enqueueCardOp(fn: () => Promise<void>): void {
    this.cardChain = (this.cardChain ?? Promise.resolve()).then(fn).catch((err) => {
      console.warn("[VoiceSession] Music card update failed:", err?.message ?? err);
    });
  }

  public setMusicTextChannel(textChannel?: TextBasedChannel): void {
    if (textChannel) {
      this.textChannel = textChannel;
    }
  }

  private initMusicPlayer(): void {
    if (!this.musicPlayer) {
      this.musicPlayer = new MusicPlayer({
        onIdle: () => {
          this.startMusicIdleTimer();
        },
        onTrackStart: (track, snapshot) => {
          this.clearMusicIdleTimer();
          const channel = this.textChannel;
          if (channel && "send" in channel) {
            const payload = buildMusicCardMessage({
              state: "playing",
              track,
              elapsedSec: 0,
              repeatMode: snapshot.repeatMode,
              queue: snapshot.queue,
            });
            this.enqueueCardOp(async () => {
              const sent = await (channel as any).send(payload);
              this.currentCardMessage = sent;
            });
          }
        },
        onStateChange: (snapshot) => {
          const track = snapshot.current;
          if (!track) return;
          const payload = buildMusicCardMessage({
            state: snapshot.status === "paused" ? "paused" : "playing",
            track,
            elapsedSec: snapshot.elapsedSec,
            repeatMode: snapshot.repeatMode,
            queue: snapshot.queue,
          });
          this.enqueueCardOp(async () => {
            if (!this.currentCardMessage) return;
            await this.currentCardMessage.edit(payload);
          });
        },
        onTrackEnd: (track, reason, elapsedSec, snapshot) => {
          const payload = buildMusicCardMessage({
            state: reason,
            track,
            elapsedSec,
            repeatMode: snapshot.repeatMode,
            queue: snapshot.queue,
          });
          this.enqueueCardOp(async () => {
            const msg = this.currentCardMessage;
            this.currentCardMessage = null;
            if (!msg) return;
            await msg.edit(payload);
          });
        },
        onTrackError: (track, error) => {
          if (this.textChannel && "send" in this.textChannel) {
            (this.textChannel as any)
              .send(`⚠️ เล่นเพลง **${track.title}** ไม่สำเร็จ: ${error.message}`)
              .catch(() => {});
          }
        },
      });
    }
    this.connection.subscribe(this.musicPlayer.player);
  }

  switchToMusicMode(textChannel?: TextBasedChannel): void {
    if (textChannel) {
      this.textChannel = textChannel;
    }
    if (this.mode === "music") return;

    console.log(`[VoiceSession] Switching guild ${this.guildId} from ${this.mode} mode to MUSIC mode (disabling STT & TTS)`);
    // Abort any running LLM generation and stop TTS playback
    this.currentAbortController?.abort();
    this.currentAbortController = null;
    this.speaker.interrupt();

    // Completely tear down voice receiver (no listening / wake word / barge-in)
    this.receiverManager?.destroy();
    this.receiverManager = undefined;

    // Self-deafen so Discord stops routing user audio to the bot
    this.connection = joinVoiceChannel({
      channelId: this.voiceChannel.id,
      guildId: this.guildId,
      adapterCreator: this.voiceChannel.guild.voiceAdapterCreator,
      selfDeaf: true,
      selfMute: false,
    });

    this.mode = "music";
    this.initMusicPlayer();
    this.startMusicIdleTimer();
  }

  switchToAiMode(textChannel?: TextBasedChannel): void {
    if (textChannel) {
      this.textChannel = textChannel;
    }
    if (this.mode === "ai") return;
    if (this.mode === "music") {
      throw new Error("ตอนนี้นาโอะอยู่ในโหมดเล่นเพลง กรุณาใช้ /leave ก่อนเพื่อกลับโหมดคุยเสียง");
    }

    console.log(`[VoiceSession] Switching guild ${this.guildId} from ${this.mode} mode to AI mode (enabling STT & follow-up)`);
    this.connection = joinVoiceChannel({
      channelId: this.voiceChannel.id,
      guildId: this.guildId,
      adapterCreator: this.voiceChannel.guild.voiceAdapterCreator,
      selfDeaf: false,
      selfMute: false,
    });

    this.mode = "ai";
    this.connection.subscribe(this.speaker.player);
    this.initAiReceiver();
  }

  private initAiReceiver(): void {
    this.receiverManager?.destroy();
    // Initialize receiver with barge-in and utterance callbacks
    this.receiverManager = new VoiceReceiverManager(
      this.connection,
      (userId, text) => this.handleUtterance(userId, text),
      (userId) => this.handleBargeIn(userId)
    );

    this.speaker.onFinished(() => {
      if (this.mode === "music" || this.mode === "tts") return;
      // Bot finished speaking -> start follow-up window from this exact moment!
      if (this.lastSpeakingUserId) {
        console.log(`[VoiceSession] 👂 Bot finished speaking. Follow-up window activated for user ${this.lastSpeakingUserId} (${config.FOLLOWUP_WINDOW_SEC}s)`);
        this.wakeword.recordBotSpoke(this.lastSpeakingUserId);
      }
    });
  }

  async start(): Promise<void> {
    try {
      await entersState(this.connection, VoiceConnectionStatus.Ready, 20_000);
      console.log(`[VoiceSession] Connected and ready in voice channel "${this.voiceChannel.name}" (mode: ${this.mode})`);
    } catch (err) {
      this.connection.destroy();
      throw new Error(`Failed to join voice channel within 20s: ${err}`);
    }

    if (this.mode === "ai") {
      this.initAiReceiver();
    } else if (this.mode === "music") {
      this.startMusicIdleTimer();
    }

    this.connection.on(VoiceConnectionStatus.Disconnected, async () => {
      try {
        await Promise.race([
          entersState(this.connection, VoiceConnectionStatus.Signalling, 5_000),
          entersState(this.connection, VoiceConnectionStatus.Connecting, 5_000),
        ]);
      } catch {
        this.destroy();
      }
    });
  }

  private handleBargeIn(userId: string) {
    if (this.mode === "music" || this.mode === "tts") return;
    if (this.lastSpeakingUserId && userId !== this.lastSpeakingUserId) return;
    if (this.active) {
      console.log(`[VoiceSession] ✋ Barge-in from user ${userId}, interrupting current turn`);
    }
    this.interrupt();
  }

  speakText(text: string): { queuedSentences: number; queueLength: number } {
    if (this.destroyed) {
      throw new Error("เซสชันเสียงถูกปิดไปแล้ว");
    }
    if (this.mode === "music") {
      throw new Error("ตอนนี้นาโอะกำลังอยู่ในโหมดเล่นเพลง กรุณาใช้ /leave ก่อนค่ะ");
    }
    const splitter = new SentenceSplitter();
    const sentences = [...splitter.push(text), ...splitter.flush()];
    if (sentences.length === 0) {
      throw new Error("ไม่พบข้อความที่สามารถอ่านออกเสียงได้");
    }
    if (this.speaker.queueLength + sentences.length > MAX_SPEAKER_QUEUE) {
      throw new Error(
        `คิวข้อความพูดเต็มแล้ว (สูงสุด ${MAX_SPEAKER_QUEUE} ประโยค) กรุณารอสักครู่หรือใช้ /stop เพื่อล้างคิว`
      );
    }
    for (const sentence of sentences) {
      this.speaker.enqueueSentence(sentence);
    }
    return {
      queuedSentences: sentences.length,
      queueLength: this.speaker.pendingCount,
    };
  }

  get active(): boolean {
    if (this.mode === "music") {
      return this.musicPlayer?.active ?? false;
    }
    return this.speaker.active || Boolean(this.currentAbortController && !this.currentAbortController.signal.aborted);
  }

  interrupt(): void {
    if (this.mode === "music") {
      this.musicPlayer?.stop();
      this.startMusicIdleTimer();
      return;
    }
    this.currentAbortController?.abort();
    this.currentAbortController = null;
    this.speaker.interrupt();
  }

  private async handleUtterance(userId: string, transcript: string) {
    if (this.destroyed || this.mode === "music" || this.mode === "tts") return;
    // 1. Check wake word or active follow-up window
    const check = this.wakeword.check(transcript, userId);
    if (!check.detected) {
      console.log(`[VoiceSession] 💤 Dropped: No wakeword in "${transcript}" from user ${userId} (outside follow-up window)`);
      return;
    }

    console.log(`[VoiceSession] 🎯 WakeWord detected (${check.reason}) from user ${userId}: "${transcript}" -> Query: "${check.query}"`);
    this.lastSpeakingUserId = userId;
    this.interrupt();
    const controller = new AbortController();
    this.currentAbortController = controller;
    const currentSignal = controller.signal;

    // Fetch user details
    let userName = "User";
    try {
      const member = await this.voiceChannel.guild.members.fetch(userId);
      userName = discordDisplayName(member.user, member);
    } catch {
      userName = `User_${userId.slice(-4)}`;
    }
    if (currentSignal.aborted || this.destroyed) return;

    // Post user utterance transcript to text channel
    if (this.textChannel && "send" in this.textChannel) {
      (this.textChannel as any).send(`🎙️ **${userName}**: ${transcript}`).catch(() => {});
    }

    const channelKey = conversationKey(this.guildId, this.voiceChannel.id, userId);
    const splitter = new SentenceSplitter();
    const updater = this.textChannel ? new StreamingMessageUpdater(this.textChannel) : undefined;

    try {
      await updater?.start();
      const turnGen = runTurn({
        channelKey,
        guildId: this.guildId,
        channelId: this.voiceChannel.id,
        userId,
        userName,
        text: check.query,
        mode: "voice",
        signal: currentSignal,
        onState: updater ? state => updater.setState(state) : undefined,
      });

      for await (const chunk of turnGen) {
        if (currentSignal.aborted) break;
        await updater?.append(chunk);
        const sentences = splitter.push(chunk);
        for (const s of sentences) {
          this.speaker.enqueueSentence(s, controller);
        }
      }

      // Flush remaining sentences
      if (currentSignal.aborted) { await updater?.cancel(); return; }
      const remaining = splitter.flush();
      for (const s of remaining) {
        this.speaker.enqueueSentence(s, controller);
      }

      await updater?.finish();
    } catch (err: any) {
      if (err.name === "AbortError" || currentSignal.aborted) {
        console.log("[VoiceSession] ⏹️ Voice turn aborted before completion");
        await updater?.cancel().catch(() => {});
        return;
      }
      console.error("[VoiceSession] Error generating voice turn:", err);
      await updater?.fail(err).catch(() => {});
    } finally {
      if (this.currentAbortController === controller) this.currentAbortController = null;
    }
  }

  checkEmptyChannel(): void {
    // Count humans in voice channel
    const humans = this.voiceChannel.members.filter((m) => !m.user.bot);
    if (humans.size === 0) {
      if (!this.autoLeaveTimer) {
        console.log(`[VoiceSession] Channel empty. Leaving in 60 seconds...`);
        this.autoLeaveTimer = setTimeout(() => {
          this.destroy();
        }, 60_000);
      }
    } else {
      if (this.autoLeaveTimer) {
        clearTimeout(this.autoLeaveTimer);
        this.autoLeaveTimer = undefined;
      }
    }
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    if (this.autoLeaveTimer) {
      clearTimeout(this.autoLeaveTimer);
    }
    this.clearMusicIdleTimer();
    this.currentAbortController?.abort();
    this.currentAbortController = null;
    this.speaker.interrupt();
    this.musicPlayer?.destroy();
    this.receiverManager?.destroy();
    try {
      this.connection.destroy();
    } catch {}
    activeVoiceSessions.delete(this.guildId);
    console.log(`[VoiceSession] Destroyed voice session for guild ${this.guildId}`);
  }
}

// Global active voice sessions map (1 per guild)
export const activeVoiceSessions: Map<string, VoiceSession> = new Map();

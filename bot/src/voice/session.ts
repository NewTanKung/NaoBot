import {
  joinVoiceChannel,
  VoiceConnection,
  VoiceConnectionStatus,
  entersState,
} from "@discordjs/voice";
import { VoiceBasedChannel, TextBasedChannel, User } from "discord.js";
import { Speaker } from "./speaker.js";
import { VoiceReceiverManager } from "./receiver.js";
import { WakeWordDetector } from "./wakeword.js";
import { SentenceSplitter } from "../llm/sentence-splitter.js";
import { runTurn } from "../llm/conversation.js";
import { getGuildSettings } from "../memory/history.js";
import { config } from "../config.js";

export class VoiceSession {
  public guildId: string;
  public voiceChannel: VoiceBasedChannel;
  public textChannel?: TextBasedChannel;
  public connection: VoiceConnection;
  public speaker: Speaker;
  public wakeword: WakeWordDetector;
  private receiverManager?: VoiceReceiverManager;
  private autoLeaveTimer?: NodeJS.Timeout;
  private currentAbortController: AbortController | null = null;
  private lastSpeakingUserId: string | null = null;

  constructor(voiceChannel: VoiceBasedChannel, textChannel?: TextBasedChannel) {
    this.guildId = voiceChannel.guild.id;
    this.voiceChannel = voiceChannel;
    this.textChannel = textChannel;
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
      selfDeaf: false,
      selfMute: false,
    });

    this.connection.on("stateChange", (oldState, newState) => {
      console.log(`[VoiceSession] Connection state changed: ${oldState.status} -> ${newState.status}`);
    });

    this.connection.subscribe(this.speaker.player);
  }

  async start(): Promise<void> {
    try {
      await entersState(this.connection, VoiceConnectionStatus.Ready, 20_000);
      console.log(`[VoiceSession] Connected and ready in voice channel "${this.voiceChannel.name}"`);
    } catch (err) {
      this.connection.destroy();
      throw new Error(`Failed to join voice channel within 20s: ${err}`);
    }

    // Initialize receiver with barge-in and utterance callbacks
    this.receiverManager = new VoiceReceiverManager(
      this.connection,
      (userId, text) => this.handleUtterance(userId, text),
      (userId) => this.handleBargeIn(userId)
    );

    this.speaker.onFinished(() => {
      // Bot finished speaking -> start follow-up window from this exact moment!
      if (this.lastSpeakingUserId) {
        console.log(`[VoiceSession] 👂 Bot finished speaking. Follow-up window activated for user ${this.lastSpeakingUserId} (${config.FOLLOWUP_WINDOW_SEC}s)`);
        this.wakeword.recordBotSpoke(this.lastSpeakingUserId);
      }
    });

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
    if (this.speaker.active) {
      this.speaker.interrupt();
    }
  }

  private async handleUtterance(userId: string, transcript: string) {
    // 1. Check wake word or active follow-up window
    const check = this.wakeword.check(transcript, userId);
    if (!check.detected) {
      console.log(`[VoiceSession] 💤 Dropped: No wakeword in "${transcript}" from user ${userId} (outside follow-up window)`);
      return;
    }

    console.log(`[VoiceSession] 🎯 WakeWord detected (${check.reason}) from user ${userId}: "${transcript}" -> Query: "${check.query}"`);
    this.lastSpeakingUserId = userId;

    // Fetch user details
    let userName = "User";
    try {
      const member = await this.voiceChannel.guild.members.fetch(userId);
      userName = member.displayName || member.user.username;
    } catch {
      userName = `User_${userId.slice(-4)}`;
    }

    // Post user utterance transcript to text channel
    if (this.textChannel && "send" in this.textChannel) {
      (this.textChannel as any).send(`🎙️ **${userName}**: ${transcript}`).catch(() => {});
    }

    // Cancel any previous turn
    if (this.currentAbortController) {
      this.currentAbortController.abort();
    }
    this.currentAbortController = new AbortController();
    const currentSignal = this.currentAbortController.signal;

    const channelKey = `${this.guildId}:${this.voiceChannel.id}`;
    const splitter = new SentenceSplitter();
    let accumulatedBotReply = "";

    try {
      const turnGen = runTurn({
        channelKey,
        guildId: this.guildId,
        channelId: this.voiceChannel.id,
        userId,
        userName,
        text: check.query,
        mode: "voice",
        signal: currentSignal,
      });

      for await (const chunk of turnGen) {
        if (currentSignal.aborted) break;
        accumulatedBotReply += chunk;
        const sentences = splitter.push(chunk);
        for (const s of sentences) {
          this.speaker.enqueueSentence(s, this.currentAbortController);
        }
      }

      // Flush remaining sentences
      const remaining = splitter.flush();
      for (const s of remaining) {
        this.speaker.enqueueSentence(s, this.currentAbortController);
      }

      // Post bot reply transcript to text channel
      if (this.textChannel && "send" in this.textChannel && accumulatedBotReply.trim()) {
        (this.textChannel as any).send(`🤖 **${config.BOT_NAME}**: ${accumulatedBotReply.trim()}`).catch(() => {});
      }
    } catch (err: any) {
      if (err.name === "AbortError" || currentSignal.aborted) {
        return;
      }
      console.error("[VoiceSession] Error generating voice turn:", err);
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
    if (this.autoLeaveTimer) {
      clearTimeout(this.autoLeaveTimer);
    }
    this.speaker.interrupt();
    try {
      this.connection.destroy();
    } catch {}
    activeVoiceSessions.delete(this.guildId);
    console.log(`[VoiceSession] Destroyed voice session for guild ${this.guildId}`);
  }
}

// Global active voice sessions map (1 per guild)
export const activeVoiceSessions: Map<string, VoiceSession> = new Map();

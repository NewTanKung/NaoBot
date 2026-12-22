import { ChatInputCommandInteraction, SlashCommandBuilder } from "discord.js";
import { activeVoiceSessions } from "../../voice/session.js";
import {
  getGuildMusicState,
  pauseGuildMusic,
  resumeGuildMusic,
  setGuildMusicRepeat,
  skipGuildMusic,
} from "../../services/bot-control.js";
import type { RepeatMode } from "../../music/types.js";

function formatDuration(sec?: number | null): string {
  if (!sec || !Number.isFinite(sec) || sec <= 0) return "";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return ` (${m}:${String(s).padStart(2, "0")})`;
}

export const skipCommand = {
  data: new SlashCommandBuilder()
    .setName("skip")
    .setDescription("ข้ามเพลงที่กำลังเล่นอยู่"),

  async execute(interaction: ChatInputCommandInteraction) {
    const guildId = interaction.guildId!;
    const session = activeVoiceSessions.get(guildId);
    if (!session || session.mode !== "music") {
      await interaction.reply({
        content: "ตอนนี้นาโอะไม่ได้อยู่ในโหมดเล่นเพลงค่ะ",
        ephemeral: true,
      });
      return;
    }
    const skipped = skipGuildMusic(guildId);
    if (!skipped) {
      await interaction.reply({
        content: "ไม่มีเพลงที่กำลังเล่นอยู่ค่ะ",
        ephemeral: true,
      });
      return;
    }
    await interaction.reply({
      content: `⏭️ ข้ามเพลง **${skipped.title}** แล้วค่ะ`,
      ephemeral: true,
    });
  },
};

export const pauseCommand = {
  data: new SlashCommandBuilder()
    .setName("pause")
    .setDescription("พักการเล่นเพลงชั่วคราว"),

  async execute(interaction: ChatInputCommandInteraction) {
    const guildId = interaction.guildId!;
    const session = activeVoiceSessions.get(guildId);
    if (!session || session.mode !== "music") {
      await interaction.reply({
        content: "ตอนนี้นาโอะไม่ได้อยู่ในโหมดเล่นเพลงค่ะ",
        ephemeral: true,
      });
      return;
    }
    if (!pauseGuildMusic(guildId)) {
      await interaction.reply({
        content: "ไม่สามารถพักเพลงได้ (อาจไม่ได้กำลังเล่นอยู่)",
        ephemeral: true,
      });
      return;
    }
    await interaction.reply({ content: "⏸️ พักเพลงชั่วคราวแล้วค่ะ", ephemeral: true });
  },
};

export const resumeCommand = {
  data: new SlashCommandBuilder()
    .setName("resume")
    .setDescription("เล่นเพลงต่อจากที่พักไว้"),

  async execute(interaction: ChatInputCommandInteraction) {
    const guildId = interaction.guildId!;
    const session = activeVoiceSessions.get(guildId);
    if (!session || session.mode !== "music") {
      await interaction.reply({
        content: "ตอนนี้นาโอะไม่ได้อยู่ในโหมดเล่นเพลงค่ะ",
        ephemeral: true,
      });
      return;
    }
    if (!resumeGuildMusic(guildId)) {
      await interaction.reply({
        content: "ไม่มีเพลงที่ถูกพักไว้อยู่ค่ะ",
        ephemeral: true,
      });
      return;
    }
    await interaction.reply({ content: "▶️ เล่นเพลงต่อแล้วค่ะ", ephemeral: true });
  },
};

export const repeatCommand = {
  data: new SlashCommandBuilder()
    .setName("repeat")
    .setDescription("ตั้งค่าโหมดเล่นซ้ำ (Off / Track / Queue)")
    .addStringOption((opt) =>
      opt
        .setName("mode")
        .setDescription("เลือกโหมดเล่นซ้ำ")
        .setRequired(true)
        .addChoices(
          { name: "Off (ปิด)", value: "off" },
          { name: "Track (วนเพลงเดียว)", value: "track" },
          { name: "Queue (วนทั้งคิว)", value: "queue" },
        ),
    ),

  async execute(interaction: ChatInputCommandInteraction) {
    const guildId = interaction.guildId!;
    const session = activeVoiceSessions.get(guildId);
    if (!session || session.mode !== "music") {
      await interaction.reply({
        content: "ตอนนี้นาโอะไม่ได้อยู่ในโหมดเล่นเพลงค่ะ",
        ephemeral: true,
      });
      return;
    }
    const mode = interaction.options.getString("mode", true) as RepeatMode;
    setGuildMusicRepeat(guildId, mode);
    const label =
      mode === "track" ? "REPEAT TRACK" : mode === "queue" ? "REPEAT QUEUE" : "REPEAT OFF";
    await interaction.reply({
      content: `🔁 ตั้งค่าโหมดเล่นซ้ำเป็น **${label}** แล้วค่ะ`,
      ephemeral: true,
    });
  },
};

export const queueCommand = {
  data: new SlashCommandBuilder()
    .setName("queue")
    .setDescription("แสดงรายการคิวเพลงปัจจุบัน"),

  async execute(interaction: ChatInputCommandInteraction) {
    const guildId = interaction.guildId!;
    const state = getGuildMusicState(guildId);
    if (!state || (!state.current && state.queue.length === 0)) {
      await interaction.reply({
        content: "ตอนนี้ยังไม่มีเพลงในคิวค่ะ ใช้ `/play youtube` หรือ `/play mp3` เพื่อเพิ่มเพลงได้เลย",
        ephemeral: true,
      });
      return;
    }

    const lines: string[] = [];
    if (state.current) {
      const icon = state.status === "paused" ? "⏸️" : "🎵";
      const src = state.current.source === "youtube" ? "YouTube" : "MP3";
      lines.push(
        `${icon} **กำลังเล่น:** ${state.current.title}${formatDuration(state.current.durationSec)} [${src}] — ขอโดย ${state.current.requestedBy.name}`,
      );
    }

    if (state.queue.length > 0) {
      lines.push("\n**คิวถัดไป:**");
      const preview = state.queue.slice(0, 15);
      preview.forEach((track, idx) => {
        const src = track.source === "youtube" ? "YT" : "MP3";
        lines.push(
          `${idx + 1}. ${track.title}${formatDuration(track.durationSec)} [${src}] — ${track.requestedBy.name}`,
        );
      });
      if (state.queue.length > 15) {
        lines.push(`… และอีก ${state.queue.length - 15} เพลง`);
      }
    }

    await interaction.reply({ content: lines.join("\n").slice(0, 1950) });
  },
};

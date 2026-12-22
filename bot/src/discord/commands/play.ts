import {
  AutocompleteInteraction,
  ChatInputCommandInteraction,
  GuildMember,
  SlashCommandBuilder,
} from "discord.js";
import { discordDisplayName } from "../../memory/context.js";
import { musicStore } from "../../music/store.js";
import { playMp3InGuild, playYoutubeInGuild } from "../../services/bot-control.js";

function formatDuration(sec?: number | null): string {
  if (!sec || !Number.isFinite(sec) || sec <= 0) return "";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

export const playCommand = {
  data: new SlashCommandBuilder()
    .setName("play")
    .setDescription("เปิดเพลงในห้อง Voice (ปิดการพูดและฟังคำสั่งอัตโนมัติ)")
    .addSubcommand((sub) =>
      sub
        .setName("youtube")
        .setDescription("เล่นเพลงจากลิงก์ YouTube, Playlist (ไม่เกิน 50 เพลง) หรือค้นหาจากชื่อเพลง")
        .addStringOption((opt) =>
          opt
            .setName("query")
            .setDescription("ลิงก์ YouTube หรือชื่อเพลง")
            .setRequired(true)
            .setMaxLength(500),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName("mp3")
        .setDescription("เล่นไฟล์ MP3 ที่อัปโหลดไว้ผ่านหน้าเว็บไซต์")
        .addStringOption((opt) =>
          opt
            .setName("track")
            .setDescription("เลือกเพลง MP3 จากคลังของเซิร์ฟเวอร์")
            .setRequired(true)
            .setAutocomplete(true),
        ),
    ),

  async autocomplete(interaction: AutocompleteInteraction) {
    if (!interaction.guildId) {
      await interaction.respond([]);
      return;
    }
    const focused = interaction.options.getFocused(true);
    if (focused.name !== "track") {
      await interaction.respond([]);
      return;
    }
    const matches = musicStore.searchTracks(
      interaction.guildId,
      String(focused.value ?? ""),
      25,
    );
    await interaction.respond(
      matches.map((track) => {
        const dur = formatDuration(track.durationSec);
        const label = dur ? `${track.title} (${dur})` : track.title;
        return {
          name: label.slice(0, 100),
          value: track.id,
        };
      }),
    );
  },

  async execute(interaction: ChatInputCommandInteraction) {
    if (!interaction.guild || !interaction.guildId) {
      await interaction.reply({
        content: "⚠️ คำสั่งเล่นเพลงใช้ได้เฉพาะในเซิร์ฟเวอร์เท่านั้นค่ะ",
        ephemeral: true,
      });
      return;
    }

    const sub = interaction.options.getSubcommand();
    const member = interaction.member as GuildMember | null;
    const userName = discordDisplayName(interaction.user, member ?? undefined);

    await interaction.deferReply({ ephemeral: true });

    try {
      if (sub === "youtube") {
        const query = interaction.options.getString("query", true);
        const result = await playYoutubeInGuild(
          interaction.guild,
          interaction.user.id,
          userName,
          query,
          interaction.channel ?? undefined,
        );
        const channelNote = result.musicChannelId
          ? ` • แจ้งเตือนที่ <#${result.musicChannelId}>`
          : "";
        const note = result.switchedFromAi
          ? `\n🔇 สลับจากโหมดคุย AI เป็น **โหมดเล่นเพลง** แล้ว (ปิดการพูดและฟังคำสั่ง)${channelNote}`
          : `\n🔇 อยู่ใน **โหมดเล่นเพลง** (ปิดการพูดและฟังคำสั่ง)${channelNote}`;

        if (result.tracks.length === 1) {
          const track = result.tracks[0];
          const prefix = result.startedNow
            ? `🎵 เริ่มเล่น **${track.title}** จาก YouTube ในห้อง **${result.channelName}**`
            : `➕ เพิ่ม **${track.title}** เข้าคิวอันดับ #${result.position}`;
          await interaction.editReply({ content: prefix + note });
        } else {
          const first = result.tracks[0];
          const prefix = result.startedNow
            ? `🎵 เพิ่ม Playlist จำนวน **${result.tracks.length} เพลง** จาก YouTube และเริ่มเล่น **${first.title}** ในห้อง **${result.channelName}**`
            : `➕ เพิ่ม Playlist จำนวน **${result.tracks.length} เพลง** เข้าคิว (เริ่มที่อันดับ #${result.position})`;
          await interaction.editReply({ content: prefix + note });
        }
      } else if (sub === "mp3") {
        const trackId = interaction.options.getString("track", true);
        const result = await playMp3InGuild(
          interaction.guild,
          interaction.user.id,
          userName,
          trackId,
          interaction.channel ?? undefined,
        );
        const channelNote = result.musicChannelId
          ? ` • แจ้งเตือนที่ <#${result.musicChannelId}>`
          : "";
        const note = result.switchedFromAi
          ? `\n🔇 สลับจากโหมดคุย AI เป็น **โหมดเล่นเพลง** แล้ว (ปิดการพูดและฟังคำสั่ง)${channelNote}`
          : `\n🔇 อยู่ใน **โหมดเล่นเพลง** (ปิดการพูดและฟังคำสั่ง)${channelNote}`;
        const prefix = result.startedNow
          ? `🎵 เริ่มเล่น **${result.track.title}** (MP3) ในห้อง **${result.channelName}**`
          : `➕ เพิ่ม **${result.track.title}** (MP3) เข้าคิวอันดับ #${result.position}`;
        await interaction.editReply({ content: prefix + note });
      }
    } catch (err: any) {
      console.error("[PlayCommand] Error:", err);
      await interaction.editReply({
        content: `❌ ${err?.message || "ไม่สามารถเล่นเพลงได้"}`,
      });
    }
  },
};

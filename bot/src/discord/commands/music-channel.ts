import {
  ChannelType,
  ChatInputCommandInteraction,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from "discord.js";
import { getGuildMusicChannel } from "../../memory/history.js";
import { setMusicChannel } from "../../services/bot-control.js";

export const musicChannelCommand = {
  data: new SlashCommandBuilder()
    .setName("music-channel")
    .setDescription("ตั้งค่าห้องแจ้งเตือนสถานะเพลง (Card) เฉพาะสำหรับบอทเพลง")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommand((sub) =>
      sub
        .setName("set")
        .setDescription("กำหนดห้องข้อความสำหรับส่งและอัปเดต Music Card")
        .addChannelOption((opt) =>
          opt
            .setName("channel")
            .setDescription("เลือกห้องข้อความ (Text Channel) ที่ต้องการ")
            .addChannelTypes(ChannelType.GuildText)
            .setRequired(true),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName("clear")
        .setDescription("ยกเลิกห้องแจ้งเตือนเพลงเฉพาะ"),
    )
    .addSubcommand((sub) =>
      sub
        .setName("status")
        .setDescription("ดูห้องแจ้งเตือนเพลงที่ตั้งค่าไว้ในปัจจุบัน"),
    ),

  async execute(interaction: ChatInputCommandInteraction) {
    if (!interaction.guildId || !interaction.guild) {
      await interaction.reply({
        content: "⚠️ คำสั่งนี้สามารถใช้งานได้เฉพาะในเซิร์ฟเวอร์เท่านั้นค่ะ",
        ephemeral: true,
      });
      return;
    }

    const subcommand = interaction.options.getSubcommand();
    const guildId = interaction.guildId;

    if (subcommand === "set") {
      const channel = interaction.options.getChannel("channel", true);
      await setMusicChannel(interaction.guild, channel.id);

      await interaction.reply({
        content:
          `✅ **ตั้งค่าห้องแจ้งเตือนเพลงเรียบร้อยแล้วค่ะ!**\n\n` +
          `📌 **ห้อง:** <#${channel.id}>\n` +
          `🎵 ทุกครั้งที่เล่นเพลง (ทั้งจาก Discord และหน้าเว็บ Dashboard) บอทจะส่งและอัปเดต Music Card ในห้องนี้ค่ะ`,
      });
      return;
    }

    if (subcommand === "clear") {
      await setMusicChannel(interaction.guild, null);
      await interaction.reply({
        content:
          "🧹 **ยกเลิกห้องแจ้งเตือนเพลงเฉพาะเรียบร้อยแล้วค่ะ**\n" +
          "หมายเหตุ: หากต้องการสั่งเล่นเพลงจากหน้าเว็บ Dashboard ต้องตั้งค่าห้องแจ้งเตือนเพลงใหม่ก่อนค่ะ",
      });
      return;
    }

    if (subcommand === "status") {
      const currentChannelId = getGuildMusicChannel(guildId);
      if (currentChannelId) {
        await interaction.reply({
          content: `📌 **ห้องแจ้งเตือนเพลงปัจจุบัน:** <#${currentChannelId}>`,
          ephemeral: true,
        });
      } else {
        await interaction.reply({
          content:
            "ℹ️ **ยังไม่ได้ตั้งค่าห้องแจ้งเตือนเพลงเฉพาะค่ะ**\n(ใช้ `/music-channel set` หรือตั้งค่าในหน้าเว็บแท็บ **เพลง**)",
          ephemeral: true,
        });
      }
    }
  },
};

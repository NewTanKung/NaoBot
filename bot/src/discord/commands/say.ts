import { SlashCommandBuilder, ChatInputCommandInteraction } from "discord.js";
import { checkCooldown } from "../guards.js";
import { MAX_SAY_TEXT_LENGTH, speakTextInGuild } from "../../services/bot-control.js";

const PREVIEW_MAX_LENGTH = 120;

function formatPreview(text: string): string {
  return text.length > PREVIEW_MAX_LENGTH ? `${text.slice(0, PREVIEW_MAX_LENGTH)}…` : text;
}

export const sayCommand = {
  data: new SlashCommandBuilder()
    .setName("say")
    .setDescription("พิมพ์ข้อความให้นาโอะพูดออกเสียงในห้องสนทนาเสียง")
    .addStringOption((opt) =>
      opt
        .setName("text")
        .setDescription("ข้อความที่ต้องการให้นาโอะพูด")
        .setRequired(true)
        .setMinLength(1)
        .setMaxLength(MAX_SAY_TEXT_LENGTH)
    ),

  async execute(interaction: ChatInputCommandInteraction) {
    if (!interaction.guild) {
      await interaction.reply({
        content: "⚠️ คำสั่งนี้ใช้งานได้เฉพาะในเซิร์ฟเวอร์เท่านั้นค่ะ",
        ephemeral: true,
      });
      return;
    }

    if (!checkCooldown(interaction.user.id, 2)) {
      await interaction.reply({
        content: "⏳ กรุณารอสักครู่ก่อนสั่งพูดข้อความถัดไปค่ะ",
        ephemeral: true,
      });
      return;
    }

    const botMember = interaction.guild.members.me;
    if (!botMember) {
      await interaction.reply({
        content: `⚠️ บอทยังไม่ได้อยู่ในเซิร์ฟเวอร์นี้ในฐานะสมาชิก (Bot Member) ค่ะ\n\n👉 กรุณาคลิกลิงก์นี้เพื่อเชิญตัวบอทเข้าสู่เซิร์ฟเวอร์:\nhttps://discord.com/oauth2/authorize?client_id=${interaction.client.user?.id}&permissions=8&scope=bot%20applications.commands`,
        ephemeral: true,
      });
      return;
    }

    const text = interaction.options.getString("text", true);
    await interaction.deferReply({ ephemeral: true });

    try {
      const result = await speakTextInGuild(interaction.guild, interaction.user.id, text, {
        allowExistingChannelWithoutUser: false,
      });
      const preview = formatPreview(result.text);
      const message = result.autoJoined
        ? `🗣️ เข้าห้อง **${result.channelName}** (โหมด TTS) และกำลังพูด: "${preview}"`
        : result.queueLength > result.queuedSentences
          ? `🗣️ เพิ่มเข้าคิวพูดในห้อง **${result.channelName}** แล้ว: "${preview}"`
          : `🗣️ กำลังพูดในห้อง **${result.channelName}**: "${preview}"`;

      await interaction.editReply({ content: message });
    } catch (err: any) {
      console.error("[SayCommand] Error speaking text:", err);
      await interaction.editReply({
        content: `⚠️ ${err?.message || "ไม่สามารถสั่งให้บอทพูดได้ค่ะ"}`,
      });
    }
  },
};

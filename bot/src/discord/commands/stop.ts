import { SlashCommandBuilder, ChatInputCommandInteraction } from "discord.js";
import { activeVoiceSessions } from "../../voice/session.js";
import { stopGuildVoice } from "../../services/bot-control.js";

export const stopCommand = {
  data: new SlashCommandBuilder()
    .setName("stop")
    .setDescription("สั่งให้นาโอะหยุดพูดทันที"),

  async execute(interaction: ChatInputCommandInteraction) {
    const guildId = interaction.guildId!;
    const session = activeVoiceSessions.get(guildId);

    if (!session || !session.active) {
      await interaction.reply({
        content: session?.mode === "music" ? "ไม่มีเพลงที่กำลังเล่นอยู่ค่ะ" : "นาโอะไม่ได้กำลังพูดอยู่ค่ะ",
        ephemeral: true,
      });
      return;
    }

    stopGuildVoice(guildId);
    await interaction.reply({
      content: session.mode === "music"
        ? "🛑 หยุดเล่นเพลงและล้างคิวเรียบร้อยแล้วค่ะ"
        : "🛑 นาโอะหยุดพูดแล้วค่ะ",
    });
  },
};

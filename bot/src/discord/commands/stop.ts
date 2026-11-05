import { SlashCommandBuilder, ChatInputCommandInteraction } from "discord.js";
import { activeVoiceSessions } from "../../voice/session.js";

export const stopCommand = {
  data: new SlashCommandBuilder()
    .setName("stop")
    .setDescription("สั่งให้นาโอหยุดพูดทันที"),

  async execute(interaction: ChatInputCommandInteraction) {
    const guildId = interaction.guildId!;
    const session = activeVoiceSessions.get(guildId);

    if (!session || !session.speaker.active) {
      await interaction.reply({
        content: "นาโอไม่ได้กำลังพูดอยู่ค่ะ",
        ephemeral: true,
      });
      return;
    }

    session.speaker.interrupt();
    await interaction.reply({
      content: "🛑 นาโอหยุดพูดแล้วค่ะ",
    });
  },
};

import { SlashCommandBuilder, ChatInputCommandInteraction } from "discord.js";
import { activeVoiceSessions } from "../../voice/session.js";
import { leaveGuildVoice } from "../../services/bot-control.js";

export const leaveCommand = {
  data: new SlashCommandBuilder()
    .setName("leave")
    .setDescription("ให้นาโอะออกจากห้องสนทนาเสียง"),

  async execute(interaction: ChatInputCommandInteraction) {
    const guildId = interaction.guildId!;
    const session = activeVoiceSessions.get(guildId);

    if (!session) {
      await interaction.reply({
        content: "นาโอะไม่ได้อยู่ในห้องเสียงใดๆ ในเซิร์ฟเวอร์นี้ค่ะ",
        ephemeral: true,
      });
      return;
    }

    const channelName = session.voiceChannel.name;
    leaveGuildVoice(guildId);

    await interaction.reply({
      content: `👋 นาโอะออกจากห้อง **${channelName}** แล้วค่ะ ไว้คุยกันใหม่นะคะ!`,
    });
  },
};

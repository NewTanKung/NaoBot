import { SlashCommandBuilder, ChatInputCommandInteraction } from "discord.js";
import { clearChannelMessages } from "../../memory/history.js";
import { conversationKey } from "../../memory/context.js";

export const resetCommand = {
  data: new SlashCommandBuilder()
    .setName("reset")
    .setDescription("ล้างประวัติการสนทนาในช่องนี้ เพื่อเริ่มคุยหัวข้อใหม่"),

  async execute(interaction: ChatInputCommandInteraction) {
    const channelKey = conversationKey(interaction.guildId, interaction.channelId, interaction.user.id);
    clearChannelMessages(channelKey);

    await interaction.reply({
      content: "🧹 ล้างประวัติการสนทนาในช่องนี้เรียบร้อยแล้วค่ะ! เริ่มคุยเรื่องใหม่ได้เลย",
    });
  },
};

import { SlashCommandBuilder, ChatInputCommandInteraction } from "discord.js";
import { clearChannelMessages } from "../../memory/history.js";

export const resetCommand = {
  data: new SlashCommandBuilder()
    .setName("reset")
    .setDescription("ล้างประวัติการสนทนาในช่องนี้ เพื่อเริ่มคุยหัวข้อใหม่"),

  async execute(interaction: ChatInputCommandInteraction) {
    const channelKey = `${interaction.guildId || "dm"}:${interaction.channelId}`;
    clearChannelMessages(channelKey);

    await interaction.reply({
      content: "🧹 ล้างประวัติการสนทนาในช่องนี้เรียบร้อยแล้วค่ะ! เริ่มคุยเรื่องใหม่ได้เลย",
    });
  },
};

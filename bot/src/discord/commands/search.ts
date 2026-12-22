import { SlashCommandBuilder, ChatInputCommandInteraction } from "discord.js";
import { runTurn } from "../../llm/conversation.js";
import { conversationKey, discordDisplayName } from "../../memory/context.js";
import { StreamingMessageUpdater } from "../discord-text.js";

export const searchCommand = {
  data: new SlashCommandBuilder().setName("search")
    .setDescription("ให้นาโอะค้นหาข้อมูล ข่าวสาร หรือเหตุการณ์ปัจจุบันจากอินเทอร์เน็ต")
    .addStringOption(option => option.setName("query").setDescription("สิ่งที่ต้องการค้นหา").setRequired(true))
    .addBooleanOption(option => option.setName("think").setDescription("เปิดหรือปิด Think Mode เฉพาะคำถามนี้")),

  async execute(interaction: ChatInputCommandInteraction) {
    const query = interaction.options.getString("query", true);
    const think = interaction.options.getBoolean("think") ?? undefined;
    await interaction.deferReply();
    const updater = StreamingMessageUpdater.forInteraction(interaction);
    try {
      await updater.start();
      for await (const chunk of runTurn({
        channelKey: conversationKey(interaction.guildId, interaction.channelId, interaction.user.id),
        guildId: interaction.guildId ?? undefined, channelId: interaction.channelId,
        userId: interaction.user.id, userName: discordDisplayName(interaction.user, interaction.member),
        text: `ช่วยค้นหาข้อมูลล่าสุดจากอินเทอร์เน็ตเกี่ยวกับ: ${query}`,
        mode: "text", forceSearch: true, think, onState: state => updater.setState(state),
      })) await updater.append(chunk);
      await updater.finish();
    } catch (error) {
      console.error("[SearchCommand] Error during search turn:", error);
      await updater.fail(error).catch(() => {});
    }
  },
};

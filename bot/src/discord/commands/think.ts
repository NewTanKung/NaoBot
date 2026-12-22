import { SlashCommandBuilder, type ChatInputCommandInteraction } from "discord.js";
import { config } from "../../config.js";
import { memoryContext, discordDisplayName } from "../../memory/context.js";
import { getGuildSettings } from "../../memory/history.js";
import { getThinkPreference, setThinkPreference } from "../../memory/turn-preferences.js";
import { resolveThinkingMode } from "../../llm/ollama.js";

export const thinkCommand = {
  data: new SlashCommandBuilder().setName("think")
    .setDescription("ดูหรือเปิด–ปิด Think Mode ของตัวเองในพื้นที่นี้ ใช้กับแชทและเสียง")
    .addStringOption(option => option.setName("mode").setDescription("เปิดหรือปิดโหมดคิดก่อนตอบ")
      .addChoices({ name: "เปิด", value: "on" }, { name: "ปิด", value: "off" })),
  async execute(interaction: ChatInputCommandInteraction) {
    await interaction.deferReply({ ephemeral: true });
    try {
      const model = (interaction.guildId ? getGuildSettings(interaction.guildId)?.model : undefined) ?? config.OLLAMA_MODEL;
      const context = memoryContext({ guildId: interaction.guildId, channelId: interaction.channelId,
        userId: interaction.user.id, userName: discordDisplayName(interaction.user, interaction.member), text: "" }, model, `interaction:${interaction.id}`);
      const mode = interaction.options.getString("mode");
      const requested = mode ? mode === "on" : getThinkPreference(context);
      const actual = await resolveThinkingMode(model, requested);
      if (mode) setThinkPreference(context, requested);
      await interaction.editReply({ content: `Think Mode ของคุณในพื้นที่นี้: **${requested ? "เปิด" : "ปิด"}**\nโมเดล: ${model}`
        + (actual.note ? `\n${actual.note}` : "")
        + "\nใช้กับคำถามถัดไป รวมถึงเสียง เปลี่ยนเฉพาะครั้งได้ด้วยตัวเลือก think ใน /ask หรือ /search",
        allowedMentions: { parse: [] } });
    } catch (error: any) {
      await interaction.editReply({ content: `ตั้งค่า Think Mode ไม่สำเร็จ: ${error.message}`, allowedMentions: { parse: [] } });
    }
  },
};

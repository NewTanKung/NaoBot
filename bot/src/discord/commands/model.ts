import {
  SlashCommandBuilder,
  ChatInputCommandInteraction,
  AutocompleteInteraction,
  GuildMember,
} from "discord.js";
import { isAdmin } from "../guards.js";
import { setGuildSettings } from "../../memory/history.js";
import { listInstalledModels } from "../../llm/ollama.js";

export const modelCommand = {
  data: new SlashCommandBuilder()
    .setName("model")
    .setDescription("เปลี่ยนโมเดลสมอง LLM ของนาโอะในเซิร์ฟเวอร์นี้ (เฉพาะ Admin)")
    .addStringOption((opt) =>
      opt
        .setName("name")
        .setDescription("ชื่อโมเดล Ollama")
        .setRequired(true)
        .setAutocomplete(true)
    ),

  async autocomplete(interaction: AutocompleteInteraction) {
    const focused = interaction.options.getFocused();
    const installed = await listInstalledModels();
    const filtered = installed.filter((m) =>
      m.toLowerCase().includes(focused.toLowerCase())
    );

    await interaction.respond(
      filtered.slice(0, 25).map((m) => ({ name: m, value: m }))
    );
  },

  async execute(interaction: ChatInputCommandInteraction) {
    if (!isAdmin(interaction.member as GuildMember)) {
      await interaction.reply({
        content: "⚠️ คำสั่งนี้สงวนไว้สำหรับผู้ดูแลเซิร์ฟเวอร์ (Admin) เท่านั้นค่ะ",
        ephemeral: true,
      });
      return;
    }

    const modelName = interaction.options.getString("name", true);
    const guildId = interaction.guildId!;

    setGuildSettings(guildId, { model: modelName });

    await interaction.reply({
      content: `🧠 เปลี่ยนโมเดลสมองของนาโอะในเซิร์ฟเวอร์นี้เป็น **${modelName}** เรียบร้อยแล้วค่ะ!`,
    });
  },
};

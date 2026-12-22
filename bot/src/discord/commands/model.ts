import {
  SlashCommandBuilder,
  ChatInputCommandInteraction,
  AutocompleteInteraction,
  GuildMember,
} from "discord.js";
import { isAdmin } from "../guards.js";
import { getGuildSettings, setGuildSettings } from "../../memory/history.js";
import { getModelCapabilities, listInstalledModels } from "../../llm/ollama.js";
import { config } from "../../config.js";
import { selectGuildModel } from "../../services/bot-control.js";

export const modelCommand = {
  data: new SlashCommandBuilder()
    .setName("model")
    .setDescription("ดูหรือเปลี่ยนโมเดลของเซิร์ฟเวอร์นี้ ใช้กับแชทและเสียง (เฉพาะ Admin)")
    .setDMPermission(false)
    .addStringOption((opt) =>
      opt
        .setName("name")
        .setDescription("ชื่อโมเดล Ollama")
        .setRequired(false)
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
    if (!interaction.guildId) {
      await interaction.reply({ content: "ใช้คำสั่งนี้ในเซิร์ฟเวอร์ที่ต้องการเปลี่ยนโมเดลค่ะ", ephemeral: true });
      return;
    }
    if (!isAdmin(interaction.member as GuildMember)) {
      await interaction.reply({
        content: "⚠️ คำสั่งนี้สงวนไว้สำหรับผู้ดูแลเซิร์ฟเวอร์ (Admin) เท่านั้นค่ะ",
        ephemeral: true,
      });
      return;
    }

    const requestedModel = interaction.options.getString("name");
    const guildId = interaction.guildId!;
    const savedModel = getGuildSettings(guildId)?.model;
    const modelName = requestedModel || savedModel || config.OLLAMA_MODEL;
    await interaction.deferReply();
    try {
      const capabilities = requestedModel ? await selectGuildModel(guildId, modelName) : await getModelCapabilities(modelName);
      const source = requestedModel || savedModel ? "ค่าของเซิร์ฟเวอร์" : "ค่าเริ่มต้นจาก .env";
      const tools = capabilities.includes("tools")
        ? "รองรับการเลือกเรียกเครื่องมือโดยโมเดล"
        : "ไม่รองรับการเลือกเรียกเครื่องมือโดยโมเดล แต่แอปยังค้นเว็บและแนบข้อมูลให้ตอบได้";
      const images = capabilities.includes("vision")
        ? "ภาพที่แนบใช้โมเดลนี้ได้ด้วย"
        : `ภาพที่แนบใช้ Vision Model: ${config.VISION_MODEL}`;
      await interaction.editReply({ content: `${requestedModel ? "เปลี่ยนโมเดลเป็น" : "โมเดลที่ใช้อยู่:"} **${modelName}** (${source})\n${tools}\n${images}\nใช้กับข้อความและเสียงถัดไปของเซิร์ฟเวอร์นี้ คำตอบที่กำลังประมวลผลจะใช้โมเดลเดิมจนจบ` });
    } catch (err: any) {
      await interaction.editReply({ content: `ตรวจสอบโมเดลไม่สำเร็จ: ${err.message}` });
    }
  },
};

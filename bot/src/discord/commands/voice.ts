import {
  SlashCommandBuilder,
  ChatInputCommandInteraction,
  AutocompleteInteraction,
  GuildMember,
} from "discord.js";
import { isAdmin } from "../guards.js";
import { setGuildSettings, getGuildSettings } from "../../memory/history.js";
import { activeVoiceSessions } from "../../voice/session.js";
import { voiceServiceClient } from "../../voice-client.js";

export const voiceCommand = {
  data: new SlashCommandBuilder()
    .setName("voice")
    .setDescription("ตั้งค่าเสียงพูดของนาโอะในเซิร์ฟเวอร์นี้ (เฉพาะ Admin)")
    .addStringOption((opt) =>
      opt
        .setName("engine")
        .setDescription("เลือกเอนจินเสียง")
        .setRequired(true)
        .addChoices(
          { name: "Piper (เร็ว, เสียงหุ่นยนต์น่ารัก)", value: "piper" },
          { name: "F5-TTS (เสียงเป็นธรรมชาติ, โคลนเสียง)", value: "f5" }
        )
    )
    .addStringOption((opt) =>
      opt
        .setName("name")
        .setDescription("ชื่อเสียงที่ต้องการใช้")
        .setRequired(true)
        .setAutocomplete(true)
    ),

  async autocomplete(interaction: AutocompleteInteraction) {
    const focusedOption = interaction.options.getFocused(true);
    const selectedEngine = interaction.options.getString("engine") || "piper";

    const available = await voiceServiceClient.listVoices();
    let choices: string[] = [];

    if (selectedEngine === "f5") {
      choices = available.f5.length > 0 ? available.f5 : ["default"];
    } else {
      choices = available.piper.length > 0
        ? available.piper
        : ["th_TH-mms_female-medium", "th_TH-mms_male-medium", "th_TH-tsync2-medium"];
    }

    const filtered = choices.filter((c) =>
      c.toLowerCase().includes(focusedOption.value.toLowerCase())
    );

    await interaction.respond(
      filtered.slice(0, 25).map((choice) => ({ name: choice, value: choice }))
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

    const engine = interaction.options.getString("engine", true);
    const voice = interaction.options.getString("name", true);
    const guildId = interaction.guildId!;

    setGuildSettings(guildId, { ttsEngine: engine, ttsVoice: voice });

    // Update active session if running
    const session = activeVoiceSessions.get(guildId);
    if (session) {
      session.speaker.setVoiceConfig(engine, voice);
    }

    await interaction.reply({
      content: `🎙️ อัปเดตเสียงของนาโอะเป็นเอนจิน **${engine}** เสียง **${voice}** เรียบร้อยแล้วค่ะ!`,
    });
  },
};

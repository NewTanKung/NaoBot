import { Interaction } from "discord.js";
import { commands } from "../commands/index.js";
import { isGuildAllowed } from "../guards.js";
import { isGuildBotEnabled } from "../../memory/history.js";

export async function handleInteractionCreate(interaction: Interaction) {
  if (interaction.guild && !isGuildAllowed(interaction.guild)) {
    if (interaction.isRepliable()) {
      await interaction.reply({
        content: "⚠️ บอทนี้ถูกจำกัดให้ใช้งานเฉพาะเซิร์ฟเวอร์ที่ได้รับอนุญาตเท่านั้นค่ะ",
        ephemeral: true,
      });
    }
    return;
  }

  if (interaction.guild && !isGuildBotEnabled(interaction.guild.id)) {
    if (interaction.isAutocomplete()) {
      await interaction.respond([]).catch(() => {});
    } else if (interaction.isRepliable()) {
      await interaction.reply({
        content: "⏸️ ขณะนี้นาโอะถูกปิดใช้งานชั่วคราวในเซิร์ฟเวอร์นี้ แอดมินสามารถเปิดกลับได้จากหน้าเว็บศูนย์ควบคุมค่ะ",
        ephemeral: true,
      });
    }
    return;
  }

  if (interaction.isChatInputCommand()) {
    const command = commands.get(interaction.commandName);
    if (!command) {
      console.warn(`[Interaction] Command not found: ${interaction.commandName}`);
      return;
    }

    try {
      await command.execute(interaction);
    } catch (error) {
      console.error(`[Interaction] Error executing ${interaction.commandName}:`, error);
      try {
        const replyFn = interaction.replied || interaction.deferred
          ? interaction.followUp.bind(interaction)
          : interaction.reply.bind(interaction);
        await replyFn({
          content: "❌ เกิดข้อผิดพลาดขณะประมวลผลคำสั่งนี้ค่ะ",
          ephemeral: true,
        });
      } catch {}
    }
  } else if (interaction.isAutocomplete()) {
    const command = commands.get(interaction.commandName);
    if (!command || !command.autocomplete) return;

    try {
      await command.autocomplete(interaction);
    } catch (error) {
      console.error(`[Interaction] Error handling autocomplete for ${interaction.commandName}:`, error);
    }
  }
}

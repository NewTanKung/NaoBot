import { SlashCommandBuilder, ChatInputCommandInteraction } from "discord.js";
import { getUserFacts, removeUserFact, clearUserFacts } from "../../memory/history.js";

export const memoryCommand = {
  data: new SlashCommandBuilder()
    .setName("memory")
    .setDescription("จัดการความจำระยะยาวที่นาโอะจำเกี่ยวกับตัวคุณ")
    .addSubcommand((sub) =>
      sub.setName("view").setDescription("ดูข้อมูลทั้งหมดที่นาโอะจำเกี่ยวกับคุณ")
    )
    .addSubcommand((sub) =>
      sub
        .setName("forget")
        .setDescription("ลบข้อเท็จจริงตาม ID")
        .addIntegerOption((opt) =>
          opt.setName("id").setDescription("ID ของข้อเท็จจริงที่ต้องการลบ").setRequired(true)
        )
    )
    .addSubcommand((sub) =>
      sub.setName("clear").setDescription("ลบความจำทั้งหมดของนาโอะเกี่ยวกับตัวคุณ")
    ),

  async execute(interaction: ChatInputCommandInteraction) {
    const sub = interaction.options.getSubcommand();
    const userId = interaction.user.id;
    const userName = interaction.user.displayName || interaction.user.username;

    if (sub === "view") {
      const facts = getUserFacts(userId);
      if (facts.length === 0) {
        await interaction.reply({
          content: `📝 นาโอะยังไม่มีข้อมูลความจำระยะยาวเกี่ยวกับคุณ **${userName}** เลยค่ะ คุยกันบ่อยๆ เดี๋ยวนาโอะจำเองนะคะ!`,
          ephemeral: true,
        });
        return;
      }

      const listStr = facts
        .map((f) => `• **[ID: ${f.id}]** ${f.fact}`)
        .join("\n");

      await interaction.reply({
        content: `🧠 **สิ่งที่นาโอะจำได้เกี่ยวกับคุณ ${userName}:**\n${listStr}\n\n*(หากต้องการลบข้อไหน สามารถใช้ \`/memory forget id:<ID>\` ได้ค่ะ)*`,
        ephemeral: true,
      });
    } else if (sub === "forget") {
      const factId = interaction.options.getInteger("id", true);
      const success = removeUserFact(userId, factId);
      if (success) {
        await interaction.reply({
          content: `✅ ลบความจำ ID **${factId}** เรียบร้อยแล้วค่ะ`,
          ephemeral: true,
        });
      } else {
        await interaction.reply({
          content: `❌ ไม่พบความจำ ID **${factId}** ที่เป็นของคุณค่ะ`,
          ephemeral: true,
        });
      }
    } else if (sub === "clear") {
      clearUserFacts(userId);
      await interaction.reply({
        content: `🧹 ลบข้อมูลความจำระยะยาวของคุณ **${userName}** ทั้งหมดเรียบร้อยแล้วค่ะ`,
        ephemeral: true,
      });
    }
  },
};

import { SlashCommandBuilder, ChatInputCommandInteraction } from "discord.js";
import { runTurn } from "../../llm/conversation.js";

export const searchCommand = {
  data: new SlashCommandBuilder()
    .setName("search")
    .setDescription("ให้นาโอะค้นหาข้อมูล ข่าวสาร หรือเหตุการณ์ปัจจุบันจากอินเทอร์เน็ตสดๆ")
    .addStringOption((opt) =>
      opt.setName("query").setDescription("สิ่งที่ต้องการค้นหาบนอินเทอร์เน็ต").setRequired(true)
    ),

  async execute(interaction: ChatInputCommandInteraction) {
    const query = interaction.options.getString("query", true);
    await interaction.deferReply();

    const channelKey = `${interaction.guildId || "dm"}:${interaction.channelId}`;
    const userName = interaction.user.displayName || interaction.user.username;

    let fullReply = "";
    let lastEditTime = Date.now();

    try {
      const turnGen = runTurn({
        channelKey,
        guildId: interaction.guildId ?? undefined,
        channelId: interaction.channelId,
        userId: interaction.user.id,
        userName,
        text: `ช่วยค้นหาข้อมูลล่าสุดจากอินเทอร์เน็ตเกี่ยวกับ: ${query}`,
        mode: "text",
        forceSearch: true,
      });

      for await (const chunk of turnGen) {
        fullReply += chunk;
        const now = Date.now();

        if (now - lastEditTime >= 1200 && fullReply.length <= 1950) {
          lastEditTime = now;
          await interaction.editReply({
            content: fullReply + " ▌",
            allowedMentions: { parse: [] },
          }).catch(() => {});
        }
      }

      const cleanedReply = (fullReply
        .replace(/\n+\s*[\(（][^\)）]+[\)）]\s*$/g, "")
        .replace(/\s*[\(（][^\)）]{10,}[\)）]\s*$/g, "")
        .trim()) || fullReply;

      if (cleanedReply.length <= 1950) {
        await interaction.editReply({
          content: cleanedReply || "ไม่พบข้อมูลจากการค้นหาค่ะ",
          allowedMentions: { parse: [] },
        });
      } else {
        await interaction.editReply({
          content: cleanedReply.slice(0, 1950),
          allowedMentions: { parse: [] },
        });
        if (interaction.channel && "send" in interaction.channel) {
          await (interaction.channel as any).send({
            content: cleanedReply.slice(1950, 3900),
            allowedMentions: { parse: [] },
          });
        }
      }
    } catch (err: any) {
      console.error("[SearchCommand] Error during search turn:", err);
      await interaction.editReply({
        content: `❌ เกิดข้อผิดพลาดในการค้นหา: ${err.message}`,
      });
    }
  },
};

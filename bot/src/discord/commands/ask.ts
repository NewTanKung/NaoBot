import { SlashCommandBuilder, ChatInputCommandInteraction } from "discord.js";
import { runTurn } from "../../llm/conversation.js";

export const askCommand = {
  data: new SlashCommandBuilder()
    .setName("ask")
    .setDescription("พิมพ์คำถามหรือพูดคุยกับนาโอ (สตรีมคำตอบสด)")
    .addStringOption((opt) =>
      opt.setName("prompt").setDescription("ข้อความที่ต้องการถามนาโอ").setRequired(true)
    ),

  async execute(interaction: ChatInputCommandInteraction) {
    const prompt = interaction.options.getString("prompt", true);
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
        text: prompt,
        mode: "text",
      });

      for await (const chunk of turnGen) {
        fullReply += chunk;
        const now = Date.now();

        // Stream update to Discord every 1.2 seconds to stay well within rate limits
        if (now - lastEditTime >= 1200 && fullReply.length <= 1950) {
          lastEditTime = now;
          await interaction.editReply({
            content: fullReply + " ▌",
            allowedMentions: { parse: [] },
          }).catch(() => {});
        }
      }

      // Final edit without cursor
      if (fullReply.length <= 1950) {
        await interaction.editReply({
          content: fullReply || "...",
          allowedMentions: { parse: [] },
        });
      } else {
        await interaction.editReply({
          content: fullReply.slice(0, 1950),
          allowedMentions: { parse: [] },
        });
        if (interaction.channel && "send" in interaction.channel) {
          await (interaction.channel as any).send({
            content: fullReply.slice(1950, 3900),
            allowedMentions: { parse: [] },
          });
        }
      }
    } catch (err: any) {
      console.error("[AskCommand] Error during ask turn:", err);
      await interaction.editReply({
        content: `❌ เกิดข้อผิดพลาด: ${err.message}`,
      });
    }
  },
};

import { SlashCommandBuilder, ChatInputCommandInteraction, GuildMember } from "discord.js";
import { runTurn } from "../../llm/conversation.js";
import { isAdmin } from "../guards.js";
import { DiscordToolUI } from "../discord-tool-ui.js";

export const askCommand = {
  data: new SlashCommandBuilder()
    .setName("ask")
    .setDescription("พิมพ์คำถามหรือพูดคุยกับนาโอะ (สตรีมคำตอบสด)")
    .addStringOption((opt) =>
      opt.setName("prompt").setDescription("ข้อความที่ต้องการถามนาโอะ").setRequired(true)
    )
    .addAttachmentOption((opt) =>
      opt.setName("image").setDescription("แนบรูปภาพให้นาโอะดู (ไม่บังคับ)").setRequired(false)
    ),

  async execute(interaction: ChatInputCommandInteraction) {
    const prompt = interaction.options.getString("prompt", true);
    const imageAttachment = interaction.options.getAttachment("image");

    await interaction.deferReply();

    let images: string[] | undefined;
    if (imageAttachment && imageAttachment.contentType?.startsWith("image/")) {
      try {
        const res = await fetch(imageAttachment.url);
        if (res.ok) {
          const buffer = await res.arrayBuffer();
          images = [Buffer.from(buffer).toString("base64")];
        }
      } catch (err) {
        console.warn("[AskCommand] Failed to download image attachment:", imageAttachment.url, err);
      }
    }

    const channelKey = `${interaction.guildId || "dm"}:${interaction.channelId}`;
    const userName = interaction.user.displayName || interaction.user.username;
    const isUserAdmin = isAdmin(interaction.member as GuildMember);
    const toolUI = interaction.channel ? new DiscordToolUI(interaction.channel) : undefined;

    let fullReply = "";
    let lastEditTime = Date.now();

    try {
      const turnGen = runTurn({
        channelKey,
        guildId: interaction.guildId ?? undefined,
        channelId: interaction.channelId,
        userId: interaction.user.id,
        userName,
        isAdmin: isUserAdmin,
        text: prompt,
        images,
        mode: "text",
        onToolStart: toolUI ? (name, args) => toolUI.onToolStart(name, args) : undefined,
        onToolFinish: toolUI ? (name, args, out, err) => toolUI.onToolFinish(name, args, out, err) : undefined,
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

      // Final edit without cursor and strip prefixes and trailing asides
      const cleanedReply = (fullReply
        .replace(/^(?:(?:นาโอ|นาโอะ|Nao|\*\*นาโอ\*\*|\*\*นาโอะ\*\*)\s*[:：\-]\s*|(?:หึ|ฮึ)[~!~… ]+\s*)/i, "")
        .replace(/\n+\s*[\(（][^\)）]+[\)）]\s*$/g, "")
        .replace(/\s*[\(（][^\)）]{10,}[\)）]\s*$/g, "")
        .trim()) || fullReply;

      if (cleanedReply.length <= 1950) {
        await interaction.editReply({
          content: cleanedReply || "...",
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
      console.error("[AskCommand] Error during ask turn:", err);
      await interaction.editReply({
        content: `❌ เกิดข้อผิดพลาด: ${err.message}`,
      });
    }
  },
};

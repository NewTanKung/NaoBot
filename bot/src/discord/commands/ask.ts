import { SlashCommandBuilder, ChatInputCommandInteraction, GuildMember } from "discord.js";
import { runTurn } from "../../llm/conversation.js";
import { isAdmin } from "../guards.js";
import { StreamingMessageUpdater } from "../discord-text.js";
import { conversationKey, discordDisplayName } from "../../memory/context.js";

export const askCommand = {
  data: new SlashCommandBuilder()
    .setName("ask").setDescription("พิมพ์คำถามหรือพูดคุยกับนาโอะ (สตรีมคำตอบสด)")
    .addStringOption(option => option.setName("prompt").setDescription("ข้อความที่ต้องการถามนาโอะ").setRequired(true))
    .addAttachmentOption(option => option.setName("image").setDescription("แนบรูปภาพให้นาโอะดู"))
    .addBooleanOption(option => option.setName("think").setDescription("เปิดหรือปิด Think Mode เฉพาะคำถามนี้")),

  async execute(interaction: ChatInputCommandInteraction) {
    const prompt = interaction.options.getString("prompt", true);
    const image = interaction.options.getAttachment("image");
    const think = interaction.options.getBoolean("think") ?? undefined;
    await interaction.deferReply();
    const updater = StreamingMessageUpdater.forInteraction(interaction);
    try {
      await updater.start();
      let images: string[] | undefined;
      if (image?.contentType?.startsWith("image/")) {
        await updater.setState({ phase: "preparing", detail: "กำลังโหลดภาพ" });
        const response = await fetch(image.url, { signal: AbortSignal.timeout(15_000) });
        if (!response.ok) throw new Error("ดาวน์โหลดภาพไม่สำเร็จ");
        images = [Buffer.from(await response.arrayBuffer()).toString("base64")];
      }
      for await (const chunk of runTurn({
        channelKey: conversationKey(interaction.guildId, interaction.channelId, interaction.user.id),
        guildId: interaction.guildId ?? undefined, channelId: interaction.channelId,
        userId: interaction.user.id, userName: discordDisplayName(interaction.user, interaction.member),
        isAdmin: isAdmin(interaction.member as GuildMember), text: prompt, images, mode: "text", think,
        onState: state => updater.setState(state),
      })) await updater.append(chunk);
      await updater.finish();
    } catch (error) {
      console.error("[AskCommand] Error during ask turn:", error);
      await updater.fail(error).catch(() => {});
    }
  },
};

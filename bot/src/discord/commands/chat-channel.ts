import {
  SlashCommandBuilder,
  ChatInputCommandInteraction,
  PermissionFlagsBits,
  ChannelType,
} from "discord.js";
import { getGuildChatChannel, setGuildChatChannel } from "../../memory/history.js";
import { setChatChannel } from "../../services/bot-control.js";

export const chatChannelCommand = {
  data: new SlashCommandBuilder()
    .setName("chat-channel")
    .setDescription("ตั้งค่าห้องแชทเฉพาะให้นาโอะตอบอัตโนมัติทันทีโดยไม่ต้อง @mention")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommand((sub) =>
      sub
        .setName("set")
        .setDescription("กำหนดห้องแชทให้นาโอะตอบข้อความอัตโนมัติ")
        .addChannelOption((opt) =>
          opt
            .setName("channel")
            .setDescription("เลือกห้องข้อความ (Text Channel) ที่ต้องการ")
            .addChannelTypes(ChannelType.GuildText)
            .setRequired(true)
        )
    )
    .addSubcommand((sub) =>
      sub.setName("clear").setDescription("ยกเลิกห้องแชทอัตโนมัติ (กลับไปตอบเฉพาะเมื่อ @mention)")
    )
    .addSubcommand((sub) =>
      sub.setName("status").setDescription("ดูห้องแชทอัตโนมัติที่ตั้งค่าไว้ในปัจจุบัน")
    ),

  async execute(interaction: ChatInputCommandInteraction) {
    if (!interaction.guildId) {
      await interaction.reply({
        content: "⚠️ คำสั่งนี้สามารถใช้งานได้เฉพาะในเซิร์ฟเวอร์เท่านั้นค่ะ",
        ephemeral: true,
      });
      return;
    }

    const subcommand = interaction.options.getSubcommand();
    const guildId = interaction.guildId;

    if (subcommand === "set") {
      const channel = interaction.options.getChannel("channel", true);
      await setChatChannel(interaction.guild!, channel.id);

      await interaction.reply({
        content:
          `✅ **ตั้งค่าห้องคุยอัตโนมัติให้นาโอะเรียบร้อยแล้วค่ะ!**\n\n` +
          `📌 **ห้อง:** <#${channel.id}>\n` +
          `💬 **วิธีใช้งาน:** ทุกคนสามารถพิมพ์คุยกับนาโอะในห้องนี้ได้ทันที **โดยไม่ต้อง @mention**\n` +
          `🛡️ **ข้อความที่เว้นไว้:** ข้อความที่ขึ้นต้นด้วย \`!\`, \`/\`, \`//\` จะไม่ถูกตอบ เพื่อไม่ให้กวนคำสั่งบอทอื่นค่ะ\n\n` +
          `*(💡 หากพิมพ์แล้วนาโอะยังไม่ตอบ อย่าลืมเปิด [Message Content Intent] ใน Discord Developer Portal -> เมนู Bot ด้วยนะคะ)*`,
      });
      return;
    }

    if (subcommand === "clear") {
      await setChatChannel(interaction.guild!, null);
      await interaction.reply({
        content:
          "🧹 **ยกเลิกห้องคุยอัตโนมัติเรียบร้อยแล้วค่ะ**\nตอนนี้นาโอะจะตอบเมื่อถูกพิมพ์ @mention หรือใช้คำสั่ง Slash เท่านั้นค่ะ",
      });
      return;
    }

    if (subcommand === "status") {
      const currentChannelId = getGuildChatChannel(guildId);
      if (currentChannelId) {
        await interaction.reply({
          content: `📌 **ห้องแชทอัตโนมัติปัจจุบัน:** <#${currentChannelId}>\n(สามารถพิมพ์คุยได้ทันทีโดยไม่ต้อง @mention)`,
          ephemeral: true,
        });
      } else {
        await interaction.reply({
          content:
            "ℹ️ **ยังไม่ได้ตั้งค่าห้องแชทอัตโนมัติค่ะ**\n(ใช้คำสั่ง `/chat-channel set` เพื่อเลือกห้องได้เลยค่ะ)",
          ephemeral: true,
        });
      }
      return;
    }
  },
};

import { EmbedBuilder, TextBasedChannel, Message } from "discord.js";

export class DiscordToolUI {
  private channel: TextBasedChannel;
  private currentMessage?: Message;
  private replyTo?: Message;

  constructor(channel: TextBasedChannel, replyTo?: Message) {
    this.channel = channel;
    this.replyTo = replyTo;
  }

  async onToolStart(toolName: string, args: Record<string, unknown>): Promise<void> {
    const formattedArgs = Object.keys(args).length > 0
      ? JSON.stringify(args, null, 2).slice(0, 800)
      : "(ไม่มีพารามิเตอร์)";

    const embed = new EmbedBuilder()
      .setColor(0xf1c40f) // Yellow
      .setTitle(`🛠️ กำลังเรียกใช้เครื่องมือ: \`${toolName}\``)
      .setDescription("กำลังประมวลผลคำสั่งผ่านระบบ Tool / MCP...")
      .addFields({
        name: "📥 พารามิเตอร์ (Arguments)",
        value: `\`\`\`json\n${formattedArgs}\n\`\`\``,
      })
      .setTimestamp();

    try {
      if (this.replyTo && typeof this.replyTo.reply === "function") {
        this.currentMessage = await this.replyTo.reply({
          embeds: [embed],
          allowedMentions: { repliedUser: false },
        });
      } else if ("send" in this.channel && typeof (this.channel as any).send === "function") {
        this.currentMessage = await (this.channel as any).send({
          embeds: [embed],
        });
      }
    } catch (err) {
      console.warn("[DiscordToolUI] Failed to send tool start embed:", err);
    }
  }

  async onToolFinish(toolName: string, args: Record<string, unknown>, output: string, isError: boolean = false): Promise<void> {
    const formattedArgs = Object.keys(args).length > 0
      ? JSON.stringify(args, null, 2).slice(0, 800)
      : "(ไม่มีพารามิเตอร์)";

    const cleanOutput = output.length > 950 ? output.slice(0, 950) + "\n...[ผลลัพธ์ถูกตัดทอน]" : output || "(ไม่มีผลลัพธ์)";

    const embed = new EmbedBuilder()
      .setColor(isError ? 0xe74c3c : 0x2ecc71) // Red or Green
      .setTitle(isError ? `❌ เครื่องมือเกิดข้อผิดพลาด: \`${toolName}\`` : `✅ ใช้งานเครื่องมือสำเร็จ: \`${toolName}\``)
      .addFields(
        {
          name: "📥 พารามิเตอร์ (Arguments)",
          value: `\`\`\`json\n${formattedArgs}\n\`\`\``,
        },
        {
          name: "📤 ผลลัพธ์ (Output)",
          value: `\`\`\`\n${cleanOutput}\n\`\`\``,
        }
      )
      .setTimestamp();

    if (this.currentMessage) {
      try {
        await this.currentMessage.edit({ embeds: [embed] });
      } catch (err) {
        console.warn("[DiscordToolUI] Failed to edit tool finish embed:", err);
      }
    } else {
      try {
        if ("send" in this.channel && typeof (this.channel as any).send === "function") {
          await (this.channel as any).send({ embeds: [embed] });
        }
      } catch {}
    }
  }
}

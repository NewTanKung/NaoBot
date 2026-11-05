import { Message, Client } from "discord.js";
import { isGuildAllowed, checkCooldown } from "../guards.js";
import { runTurn } from "../../llm/conversation.js";
import { StreamingMessageUpdater } from "../discord-text.js";

export async function handleMessageCreate(message: Message, client: Client) {
  // Ignore messages from bots (including self)
  if (message.author.bot) return;

  // Check guild allowlist
  if (message.guild && !isGuildAllowed(message.guild)) return;

  // Determine if message is directed to the bot:
  // 1. Direct message (DM)
  // 2. Mentioned directly in guild (@NaoBot)
  const isDM = !message.guild;
  const isMentioned = message.mentions.has(client.user!);

  if (!isDM && !isMentioned) return;

  // Check cooldown
  if (!checkCooldown(message.author.id, 2)) {
    return;
  }

  // Strip bot mention from text
  let promptText = message.content;
  if (isMentioned && client.user) {
    const mentionRegex = new RegExp(`<@!?${client.user.id}>`, "g");
    promptText = promptText.replace(mentionRegex, "").trim();
  }

  if (!promptText) {
    await message.reply("สวัสดีค่ะ! มีอะไรให้นาโอช่วยไหมคะ?");
    return;
  }

  // Show typing
  if ("sendTyping" in message.channel) {
    await (message.channel as any).sendTyping().catch(() => {});
  }

  const channelKey = message.guild ? `${message.guild.id}:${message.channel.id}` : `dm:${message.author.id}`;
  const userName = message.member?.displayName || message.author.displayName || message.author.username;

  const updater = new StreamingMessageUpdater(message.channel);

  try {
    const turnGen = runTurn({
      channelKey,
      guildId: message.guild?.id,
      channelId: message.channel.id,
      userId: message.author.id,
      userName,
      text: promptText,
      mode: "text",
    });

    for await (const chunk of turnGen) {
      await updater.append(chunk);
    }

    await updater.finish();
  } catch (err: any) {
    console.error("[MessageCreate] Error answering message:", err);
    await updater.finish();
    await message.reply(`❌ เกิดข้อผิดพลาด: ${err.message}`).catch(() => {});
  }
}

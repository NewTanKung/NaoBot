import { Message, Client } from "discord.js";
import { isGuildAllowed, checkCooldown, isAdmin } from "../guards.js";
import { runTurn } from "../../llm/conversation.js";
import { StreamingMessageUpdater } from "../discord-text.js";
import { DiscordToolUI } from "../discord-tool-ui.js";
import { getGuildChatChannel } from "../../memory/history.js";

export async function handleMessageCreate(message: Message, client: Client) {
  // Ignore messages from bots (including self)
  if (message.author.bot) return;

  // Check guild allowlist
  if (message.guild && !isGuildAllowed(message.guild)) return;

  // Determine if message is directed to the bot:
  // 1. Direct message (DM)
  // 2. Mentioned directly in guild (@NaoBot)
  // 3. Sent in the designated auto-chat channel for this guild
  const isDM = !message.guild;
  const isMentioned = Boolean(client.user && message.mentions.has(client.user));
  let isDedicatedChannel = false;

  if (message.guild) {
    const dedicatedChannelId = getGuildChatChannel(message.guild.id);
    if (dedicatedChannelId && message.channel.id === dedicatedChannelId) {
      isDedicatedChannel = true;
    }
  }

  if (!isDM && !isMentioned && !isDedicatedChannel) return;

  // In dedicated channel without mention: skip commands or prefixes meant for other bots
  if (isDedicatedChannel && !isMentioned) {
    const trimmed = message.content.trim();
    // Skip messages starting with prefix symbols like !, /, //, ., -, etc.
    if (/^[!/.#$%\^&*+=~?_\\-]|\/\//.test(trimmed)) {
      return;
    }
  }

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

  // Extract image attachments if any
  const imageAttachments = Array.from(message.attachments.values()).filter((att) =>
    att.contentType?.startsWith("image/")
  );

  const imagesBase64: string[] = [];
  for (const att of imageAttachments) {
    try {
      const res = await fetch(att.url);
      if (res.ok) {
        const buffer = await res.arrayBuffer();
        imagesBase64.push(Buffer.from(buffer).toString("base64"));
      }
    } catch (err) {
      console.warn("[MessageCreate] Failed to download image attachment:", att.url, err);
    }
  }

  if (!promptText && imagesBase64.length > 0) {
    promptText = "ช่วยดูและอธิบายภาพนี้ให้ฟังหน่อยค่ะ";
  } else if (!promptText) {
    if (isMentioned || isDM) {
      await message.reply("สวัสดีค่ะ! มีอะไรให้นาโอะช่วยไหมคะ?");
    }
    return;
  }

  // Show typing
  if ("sendTyping" in message.channel) {
    await (message.channel as any).sendTyping().catch(() => {});
  }

  const channelKey = message.guild ? `${message.guild.id}:${message.channel.id}` : `dm:${message.author.id}`;
  const userName = message.member?.displayName || message.author.displayName || message.author.username;

  const isUserAdmin = isAdmin(message.member);
  const toolUI = new DiscordToolUI(message.channel, message);
  const updater = new StreamingMessageUpdater(message.channel, message);

  try {
    const turnGen = runTurn({
      channelKey,
      guildId: message.guild?.id,
      channelId: message.channel.id,
      userId: message.author.id,
      userName,
      isAdmin: isUserAdmin,
      text: promptText,
      images: imagesBase64.length > 0 ? imagesBase64 : undefined,
      mode: "text",
      onToolStart: (name, args) => toolUI.onToolStart(name, args),
      onToolFinish: (name, args, out, err) => toolUI.onToolFinish(name, args, out, err),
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

import { Message, Client } from "discord.js";
import { isGuildAllowed, checkCooldown, isAdmin } from "../guards.js";
import { runTurn } from "../../llm/conversation.js";
import { StreamingMessageUpdater } from "../discord-text.js";
import { getGuildChatChannel, isGuildBotEnabled } from "../../memory/history.js";
import { conversationKey, discordDisplayName } from "../../memory/context.js";

export async function handleMessageCreate(message: Message, client: Client) {
  // Ignore messages from bots (including self)
  if (message.author.bot) return;

  // Check guild allowlist
  if (message.guild && !isGuildAllowed(message.guild)) return;

  // Check per-guild bot enable toggle
  if (message.guild && !isGuildBotEnabled(message.guild.id)) return;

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

  if (!promptText && imageAttachments.length > 0) {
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

  const channelKey = conversationKey(message.guild?.id, message.channel.id, message.author.id);
  const userName = discordDisplayName(message.author, message.member);

  const isUserAdmin = isAdmin(message.member);
  const updater = new StreamingMessageUpdater(message.channel, message);

  try {
    await updater.start();
    const imagesBase64: string[] = [];
    if (imageAttachments.length) await updater.setState({ phase: "preparing", detail: "กำลังโหลดภาพ" });
    for (const attachment of imageAttachments) {
      const response = await fetch(attachment.url, { signal: AbortSignal.timeout(15_000) });
      if (!response.ok) throw new Error("ดาวน์โหลดภาพไม่สำเร็จ");
      imagesBase64.push(Buffer.from(await response.arrayBuffer()).toString("base64"));
    }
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
      onState: state => updater.setState(state),
    });

    for await (const chunk of turnGen) {
      await updater.append(chunk);
    }

    await updater.finish();
  } catch (err: any) {
    console.error("[MessageCreate] Error answering message:", err);
    await updater.fail(err).catch(() => {});
  }
}

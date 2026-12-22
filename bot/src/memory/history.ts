import { db } from "./db.js";
import { config } from "../config.js";
import type { MessageRow, GuildSettingsRow } from "./schema.js";

export function addMessage(params: {
  channelKey: string;
  userId: string;
  userName: string;
  role: "user" | "assistant" | "system" | "tool";
  content: string;
  mode: "text" | "voice";
  contextRevision?: string;
  replyToUserId?: string;
}): number {
  const stmt = db.prepare(`
    INSERT INTO messages (channel_key, user_id, user_name, role, content, mode, created_at, context_revision,reply_to_user_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const result = stmt.run(
    params.channelKey,
    params.userId,
    params.userName,
    params.role,
    params.content,
    params.mode,
    Date.now(),
    params.contextRevision ?? null,
    params.replyToUserId ?? null
  );
  return Number(result.lastInsertRowid);
}

export function getRecentMessages(channelKey: string, limit: number = 20, throughId: number = Number.MAX_SAFE_INTEGER): MessageRow[] {
  const stmt = db.prepare(`
    SELECT 
      id, 
      channel_key as channelKey, 
      user_id as userId, 
      user_name as userName, 
      role, 
      content, 
      mode, 
      created_at as createdAt,
      context_revision as contextRevision,
      reply_to_user_id as replyToUserId
    FROM messages
    WHERE channel_key = ? AND id <= ?
    ORDER BY created_at DESC, id DESC
    LIMIT ?
  `);
  const rows = stmt.all(channelKey, throughId, limit) as unknown as MessageRow[];
  return rows.reverse();
}

export function clearChannelMessages(channelKey: string): void {
  const stmt = db.prepare("DELETE FROM messages WHERE channel_key = ?");
  stmt.run(channelKey);
}

// Guild Settings
export function getGuildSettings(guildId: string): GuildSettingsRow | null {
  const stmt = db.prepare(`
    SELECT 
      guild_id as guildId, 
      tts_engine as ttsEngine, 
      tts_voice as ttsVoice, 
      model, 
      chat_channel_id as chatChannelId,
      music_channel_id as musicChannelId,
      COALESCE(enabled, 1) as enabled,
      updated_at as updatedAt
    FROM guild_settings
    WHERE guild_id = ?
  `);
  const row = stmt.get(guildId) as unknown as (Omit<GuildSettingsRow, "enabled"> & { enabled: number }) | undefined;
  if (!row) return null;
  return { ...row, enabled: Boolean(row.enabled) };
}

export function isGuildBotEnabled(guildId: string): boolean {
  return getGuildSettings(guildId)?.enabled ?? true;
}

export function setGuildSettings(guildId: string, settings: {
  ttsEngine?: string;
  ttsVoice?: string;
  model?: string;
  chatChannelId?: string | null;
  musicChannelId?: string | null;
  enabled?: boolean;
}): void {
  const existing = getGuildSettings(guildId);
  const now = Date.now();
  if (existing) {
    const stmt = db.prepare(`
      UPDATE guild_settings
      SET tts_engine = ?, tts_voice = ?, model = ?, chat_channel_id = ?, music_channel_id = ?, enabled = ?, updated_at = ?
      WHERE guild_id = ?
    `);
    stmt.run(
      settings.ttsEngine ?? existing.ttsEngine,
      settings.ttsVoice ?? existing.ttsVoice,
      settings.model ?? existing.model,
      settings.chatChannelId !== undefined ? settings.chatChannelId : existing.chatChannelId,
      settings.musicChannelId !== undefined ? settings.musicChannelId : existing.musicChannelId ?? null,
      (settings.enabled ?? existing.enabled ?? true) ? 1 : 0,
      now,
      guildId
    );
  } else {
    const stmt = db.prepare(`
      INSERT INTO guild_settings (guild_id, tts_engine, tts_voice, model, chat_channel_id, music_channel_id, enabled, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    stmt.run(
      guildId,
      settings.ttsEngine ?? config.TTS_ENGINE,
      settings.ttsVoice ?? config.TTS_VOICE,
      settings.model ?? config.OLLAMA_MODEL,
      settings.chatChannelId ?? null,
      settings.musicChannelId ?? null,
      (settings.enabled ?? true) ? 1 : 0,
      now
    );
  }
}

export function getGuildChatChannel(guildId: string): string | null {
  const settings = getGuildSettings(guildId);
  return settings?.chatChannelId || null;
}

export function setGuildChatChannel(guildId: string, channelId: string | null): void {
  setGuildSettings(guildId, { chatChannelId: channelId });
}

export function getGuildMusicChannel(guildId: string): string | null {
  const settings = getGuildSettings(guildId);
  return settings?.musicChannelId || null;
}

export function setGuildMusicChannel(guildId: string, channelId: string | null): void {
  setGuildSettings(guildId, { musicChannelId: channelId });
}

import { db } from "./db.js";
import type { MessageRow, UserFactRow, GuildSettingsRow } from "./schema.js";

export function addMessage(params: {
  channelKey: string;
  userId: string;
  userName: string;
  role: "user" | "assistant" | "system" | "tool";
  content: string;
  mode: "text" | "voice";
}): void {
  const stmt = db.prepare(`
    INSERT INTO messages (channel_key, user_id, user_name, role, content, mode, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  stmt.run(
    params.channelKey,
    params.userId,
    params.userName,
    params.role,
    params.content,
    params.mode,
    Date.now()
  );
}

export function getRecentMessages(channelKey: string, limit: number = 20): MessageRow[] {
  const stmt = db.prepare(`
    SELECT 
      id, 
      channel_key as channelKey, 
      user_id as userId, 
      user_name as userName, 
      role, 
      content, 
      mode, 
      created_at as createdAt
    FROM messages
    WHERE channel_key = ?
    ORDER BY created_at DESC
    LIMIT ?
  `);
  const rows = stmt.all(channelKey, limit) as unknown as MessageRow[];
  return rows.reverse();
}

export function clearChannelMessages(channelKey: string): void {
  const stmt = db.prepare("DELETE FROM messages WHERE channel_key = ?");
  stmt.run(channelKey);
}

// User Facts Management
export function getUserFacts(userId: string): UserFactRow[] {
  const stmt = db.prepare(`
    SELECT 
      id, 
      user_id as userId, 
      fact, 
      created_at as createdAt, 
      updated_at as updatedAt
    FROM user_facts
    WHERE user_id = ?
    ORDER BY created_at ASC
  `);
  return stmt.all(userId) as unknown as UserFactRow[];
}

export function addUserFact(userId: string, fact: string): void {
  const now = Date.now();
  const stmt = db.prepare(`
    INSERT INTO user_facts (user_id, fact, created_at, updated_at)
    VALUES (?, ?, ?, ?)
  `);
  stmt.run(userId, fact.trim(), now, now);
}

export function removeUserFact(userId: string, factId: number): boolean {
  const stmt = db.prepare("DELETE FROM user_facts WHERE id = ? AND user_id = ?");
  const result = stmt.run(factId, userId) as { changes?: number };
  return (result?.changes ?? 0) > 0;
}

export function clearUserFacts(userId: string): void {
  const stmt = db.prepare("DELETE FROM user_facts WHERE user_id = ?");
  stmt.run(userId);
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
      updated_at as updatedAt
    FROM guild_settings
    WHERE guild_id = ?
  `);
  const row = stmt.get(guildId) as unknown as GuildSettingsRow | undefined;
  return row ?? null;
}

export function setGuildSettings(guildId: string, settings: {
  ttsEngine?: string;
  ttsVoice?: string;
  model?: string;
  chatChannelId?: string | null;
}): void {
  const existing = getGuildSettings(guildId);
  const now = Date.now();
  if (existing) {
    const stmt = db.prepare(`
      UPDATE guild_settings
      SET tts_engine = ?, tts_voice = ?, model = ?, chat_channel_id = ?, updated_at = ?
      WHERE guild_id = ?
    `);
    stmt.run(
      settings.ttsEngine ?? existing.ttsEngine,
      settings.ttsVoice ?? existing.ttsVoice,
      settings.model ?? existing.model,
      settings.chatChannelId !== undefined ? settings.chatChannelId : existing.chatChannelId,
      now,
      guildId
    );
  } else {
    const stmt = db.prepare(`
      INSERT INTO guild_settings (guild_id, tts_engine, tts_voice, model, chat_channel_id, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    stmt.run(
      guildId,
      settings.ttsEngine ?? "piper",
      settings.ttsVoice ?? "th_TH-mms_female-medium",
      settings.model ?? "qwen3.5:9b",
      settings.chatChannelId ?? null,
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

export interface MessageRow {
  id: number;
  channelKey: string; // "guildId:channelId" or "dm:userId"
  userId: string;
  userName: string;
  role: "user" | "assistant" | "system" | "tool";
  content: string;
  mode: "text" | "voice";
  createdAt: number;
}

export interface UserFactRow {
  id: number;
  userId: string;
  fact: string;
  createdAt: number;
  updatedAt: number;
}

export interface GuildSettingsRow {
  guildId: string;
  ttsEngine: string;
  ttsVoice: string;
  model: string;
  chatChannelId?: string | null;
  updatedAt: number;
}

export const INIT_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  channel_key TEXT NOT NULL,
  user_id TEXT NOT NULL,
  user_name TEXT NOT NULL,
  role TEXT NOT NULL,
  content TEXT NOT NULL,
  mode TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_messages_channel ON messages(channel_key, created_at);

CREATE TABLE IF NOT EXISTS user_facts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  fact TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_user_facts_user ON user_facts(user_id);

CREATE TABLE IF NOT EXISTS guild_settings (
  guild_id TEXT PRIMARY KEY,
  tts_engine TEXT NOT NULL,
  tts_voice TEXT NOT NULL,
  model TEXT NOT NULL,
  chat_channel_id TEXT,
  updated_at INTEGER NOT NULL
);
`;

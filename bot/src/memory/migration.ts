// Additive migration: user_facts remains an unscoped legacy archive until its owner imports a row.
export const MEMORY_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS memory_profiles (
 scope TEXT NOT NULL, user_id TEXT NOT NULL, display_name TEXT NOT NULL,
 auto_enabled INTEGER NOT NULL DEFAULT 1, generation INTEGER NOT NULL DEFAULT 0,
 updated_at INTEGER NOT NULL, PRIMARY KEY(scope,user_id)
);
CREATE TABLE IF NOT EXISTS memory_entries (
 id INTEGER PRIMARY KEY AUTOINCREMENT, scope TEXT NOT NULL, user_id TEXT NOT NULL,
 category TEXT NOT NULL, memory_key TEXT NOT NULL, value TEXT NOT NULL,
 source_id TEXT NOT NULL, source_text TEXT NOT NULL, model TEXT NOT NULL,
 created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
 UNIQUE(scope,user_id,memory_key)
);
CREATE TABLE IF NOT EXISTS memory_pending (
 scope TEXT NOT NULL, user_id TEXT NOT NULL, channel_key TEXT NOT NULL,
 candidate TEXT NOT NULL, source_id TEXT NOT NULL, source_text TEXT NOT NULL,
 generation INTEGER NOT NULL, expires_at INTEGER NOT NULL,
 PRIMARY KEY(scope,user_id,channel_key)
);
CREATE INDEX IF NOT EXISTS memory_owner ON memory_entries(scope,user_id);
CREATE TABLE IF NOT EXISTS memory_clear_pending (
 scope TEXT NOT NULL, user_id TEXT NOT NULL, channel_key TEXT NOT NULL,
 source_id TEXT NOT NULL, generation INTEGER NOT NULL, expires_at INTEGER NOT NULL,
 PRIMARY KEY(scope,user_id,channel_key)
);
CREATE TABLE IF NOT EXISTS turn_preferences (
 scope TEXT NOT NULL, user_id TEXT NOT NULL, think_enabled INTEGER NOT NULL DEFAULT 0,
 updated_at INTEGER NOT NULL, PRIMARY KEY(scope,user_id)
);
`;

export function migrateMemory(database: { exec(sql: string): unknown; prepare(sql: string): { all(): unknown[] } }): void {
  database.exec(MEMORY_SCHEMA_SQL);
  const columns = database.prepare("PRAGMA table_info(messages)").all() as Array<{ name: string }>;
  if (!columns.some((column) => column.name === "reply_to_user_id")) database.exec("ALTER TABLE messages ADD COLUMN reply_to_user_id TEXT");
}

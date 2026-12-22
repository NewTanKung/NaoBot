import { createRequire } from "node:module";
import path from "node:path";
import fs from "node:fs";
import { config } from "../config.js";
import { INIT_SCHEMA_SQL } from "./schema.js";
import { migrateMemory } from "./migration.js";

const require = createRequire(import.meta.url);
const { DatabaseSync } = require("node:sqlite");

function resolveDbPath(): string {
  if (config.DATABASE_PATH === ":memory:") return ":memory:";
  const directPath = path.resolve(process.cwd(), config.DATABASE_PATH);
  const parentPath = path.resolve(process.cwd(), "..", config.DATABASE_PATH);

  if (fs.existsSync(directPath)) return directPath;
  if (fs.existsSync(parentPath)) return parentPath;

  if (path.basename(process.cwd()).toLowerCase() === "naobot") {
    return directPath;
  }
  return parentPath;
}

// Ensure data folder exists
const dbPath = resolveDbPath();
const dbDir = path.dirname(dbPath);
if (!fs.existsSync(dbDir)) {
  fs.mkdirSync(dbDir, { recursive: true });
}

export const db = new DatabaseSync(dbPath);

// Enable WAL mode for high concurrency
db.exec("PRAGMA journal_mode = WAL;");
db.exec("PRAGMA synchronous = NORMAL;");

// Initialize tables
db.exec(INIT_SCHEMA_SQL);
migrateMemory(db);

const messageColumns = db.prepare("PRAGMA table_info(messages)").all() as Array<{ name: string }>;
if (!messageColumns.some((column) => column.name === "context_revision")) {
  db.exec("ALTER TABLE messages ADD COLUMN context_revision TEXT");
}

// Migration for chat_channel_id column
try {
  db.exec("ALTER TABLE guild_settings ADD COLUMN chat_channel_id TEXT;");
} catch {}

// Migration for enabled column (per-guild bot toggle)
try {
  db.exec("ALTER TABLE guild_settings ADD COLUMN enabled INTEGER NOT NULL DEFAULT 1;");
} catch {}

// Migration for music_channel_id column (dedicated music notification channel)
try {
  db.exec("ALTER TABLE guild_settings ADD COLUMN music_channel_id TEXT;");
} catch {}

console.log(`[DB] Connected to SQLite database at ${dbPath}`);

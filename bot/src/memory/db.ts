import { createRequire } from "node:module";
import path from "node:path";
import fs from "node:fs";
import { config } from "../config.js";
import { INIT_SCHEMA_SQL } from "./schema.js";

const require = createRequire(import.meta.url);
const { DatabaseSync } = require("node:sqlite");

// Ensure data folder exists
const dbPath = path.resolve(process.cwd(), "..", config.DATABASE_PATH);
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

console.log(`[DB] Connected to SQLite database at ${dbPath}`);

import { z } from "zod";
import dotenv from "dotenv";
import path from "node:path";
import fs from "node:fs";

// Load .env from project root or current dir
const rootEnv = path.resolve(process.cwd(), "..", ".env");
if (fs.existsSync(rootEnv)) {
  dotenv.config({ path: rootEnv });
} else {
  dotenv.config();
}

const configSchema = z.object({
  DISCORD_TOKEN: z.string().min(1, "DISCORD_TOKEN is required"),
  DISCORD_CLIENT_ID: z.string().min(1, "DISCORD_CLIENT_ID is required"),
  ALLOWED_GUILD_IDS: z.string().optional().default(""),
  ADMIN_ROLE_ID: z.string().optional().default(""),

  BOT_NAME: z.string().default("นาโอะ"),
  WAKE_WORDS: z.string().default("นาโอะ,นะโอะ,นาโอ,นะโอ,นาว,หนาว,เนา,เนาระ,น้องนาโอะ,nao,นาอ,now"),
  FOLLOWUP_WINDOW_SEC: z.coerce.number().default(20),

  OLLAMA_HOST: z.string().default("http://127.0.0.1:11434"),
  OLLAMA_MODEL: z.string().default("qwen3.5:9b"),
  VISION_MODEL: z.string().default("qwen2.5vl:3b"),
  OLLAMA_KEEP_ALIVE: z.string().default("30m"),

  VOICE_SERVICE_URL: z.string().default("http://127.0.0.1:8765"),

  TTS_ENGINE: z.enum(["piper", "f5"]).default("piper"),
  TTS_VOICE: z.string().default("th_TH-mms_female-medium"),

  DATABASE_PATH: z.string().default("./data/naobot.db"),
});

export type Config = z.infer<typeof configSchema>;

export function loadConfig(): Config {
  const parsed = configSchema.safeParse(process.env);
  if (!parsed.success) {
    console.error("Configuration validation error:", parsed.error.format());
    throw new Error("Invalid environment configuration. Check your .env file.");
  }
  return parsed.data;
}

export const config = loadConfig();

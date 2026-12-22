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

  TTS_ENGINE: z
    .enum(["voxcpm2", "piper", "f5"])
    .default("voxcpm2")
    .transform((value) => (value === "f5" ? "voxcpm2" : value)),
  TTS_VOICE: z.string().default("nao-cheerful"),

  DATABASE_PATH: z.string().default("./data/naobot.db"),
  MUSIC_DIR: z.string().default("./data/music"),
  YT_DLP_PATH: z.string().default("yt-dlp"),
  YT_DLP_COOKIES_FILE: z.string().default(""),
  YT_DLP_COOKIES_FROM_BROWSER: z.string().default(""),
  FFMPEG_PATH: z.string().default("ffmpeg"),
  FFPROBE_PATH: z.string().default("ffprobe"),
  DASHBOARD_ENABLED: z.string().default("false").transform(value => value === "true"),
  DASHBOARD_PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  DASHBOARD_PUBLIC_URL: z.string().url().default("https://nao.nisapakul.com"),
  DASHBOARD_OWNER_IDS: z.string().default(""),
  DASHBOARD_SESSION_SECRET: z.string().default(""),
  DASHBOARD_BRIDGE_KEY: z.string().default(""),
  DASHBOARD_CONNECTOR: z.string().default("false").transform(value => value === "true"),
  DASHBOARD_CONNECTOR_URL: z.string().default(""),
  DISCORD_CLIENT_SECRET: z.string().default(""),
  SWARM_ROUTER_URL: z.string().default(""),
  SWARM_CONTROL_PORT: z.coerce.number().int().min(0).max(65535).default(0),
  SWARM_CONTROL_TOKEN: z.string().default(""),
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

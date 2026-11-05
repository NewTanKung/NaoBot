import { config } from "./config.js";
import { createDiscordClient } from "./discord/client.js";
import { voiceServiceClient } from "./voice-client.js";
import "./memory/db.js"; // Initialize SQLite database

async function bootstrap() {
  console.log("==================================================");
  console.log(`🤖 Starting NaoBot (${config.BOT_NAME})`);
  console.log("==================================================");
  console.log(`- Database path: ${config.DATABASE_PATH}`);
  console.log(`- Ollama host:   ${config.OLLAMA_HOST} (model: ${config.OLLAMA_MODEL})`);
  console.log(`- Voice-service: ${config.VOICE_SERVICE_URL}`);
  console.log(`- TTS default:   ${config.TTS_ENGINE} (${config.TTS_VOICE})`);
  console.log("--------------------------------------------------");

  // 1. Check Voice Service health
  const voiceOk = await voiceServiceClient.checkHealth();
  if (voiceOk) {
    console.log("✅ Voice-service is ONLINE and connected.");
  } else {
    console.warn("⚠️ Voice-service is OFFLINE or still starting up at " + config.VOICE_SERVICE_URL);
    console.warn("   (Voice features will become active once voice-service is running)");
  }

  // 2. Validate Discord Token
  if (!config.DISCORD_TOKEN || config.DISCORD_TOKEN === "your_discord_bot_token_here") {
    console.error("❌ DISCORD_TOKEN is not configured in .env!");
    console.error("   Please open .env and set your DISCORD_TOKEN and DISCORD_CLIENT_ID.");
    console.error("   (See README.md for instructions on creating a Discord Bot)");
    return;
  }

  // 3. Connect to Discord
  const client = createDiscordClient();
  try {
    await client.login(config.DISCORD_TOKEN);
  } catch (err: any) {
    console.error("❌ Failed to log in to Discord:", err.message);
  }
}

bootstrap().catch((err) => {
  console.error("Fatal error during bootstrap:", err);
  process.exit(1);
});

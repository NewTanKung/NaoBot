import { config } from "./config.js";
import { createDiscordClient } from "./discord/client.js";
import { voiceServiceClient } from "./voice-client.js";
import { globalMCPManager } from "./llm/mcp/client-manager.js";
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

  // 3. Initialize MCP Manager
  console.log("🔌 Initializing MCP Manager and Tools...");
  await globalMCPManager.initialize().catch((err) => {
    console.error("⚠️ Failed to initialize MCP Manager:", err);
  });

  // 4. Connect to Discord
  let client = createDiscordClient(true);
  try {
    await client.login(config.DISCORD_TOKEN);
  } catch (err: any) {
    const isDisallowedIntents =
      err.code === "DisallowedIntents" ||
      err.message?.toLowerCase().includes("disallowed intents");

    if (isDisallowedIntents) {
      console.warn("--------------------------------------------------");
      console.warn("⚠️ Discord rejected login with MessageContent intent (ยังไม่ได้เปิดใน Developer Portal)");
      console.warn("🔄 กำลังเชื่อมต่อใหม่ในโหมด Slash Commands & Voice Channel (ไม่ต้องใช้ MessageContent)...");
      client = createDiscordClient(false);
      try {
        await client.login(config.DISCORD_TOKEN);
        console.log("--------------------------------------------------");
        console.log("✅ บอทเชื่อมต่อ Discord สำเร็จแล้ว!");
        console.log("💡 คำสั่ง Slash (/join, /leave, /ask, ฯลฯ) และการคุยในห้อง Voice ใช้งานได้ 100%");
        console.log("👉 หากต้องการให้บอทตอบเมื่อพิมพ์ @mention ในช่องแชททั่วไปด้วย:");
        console.log("   1. เข้า https://discord.com/developers/applications");
        console.log("   2. ไปที่เมนู Bot -> เลื่อนลงมาที่ Privileged Gateway Intents");
        console.log("   3. กดเปิดสวิตช์ [Message Content Intent] แล้วกด Save Changes");
        console.log("--------------------------------------------------");
      } catch (retryErr: any) {
        console.error("❌ Failed to log in to Discord on retry:", retryErr.message);
      }
    } else {
      console.error("❌ Failed to log in to Discord:", err.message);
    }
  }
}

process.on("SIGINT", async () => {
  console.log("\n🛑 Shutting down NaoBot...");
  await globalMCPManager.shutdown();
  process.exit(0);
});

process.on("SIGTERM", async () => {
  console.log("\n🛑 Shutting down NaoBot...");
  await globalMCPManager.shutdown();
  process.exit(0);
});

bootstrap().catch((err) => {
  console.error("Fatal error during bootstrap:", err);
  process.exit(1);
});

import { config } from "./config.js";
import { voiceServiceClient } from "./voice-client.js";
import { globalMCPManager } from "./llm/mcp/client-manager.js";
import { db } from "./memory/db.js"; // Initialize SQLite database
import { projectRoot } from "./dashboard/files.js";
import { createDashboard } from "./dashboard/server.js";
import { startDashboardConnector } from "./dashboard/connector.js";
import { SystemController } from "./services/system-control.js";
import { startSwarmHookServer, type SwarmHookHandle } from "./services/swarm-hook.js";

let dashboard: Awaited<ReturnType<typeof createDashboard>> | undefined;
let stopConnector: (() => void) | undefined;
let swarmHook: SwarmHookHandle | undefined;
const system = new SystemController();

async function bootstrap() {
  if (config.SWARM_CONTROL_PORT > 0 && config.SWARM_CONTROL_TOKEN.length >= 16) {
    swarmHook = await startSwarmHookServer({
      port: config.SWARM_CONTROL_PORT,
      token: config.SWARM_CONTROL_TOKEN,
      projectRoot,
      getClient: () => system.getClient(),
      getDb: () => db,
    });
    console.log(`[SwarmHook] Listening on 127.0.0.1:${swarmHook.port}`);
  }

  if (config.DASHBOARD_ENABLED) {
    dashboard = await createDashboard({
      client: () => system.getClient(),
      controls: system,
    });
    await dashboard.app.listen({ host: "127.0.0.1", port: config.DASHBOARD_PORT });
    console.log(`[Dashboard] Listening on 127.0.0.1:${config.DASHBOARD_PORT}`);
    if (config.DASHBOARD_CONNECTOR) {
      if (config.DASHBOARD_BRIDGE_KEY.length < 32) {
        throw new Error("DASHBOARD_BRIDGE_KEY must contain at least 32 characters");
      }
      stopConnector = startDashboardConnector();
    }
  }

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
    console.warn("   (Can be started from the Admin Web Dashboard or manually)");
  }

  // 2. Initialize MCP Manager
  console.log("🔌 Initializing MCP Manager and Tools...");
  await globalMCPManager.initialize().catch((err) => {
    console.error("⚠️ Failed to initialize MCP Manager:", err);
  });

  // 3. Connect to Discord (keep Dashboard + Connector alive even if login fails so Owner can retry from web)
  try {
    await system.controlBot("start");
    console.log("✅ บอทเชื่อมต่อ Discord สำเร็จแล้ว!");
  } catch (err: any) {
    console.error("❌ Failed to start Discord bot on bootstrap:", err?.message ?? err);
    if (config.DASHBOARD_ENABLED) {
      console.log("💡 Dashboard ยังเปิดทำงานอยู่ — เจ้าของบอทสามารถกดเปิดบอทได้จากหน้าเว็บ");
    }
  }
}

async function handleShutdown() {
  stopConnector?.();
  console.log("\n🛑 Shutting down NaoBot...");
  await swarmHook?.close();
  await globalMCPManager.shutdown();
  await dashboard?.app.close();
  await system.shutdown();
  process.exit(0);
}

process.on("SIGINT", () => void handleShutdown());
process.on("SIGTERM", () => void handleShutdown());

bootstrap().catch((err) => {
  console.error("Fatal error during bootstrap:", err);
  process.exit(1);
});

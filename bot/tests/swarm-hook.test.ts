import { describe, expect, it, afterEach } from "vitest";
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { startSwarmHookServer, type SwarmHookHandle } from "../src/services/swarm-hook.js";
import { resolveOllamaHost } from "../src/llm/ollama.js";
import { resolveVoiceBaseUrl } from "../src/voice-client.js";
import { config } from "../src/config.js";

const require = createRequire(import.meta.url);
const { DatabaseSync } = require("node:sqlite");

describe("swarm-hook loopback control server", () => {
  let handle: SwarmHookHandle | undefined;
  let tempDir: string | undefined;

  afterEach(async () => {
    await handle?.close();
    handle = undefined;
    if (tempDir) {
      fs.rmSync(tempDir, { recursive: true, force: true });
      tempDir = undefined;
    }
  });

  it("rejects unauthorized requests and reports accurate idle state", async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "naobot-swarm-hook-"));
    const db = new DatabaseSync(":memory:");
    let activeTurns = 2;
    let activeVoice = 1;
    const token = "test-swarm-token-1234567890";

    handle = await startSwarmHookServer({
      port: 0,
      token,
      projectRoot: tempDir,
      getClient: () => ({ isReady: () => true } as any),
      getDb: () => db,
      getActiveTurns: () => activeTurns,
      getActiveVoiceCount: () => activeVoice,
      getLastBusyAt: () => Date.now() - 45_000,
    });

    const base = `http://127.0.0.1:${handle.port}`;
    const unauth = await fetch(`${base}/internal/swarm-idle`);
    expect(unauth.status).toBe(401);

    const wrong = await fetch(`${base}/internal/swarm-idle`, {
      headers: { authorization: "Bearer wrong-token-value" },
    });
    expect(wrong.status).toBe(401);

    const busyRes = await fetch(`${base}/internal/swarm-idle`, {
      headers: { authorization: `Bearer ${token}` },
    });
    expect(busyRes.status).toBe(200);
    const busy = await busyRes.json() as any;
    expect(busy.ready).toBe(true);
    expect(busy.activeTurns).toBe(2);
    expect(busy.activeVoiceSessions).toBe(1);
    expect(busy.idleSinceMs).toBe(0);

    activeTurns = 0;
    activeVoice = 0;
    const idleRes = await fetch(`${base}/internal/swarm-idle`, {
      headers: { authorization: `Bearer ${token}` },
    });
    const idle = await idleRes.json() as any;
    expect(idle.activeTurns).toBe(0);
    expect(idle.activeVoiceSessions).toBe(0);
    expect(idle.idleSinceMs).toBeGreaterThanOrEqual(40_000);

    db.close();
  });

  it("creates a valid WAL-safe SQLite snapshot via VACUUM INTO", async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "naobot-swarm-snap-"));
    const dbPath = path.join(tempDir, "naobot.db");
    const db = new DatabaseSync(dbPath);
    db.exec("PRAGMA journal_mode = WAL; CREATE TABLE notes (id INTEGER PRIMARY KEY, text TEXT);");
    db.prepare("INSERT INTO notes (text) VALUES (?)").run("สวัสดีจากเครื่องหลัก");
    const token = "snapshot-token-abcdef123456";

    handle = await startSwarmHookServer({
      port: 0,
      token,
      projectRoot: tempDir,
      getClient: () => undefined,
      getDb: () => db,
    });

    const res = await fetch(`http://127.0.0.1:${handle.port}/internal/db-snapshot`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
    });
    expect(res.status).toBe(200);
    const body = await res.json() as { ok: boolean; path: string };
    expect(body.ok).toBe(true);
    expect(body.path.startsWith(path.resolve(tempDir, "data", "runtime", "swarm-snapshots"))).toBe(true);
    expect(fs.existsSync(body.path)).toBe(true);

    const copy = new DatabaseSync(body.path);
    const row = copy.prepare("SELECT text FROM notes WHERE id = 1").get() as { text: string };
    expect(row.text).toBe("สวัสดีจากเครื่องหลัก");
    copy.close();
    db.close();
  });

  it("routes ollama and voice base URLs through SWARM_ROUTER_URL when set", () => {
    const prevRouter = config.SWARM_ROUTER_URL;
    try {
      (config as any).SWARM_ROUTER_URL = "";
      expect(resolveOllamaHost()).toBe(config.OLLAMA_HOST);
      expect(resolveVoiceBaseUrl()).toBe(config.VOICE_SERVICE_URL);

      (config as any).SWARM_ROUTER_URL = "http://127.0.0.1:18766/";
      expect(resolveOllamaHost()).toBe("http://127.0.0.1:18766/ollama");
      expect(resolveVoiceBaseUrl()).toBe("http://127.0.0.1:18766/voice");
    } finally {
      (config as any).SWARM_ROUTER_URL = prevRouter;
    }
  });
});

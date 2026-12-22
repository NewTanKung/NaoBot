import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import type { Client } from "discord.js";
import { config } from "../config.js";
import { HttpError } from "../dashboard/auth.js";
import { projectRoot } from "../dashboard/files.js";
import { createDiscordClient } from "../discord/client.js";
import { voiceServiceClient } from "../voice-client.js";
import { activeVoiceSessions } from "../voice/session.js";

export type ServiceState = "online" | "starting" | "stopping" | "offline";

export type SystemAction = "start" | "stop" | "restart";

export interface SystemStatus {
  bot: ServiceState;
  voice: ServiceState;
  voiceManaged: boolean;
}

export interface SystemControls {
  getStatus(): SystemStatus;
  controlBot(action: SystemAction): Promise<SystemStatus>;
  controlVoice(action: SystemAction): Promise<SystemStatus>;
  getClient(): Client | undefined;
  shutdown(): Promise<void>;
}

function waitForReady(client: Client, timeoutMs = 15_000): Promise<void> {
  if (client.isReady()) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      cleanup();
      resolve();
    }, timeoutMs);
    timer.unref();
    const onReady = () => {
      cleanup();
      resolve();
    };
    const cleanup = () => {
      clearTimeout(timer);
      client.off("clientReady", onReady);
      client.off("ready", onReady);
    };
    client.once("clientReady", onReady);
    client.once("ready", onReady);
  });
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class SystemController implements SystemControls {
  private activeClient: Client | undefined;
  private botState: ServiceState = "offline";
  private voiceProc: ChildProcess | null = null;
  private voiceState: ServiceState = "offline";
  private botQueue: Promise<unknown> = Promise.resolve();
  private voiceQueue: Promise<unknown> = Promise.resolve();

  getClient(): Client | undefined {
    return this.activeClient;
  }

  getStatus(): SystemStatus {
    const bot =
      this.botState === "starting" || this.botState === "stopping"
        ? this.botState
        : this.activeClient?.isReady()
          ? "online"
          : this.botState;
    return {
      bot,
      voice: this.voiceState,
      voiceManaged: Boolean(this.voiceProc && this.voiceProc.exitCode === null),
    };
  }

  private runSerialized<T>(
    queue: "bot" | "voice",
    task: () => Promise<T>,
  ): Promise<T> {
    const prev = queue === "bot" ? this.botQueue : this.voiceQueue;
    const next = prev.catch(() => {}).then(task);
    if (queue === "bot") this.botQueue = next;
    else this.voiceQueue = next;
    return next;
  }

  async controlBot(action: SystemAction): Promise<SystemStatus> {
    return this.runSerialized("bot", async () => {
      if (action === "start") {
        await this.startBotInternal();
      } else if (action === "stop") {
        await this.stopBotInternal();
      } else {
        await this.stopBotInternal();
        await this.startBotInternal();
      }
      return this.getStatus();
    });
  }

  async controlVoice(action: SystemAction): Promise<SystemStatus> {
    return this.runSerialized("voice", async () => {
      if (action === "start") {
        await this.startVoiceInternal();
      } else if (action === "stop") {
        await this.stopVoiceInternal();
      } else {
        if (this.voiceProc) {
          await this.stopVoiceInternal();
        }
        await this.startVoiceInternal();
      }
      return this.getStatus();
    });
  }

  private async startBotInternal(): Promise<void> {
    if (this.activeClient?.isReady() || this.botState === "starting") return;
    if (
      !config.DISCORD_TOKEN ||
      config.DISCORD_TOKEN === "your_discord_bot_token_here"
    ) {
      this.botState = "offline";
      throw new HttpError(503, "ยังไม่ได้ตั้งค่า DISCORD_TOKEN ใน .env");
    }

    this.botState = "starting";
    if (this.activeClient) {
      try {
        this.activeClient.destroy();
      } catch {}
      this.activeClient = undefined;
    }

    let client = createDiscordClient(true);
    this.activeClient = client;

    try {
      await client.login(config.DISCORD_TOKEN);
    } catch (err: any) {
      const isDisallowedIntents =
        err?.code === "DisallowedIntents" ||
        err?.message?.toLowerCase().includes("disallowed intents");

      if (!isDisallowedIntents) {
        try {
          client.destroy();
        } catch {}
        this.activeClient = undefined;
        this.botState = "offline";
        console.error("[System] Failed to log in to Discord:", err?.message ?? err);
        throw new HttpError(502, "เชื่อมต่อ Discord ไม่สำเร็จ กรุณาตรวจสอบโทเคนหรือเครือข่าย");
      }

      console.warn(
        "[System] Discord rejected MessageContent intent. Retrying without MessageContent...",
      );
      try {
        client.destroy();
      } catch {}
      client = createDiscordClient(false);
      this.activeClient = client;
      try {
        await client.login(config.DISCORD_TOKEN);
      } catch (retryErr: any) {
        try {
          client.destroy();
        } catch {}
        this.activeClient = undefined;
        this.botState = "offline";
        console.error(
          "[System] Failed to log in to Discord on retry:",
          retryErr?.message ?? retryErr,
        );
        throw new HttpError(502, "เชื่อมต่อ Discord ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง");
      }
    }

    await waitForReady(client, 15_000);
    this.botState = client.isReady() ? "online" : "starting";
  }

  private async stopBotInternal(): Promise<void> {
    this.botState = "stopping";
    for (const session of [...activeVoiceSessions.values()]) {
      try {
        session.destroy();
      } catch {}
    }
    if (this.activeClient) {
      try {
        await this.activeClient.destroy();
      } catch {}
      this.activeClient = undefined;
    }
    this.botState = "offline";
  }

  private async startVoiceInternal(): Promise<void> {
    if (await voiceServiceClient.checkHealth()) {
      this.voiceState = "online";
      return;
    }

    if (this.voiceProc && this.voiceProc.exitCode === null) {
      this.voiceState = "starting";
      return;
    }

    const voiceDir = path.resolve(projectRoot, "voice-service");
    if (!existsSync(voiceDir)) {
      this.voiceState = "offline";
      throw new HttpError(503, "ไม่พบโฟลเดอร์ voice-service ในโปรเจกต์");
    }

    const venvWin = path.join(voiceDir, ".venv", "Scripts", "python.exe");
    const venvPosix = path.join(voiceDir, ".venv", "bin", "python");
    const pythonExe = existsSync(venvWin)
      ? venvWin
      : existsSync(venvPosix)
        ? venvPosix
        : "python";

    let host = "127.0.0.1";
    let port = "8765";
    try {
      const parsed = new URL(config.VOICE_SERVICE_URL);
      host = parsed.hostname || host;
      port = parsed.port || port;
    } catch {}

    this.voiceState = "starting";
    const child = spawn(
      pythonExe,
      ["-m", "uvicorn", "app.main:app", "--host", host, "--port", port],
      {
        cwd: voiceDir,
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
        env: { ...process.env, PYTHONIOENCODING: "utf-8" },
      },
    );
    this.voiceProc = child;

    child.stdout?.on("data", (chunk) => {
      const line = String(chunk).trim();
      if (line) console.log(`[VoiceService] ${line}`);
    });
    child.stderr?.on("data", (chunk) => {
      const line = String(chunk).trim();
      if (line) console.warn(`[VoiceService] ${line}`);
    });
    child.once("error", (err) => {
      console.error("[System] Failed to spawn Voice Service:", err.message);
      if (this.voiceProc === child) {
        this.voiceProc = null;
        this.voiceState = "offline";
      }
    });
    child.once("exit", () => {
      if (this.voiceProc === child) {
        this.voiceProc = null;
        this.voiceState = "offline";
      }
    });

    // Wait up to 10s for FastAPI health check; if still booting, stay in "starting"
    for (let i = 0; i < 20; i++) {
      if (!this.voiceProc || this.voiceProc.exitCode !== null) {
        this.voiceState = "offline";
        throw new HttpError(502, "เปิด Voice Service ไม่สำเร็จ กรุณาตรวจ Log ในเครื่อง");
      }
      if (await voiceServiceClient.checkHealth()) {
        this.voiceState = "online";
        return;
      }
      await sleep(500);
    }
  }

  private async stopVoiceInternal(): Promise<void> {
    const proc = this.voiceProc;
    if (!proc || proc.exitCode !== null) {
      this.voiceProc = null;
      const alive = await voiceServiceClient.checkHealth();
      if (alive) {
        this.voiceState = "online";
        throw new HttpError(
          409,
          "Voice Service ถูกเปิดจากภายนอก ไม่สามารถปิดจากหน้าเว็บได้",
        );
      }
      this.voiceState = "offline";
      return;
    }

    this.voiceState = "stopping";
    const pid = proc.pid;
    if (process.platform === "win32" && pid) {
      try {
        spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], {
          windowsHide: true,
        });
      } catch {}
    } else {
      try {
        proc.kill("SIGTERM");
      } catch {}
    }

    for (let i = 0; i < 10; i++) {
      if (proc.exitCode !== null || proc.killed) break;
      await sleep(200);
    }
    this.voiceProc = null;
    this.voiceState = "offline";
  }

  async shutdown(): Promise<void> {
    await this.stopBotInternal().catch(() => {});
    if (this.voiceProc && this.voiceProc.exitCode === null) {
      await this.stopVoiceInternal().catch(() => {});
    }
  }
}

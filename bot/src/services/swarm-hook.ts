import http from "node:http";
import { randomUUID, timingSafeEqual, createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { Client } from "discord.js";
import type { DatabaseSync } from "node:sqlite";
import { activeVoiceSessions } from "../voice/session.js";
import { getActiveTurnCount, getLastActivityTimestamp } from "../dashboard/activity.js";

export interface SwarmHookOptions {
  port: number;
  token: string;
  projectRoot: string;
  getClient: () => Client | undefined;
  getDb: () => DatabaseSync;
  getActiveTurns?: () => number;
  getActiveVoiceCount?: () => number;
  getLastBusyAt?: () => number;
}

export interface SwarmHookHandle {
  port: number;
  close(): Promise<void>;
}

function constantTimeTokenMatch(supplied: string | undefined, expected: string): boolean {
  if (!supplied || !supplied.startsWith("Bearer ")) return false;
  const candidate = supplied.slice("Bearer ".length).trim();
  if (!candidate) return false;
  const a = createHash("sha256").update(candidate).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

function writeJson(res: http.ServerResponse, status: number, body: unknown): void {
  const payload = Buffer.from(JSON.stringify(body), "utf8");
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": payload.length,
    "cache-control": "no-store",
  });
  res.end(payload);
}

export async function startSwarmHookServer(options: SwarmHookOptions): Promise<SwarmHookHandle> {
  if (!options.token || options.token.length < 16) {
    throw new Error("SWARM_CONTROL_TOKEN must contain at least 16 characters");
  }

  const getActiveTurns = options.getActiveTurns ?? getActiveTurnCount;
  const getActiveVoiceCount = options.getActiveVoiceCount ?? (() => activeVoiceSessions.size);
  const getLastBusyAt = options.getLastBusyAt ?? getLastActivityTimestamp;

  const server = http.createServer((req, res) => {
    try {
      if (!constantTimeTokenMatch(req.headers.authorization, options.token)) {
        writeJson(res, 401, { ok: false, error: "Unauthorized" });
        return;
      }

      const method = (req.method ?? "GET").toUpperCase();
      const urlPath = (req.url ?? "/").split("?")[0];

      if (method === "GET" && urlPath === "/internal/swarm-idle") {
        const activeTurns = getActiveTurns();
        const activeVoice = getActiveVoiceCount();
        const nowMs = Date.now();
        const isIdle = activeTurns === 0 && activeVoice === 0;
        const idleSinceMs = isIdle ? Math.max(0, nowMs - getLastBusyAt()) : 0;

        writeJson(res, 200, {
          ok: true,
          ready: Boolean(options.getClient()?.isReady()),
          activeTurns,
          activeVoiceSessions: activeVoice,
          idleSinceMs,
          nowMs,
        });
        return;
      }

      if (method === "POST" && urlPath === "/internal/db-snapshot") {
        const snapshotDir = path.resolve(options.projectRoot, "data", "runtime", "swarm-snapshots");
        fs.mkdirSync(snapshotDir, { recursive: true });
        const fileName = `snapshot-${Date.now()}-${randomUUID().slice(0, 8)}.db`;
        const snapshotPath = path.join(snapshotDir, fileName);

        const db = options.getDb();
        db.prepare("VACUUM INTO ?").run(snapshotPath);

        writeJson(res, 200, { ok: true, path: snapshotPath });
        return;
      }

      writeJson(res, 404, { ok: false, error: "Not found" });
    } catch (err: any) {
      writeJson(res, 500, { ok: false, error: String(err?.message ?? err) });
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });

  const address = server.address();
  const actualPort = typeof address === "object" && address ? address.port : options.port;

  return {
    port: actualPort,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
      }),
  };
}

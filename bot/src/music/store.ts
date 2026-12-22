import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { config } from "../config.js";
import { db as defaultDb } from "../memory/db.js";
import type { StoredMp3Track } from "./types.js";

export const MAX_MP3_FILE_BYTES = 25 * 1024 * 1024; // 25 MB
export const MAX_MP3_TRACKS_PER_GUILD = 100;
export const MAX_MP3_GUILD_BYTES = 500 * 1024 * 1024; // 500 MB
export const MAX_UPLOAD_CHUNK_BYTES = 70_000;
const UPLOAD_TTL_MS = 10 * 60 * 1000;

interface SqliteDb {
  prepare(sql: string): {
    all(...args: any[]): any[];
    get(...args: any[]): any;
    run(...args: any[]): { changes: number | bigint };
  };
}

interface UploadSession {
  id: string;
  guildId: string;
  userId: string;
  title: string;
  originalFilename: string;
  totalSize: number;
  totalChunks: number;
  receivedSize: number;
  nextChunkIndex: number;
  tempPath: string;
  createdAt: number;
  updatedAt: number;
}

export type AudioProbeFn = (filePath: string) => Promise<number | null>;

function resolveMusicDir(configured: string): string {
  if (path.isAbsolute(configured)) return configured;
  const directPath = path.resolve(process.cwd(), configured);
  const parentPath = path.resolve(process.cwd(), "..", configured);
  if (fs.existsSync(directPath)) return directPath;
  if (fs.existsSync(parentPath)) return parentPath;
  if (path.basename(process.cwd()).toLowerCase() === "naobot") {
    return directPath;
  }
  return parentPath;
}

function sanitizeGuildId(guildId: string): string {
  if (!/^\d{1,30}$/.test(guildId)) {
    throw new Error("Invalid guild id");
  }
  return guildId;
}

function sanitizeTrackId(trackId: string): string {
  if (!/^[a-f0-9-]{8,64}$/i.test(trackId)) {
    throw new Error("รหัสเพลงไม่ถูกต้อง");
  }
  return trackId;
}

function hasMp3MagicBytes(header: Buffer): boolean {
  if (header.length < 3) return false;
  // ID3v2 header
  if (header[0] === 0x49 && header[1] === 0x44 && header[2] === 0x33) {
    return true;
  }
  // MPEG audio frame sync (0xFF followed by 0xE0..0xFF)
  if (header[0] === 0xff && (header[1] & 0xe0) === 0xe0) {
    return true;
  }
  return false;
}

export function defaultFfprobeDuration(filePath: string): Promise<number | null> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      config.FFPROBE_PATH,
      [
        "-v",
        "error",
        "-show_entries",
        "format=duration",
        "-of",
        "default=noprint_wrappers=1:nokey=1",
        filePath,
      ],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      try {
        child.kill("SIGKILL");
      } catch {}
      reject(new Error("ตรวจสอบไฟล์ MP3 ใช้เวลานานเกินไป"));
    }, 10_000);
    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });
    child.on("error", (err: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      if (err.code === "ENOENT") {
        // Fallback when ffprobe is not installed: rely on magic bytes check
        resolve(null);
        return;
      }
      reject(new Error(`ไม่สามารถตรวจสอบไฟล์เสียงได้: ${err.message}`));
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        reject(new Error("ไฟล์เสียง MP3 เสียหายหรือไม่สามารถอ่านได้"));
        return;
      }
      const parsed = Number.parseFloat(stdout.trim());
      resolve(Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed) : null);
    });
  });
}

function rowToTrack(row: any): StoredMp3Track {
  return {
    id: row.id,
    guildId: row.guild_id,
    title: row.title,
    originalFilename: row.original_filename,
    filePath: row.file_path,
    sizeBytes: row.size_bytes,
    durationSec: row.duration_sec ?? null,
    uploadedBy: row.uploaded_by,
    createdAt: row.created_at,
  };
}

export class MusicStore {
  private readonly database: SqliteDb;
  private readonly baseDir: string;
  private readonly tmpDir: string;
  private readonly probe: AudioProbeFn;
  private readonly uploads = new Map<string, UploadSession>();

  constructor(options?: {
    db?: SqliteDb;
    musicDir?: string;
    probe?: AudioProbeFn;
  }) {
    this.database = options?.db ?? defaultDb;
    this.baseDir = options?.musicDir
      ? path.resolve(options.musicDir)
      : resolveMusicDir(config.MUSIC_DIR);
    this.tmpDir = path.join(this.baseDir, ".tmp");
    this.probe = options?.probe ?? defaultFfprobeDuration;
    fs.mkdirSync(this.baseDir, { recursive: true });
    fs.mkdirSync(this.tmpDir, { recursive: true });
  }

  private cleanupExpiredUploads() {
    const now = Date.now();
    for (const [id, session] of this.uploads.entries()) {
      if (now - session.updatedAt > UPLOAD_TTL_MS) {
        this.uploads.delete(id);
        try {
          if (fs.existsSync(session.tempPath)) fs.unlinkSync(session.tempPath);
        } catch {}
      }
    }
  }

  private guildDir(guildId: string): string {
    const safeGuild = sanitizeGuildId(guildId);
    const dir = path.join(this.baseDir, safeGuild);
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }

  listTracks(guildId: string): StoredMp3Track[] {
    const rows = this.database
      .prepare(
        `SELECT * FROM music_tracks WHERE guild_id = ? ORDER BY created_at DESC`,
      )
      .all(guildId);
    return rows.map(rowToTrack);
  }

  getTrack(guildId: string, trackId: string): StoredMp3Track | null {
    const row = this.database
      .prepare(`SELECT * FROM music_tracks WHERE guild_id = ? AND id = ?`)
      .get(guildId, trackId);
    return row ? rowToTrack(row) : null;
  }

  searchTracks(guildId: string, query: string, limit = 25): StoredMp3Track[] {
    const trimmed = query.trim().toLowerCase();
    const safeLimit = Math.max(1, Math.min(25, limit));
    if (!trimmed) {
      const rows = this.database
        .prepare(
          `SELECT * FROM music_tracks WHERE guild_id = ? ORDER BY created_at DESC LIMIT ?`,
        )
        .all(guildId, safeLimit);
      return rows.map(rowToTrack);
    }
    const pattern = `%${trimmed}%`;
    const rows = this.database
      .prepare(
        `SELECT * FROM music_tracks
         WHERE guild_id = ? AND (LOWER(title) LIKE ? OR LOWER(original_filename) LIKE ?)
         ORDER BY created_at DESC LIMIT ?`,
      )
      .all(guildId, pattern, pattern, safeLimit);
    return rows.map(rowToTrack);
  }

  deleteTrack(guildId: string, trackId: string): boolean {
    const safeId = sanitizeTrackId(trackId);
    const existing = this.getTrack(guildId, safeId);
    if (!existing) return false;
    this.database
      .prepare(`DELETE FROM music_tracks WHERE guild_id = ? AND id = ?`)
      .run(guildId, safeId);
    try {
      const resolved = path.resolve(existing.filePath);
      const expectedDir = path.resolve(this.baseDir, sanitizeGuildId(guildId));
      if (
        resolved.startsWith(expectedDir + path.sep) &&
        fs.existsSync(resolved)
      ) {
        fs.unlinkSync(resolved);
      }
    } catch {}
    return true;
  }

  initUpload(params: {
    guildId: string;
    userId: string;
    filename: string;
    title: string;
    totalSize: number;
    totalChunks: number;
  }): { uploadId: string } {
    this.cleanupExpiredUploads();
    const safeGuild = sanitizeGuildId(params.guildId);
    const baseFilename = path.basename(params.filename.trim());
    if (!baseFilename.toLowerCase().endsWith(".mp3")) {
      throw new Error("รองรับเฉพาะไฟล์ .mp3 เท่านั้น");
    }
    const title = (params.title || baseFilename.replace(/\.mp3$/i, "")).trim();
    if (!title || title.length > 120) {
      throw new Error("ชื่อเพลงต้องมีความยาว 1-120 ตัวอักษร");
    }
    if (
      !Number.isInteger(params.totalSize) ||
      params.totalSize <= 0 ||
      params.totalSize > MAX_MP3_FILE_BYTES
    ) {
      throw new Error("ขนาดไฟล์ MP3 ต้องมากกว่า 0 และไม่เกิน 25 MB");
    }
    if (
      !Number.isInteger(params.totalChunks) ||
      params.totalChunks <= 0 ||
      params.totalChunks > 2000
    ) {
      throw new Error("จำนวน chunk ไม่ถูกต้อง");
    }

    const stats = this.database
      .prepare(
        `SELECT COUNT(*) AS count, COALESCE(SUM(size_bytes), 0) AS total_bytes FROM music_tracks WHERE guild_id = ?`,
      )
      .get(safeGuild) as { count: number; total_bytes: number };

    if (stats.count >= MAX_MP3_TRACKS_PER_GUILD) {
      throw new Error(
        `เซิร์ฟเวอร์นี้เก็บเพลงครบสูงสุด ${MAX_MP3_TRACKS_PER_GUILD} เพลงแล้ว กรุณาลบเพลงเก่าก่อน`,
      );
    }
    if (stats.total_bytes + params.totalSize > MAX_MP3_GUILD_BYTES) {
      throw new Error("พื้นที่เก็บเพลงของเซิร์ฟเวอร์เกินขีดจำกัด 500 MB แล้ว");
    }

    const uploadId = randomUUID();
    const tempPath = path.join(this.tmpDir, `${uploadId}.part`);
    fs.writeFileSync(tempPath, Buffer.alloc(0));

    const now = Date.now();
    this.uploads.set(uploadId, {
      id: uploadId,
      guildId: safeGuild,
      userId: params.userId,
      title,
      originalFilename: baseFilename.slice(0, 180),
      totalSize: params.totalSize,
      totalChunks: params.totalChunks,
      receivedSize: 0,
      nextChunkIndex: 0,
      tempPath,
      createdAt: now,
      updatedAt: now,
    });
    return { uploadId };
  }

  appendChunk(params: {
    uploadId: string;
    guildId: string;
    userId: string;
    index: number;
    data: Buffer;
  }): { receivedSize: number; nextChunkIndex: number } {
    this.cleanupExpiredUploads();
    const session = this.uploads.get(params.uploadId);
    if (
      !session ||
      session.guildId !== params.guildId ||
      session.userId !== params.userId
    ) {
      throw new Error("ไม่พบ session การอัปโหลดหรือหมดอายุแล้ว");
    }
    if (params.index !== session.nextChunkIndex) {
      throw new Error("ลำดับ chunk ไม่ถูกต้อง");
    }
    if (
      params.data.length === 0 ||
      params.data.length > MAX_UPLOAD_CHUNK_BYTES
    ) {
      throw new Error("ขนาด chunk ไม่ถูกต้อง");
    }
    if (session.receivedSize + params.data.length > session.totalSize) {
      this.abortUpload(params.uploadId);
      throw new Error("ขนาดข้อมูลที่อัปโหลดเกินขนาดไฟล์ที่แจ้งไว้");
    }
    fs.appendFileSync(session.tempPath, params.data);
    session.receivedSize += params.data.length;
    session.nextChunkIndex += 1;
    session.updatedAt = Date.now();
    return {
      receivedSize: session.receivedSize,
      nextChunkIndex: session.nextChunkIndex,
    };
  }

  async finalizeUpload(params: {
    uploadId: string;
    guildId: string;
    userId: string;
  }): Promise<StoredMp3Track> {
    this.cleanupExpiredUploads();
    const session = this.uploads.get(params.uploadId);
    if (
      !session ||
      session.guildId !== params.guildId ||
      session.userId !== params.userId
    ) {
      throw new Error("ไม่พบ session การอัปโหลดหรือหมดอายุแล้ว");
    }
    this.uploads.delete(params.uploadId);

    const removeTemp = () => {
      try {
        if (fs.existsSync(session.tempPath)) fs.unlinkSync(session.tempPath);
      } catch {}
    };

    try {
      if (
        session.nextChunkIndex !== session.totalChunks ||
        session.receivedSize !== session.totalSize
      ) {
        throw new Error("อัปโหลดไฟล์ไม่ครบถ้วน กรุณาลองใหม่");
      }

      const fd = fs.openSync(session.tempPath, "r");
      const header = Buffer.alloc(16);
      let bytesRead = 0;
      try {
        bytesRead = fs.readSync(fd, header, 0, header.length, 0);
      } finally {
        fs.closeSync(fd);
      }
      if (!hasMp3MagicBytes(header.subarray(0, bytesRead))) {
        throw new Error("ไฟล์นี้ไม่ใช่ไฟล์เสียง MP3 ที่ถูกต้อง");
      }

      const durationSec = await this.probe(session.tempPath);

      const trackId = randomUUID();
      const targetPath = path.join(
        this.guildDir(session.guildId),
        `${trackId}.mp3`,
      );
      fs.renameSync(session.tempPath, targetPath);

      const now = Date.now();
      this.database
        .prepare(
          `INSERT INTO music_tracks
           (id, guild_id, title, original_filename, file_path, size_bytes, duration_sec, uploaded_by, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          trackId,
          session.guildId,
          session.title,
          session.originalFilename,
          targetPath,
          session.totalSize,
          durationSec,
          session.userId,
          now,
        );

      return {
        id: trackId,
        guildId: session.guildId,
        title: session.title,
        originalFilename: session.originalFilename,
        filePath: targetPath,
        sizeBytes: session.totalSize,
        durationSec,
        uploadedBy: session.userId,
        createdAt: now,
      };
    } catch (err) {
      removeTemp();
      throw err;
    }
  }

  abortUpload(uploadId: string) {
    const session = this.uploads.get(uploadId);
    if (!session) return;
    this.uploads.delete(uploadId);
    try {
      if (fs.existsSync(session.tempPath)) fs.unlinkSync(session.tempPath);
    } catch {}
  }
}

export const musicStore = new MusicStore();

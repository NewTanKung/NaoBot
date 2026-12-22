import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import type { Readable } from "node:stream";
import { config } from "../config.js";
import type { MusicRequester, MusicTrack } from "./types.js";

export const MAX_PLAYLIST_TRACKS = 50;

export function buildBaseYtDlpArgs(): string[] {
  const args = ["-4", "--js-runtimes", "node", "--remote-components", "ejs:github"];
  if (config.YT_DLP_COOKIES_FILE.trim()) {
    args.push("--cookies", config.YT_DLP_COOKIES_FILE.trim());
  } else if (config.YT_DLP_COOKIES_FROM_BROWSER.trim()) {
    args.push("--cookies-from-browser", config.YT_DLP_COOKIES_FROM_BROWSER.trim());
  }
  return args;
}

export function isYoutubeUrl(input: string): boolean {
  const trimmed = input.trim();
  try {
    const url = new URL(trimmed);
    if (url.protocol !== "https:" && url.protocol !== "http:") return false;
    const host = url.hostname.toLowerCase();
    return (
      host === "youtube.com" ||
      host === "www.youtube.com" ||
      host === "m.youtube.com" ||
      host === "music.youtube.com" ||
      host === "youtu.be"
    );
  } catch {
    return false;
  }
}

function entryToUrl(entry: any): string | null {
  if (typeof entry?.webpage_url === "string" && entry.webpage_url.startsWith("http")) {
    return entry.webpage_url;
  }
  if (typeof entry?.url === "string") {
    if (entry.url.startsWith("http")) return entry.url;
    if (/^[a-zA-Z0-9_-]{6,20}$/.test(entry.url)) {
      return `https://www.youtube.com/watch?v=${entry.url}`;
    }
  }
  if (typeof entry?.id === "string" && /^[a-zA-Z0-9_-]{6,20}$/.test(entry.id)) {
    return `https://www.youtube.com/watch?v=${entry.id}`;
  }
  return null;
}

export async function resolveYoutube(
  input: string,
  requestedBy: MusicRequester,
): Promise<MusicTrack[]> {
  const query = input.trim();
  if (!query) {
    throw new Error("กรุณาระบุลิงก์ YouTube หรือชื่อเพลง");
  }

  const target = isYoutubeUrl(query) ? query : `ytsearch1:${query}`;

  const rawJson = await new Promise<string>((resolve, reject) => {
    const child = spawn(
      config.YT_DLP_PATH,
      [
        ...buildBaseYtDlpArgs(),
        "--dump-single-json",
        "--flat-playlist",
        "--no-warnings",
        "--playlist-end",
        String(MAX_PLAYLIST_TRACKS),
        target,
      ],
      { stdio: ["ignore", "pipe", "pipe"] },
    );

    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      try {
        child.kill("SIGKILL");
      } catch {}
      reject(new Error("ค้นหาเพลงจาก YouTube ใช้เวลานานเกินไป"));
    }, 20_000);

    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });
    child.on("error", (err: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      if (err.code === "ENOENT") {
        reject(
          new Error(
            `ไม่พบโปรแกรม yt-dlp (${config.YT_DLP_PATH}) กรุณาติดตั้ง yt-dlp หรือตั้งค่า YT_DLP_PATH ใน .env`,
          ),
        );
        return;
      }
      reject(new Error(`เรียกใช้ yt-dlp ไม่สำเร็จ: ${err.message}`));
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        const msg = stderr.trim().split("\n").at(-1) || "ไม่สามารถดึงข้อมูลจาก YouTube ได้";
        reject(new Error(`YouTube Error: ${msg.slice(0, 180)}`));
        return;
      }
      resolve(stdout);
    });
  });

  let data: any;
  try {
    data = JSON.parse(rawJson);
  } catch {
    throw new Error("อ่านข้อมูลเพลงจาก YouTube ไม่สำเร็จ");
  }

  const rawEntries: any[] = Array.isArray(data?.entries)
    ? data.entries
    : data && typeof data === "object"
      ? [data]
      : [];

  const tracks: MusicTrack[] = [];
  for (const entry of rawEntries) {
    if (!entry || typeof entry !== "object") continue;
    const url = entryToUrl(entry);
    if (!url) continue;
    const title =
      typeof entry.title === "string" && entry.title.trim()
        ? entry.title.trim()
        : "YouTube Track";
    if (title === "[Deleted video]" || title === "[Private video]") continue;
    const duration =
      typeof entry.duration === "number" && Number.isFinite(entry.duration)
        ? Math.round(entry.duration)
        : null;
    tracks.push({
      id: randomUUID(),
      source: "youtube",
      title,
      url,
      durationSec: duration,
      requestedBy,
      thumbnailUrl: typeof entry.thumbnail === "string" ? entry.thumbnail : null,
    });
    if (tracks.length >= MAX_PLAYLIST_TRACKS) break;
  }

  if (tracks.length === 0) {
    throw new Error("ไม่พบเพลงที่เล่นได้จาก YouTube");
  }
  return tracks;
}

export function spawnYoutubeAudioStream(
  url: string,
  onError?: (err: Error) => void,
): {
  stream: Readable;
  cleanup: () => void;
} {
  const ytdlp = spawn(
    config.YT_DLP_PATH,
    [
      ...buildBaseYtDlpArgs(),
      "-f",
      "bestaudio/best",
      "-o",
      "-",
      "--no-playlist",
      "--quiet",
      "--no-warnings",
      url,
    ],
    { stdio: ["ignore", "pipe", "pipe"] },
  );

  const ffmpeg = spawn(
    config.FFMPEG_PATH,
    ["-i", "pipe:0", "-f", "s16le", "-ar", "48000", "-ac", "2", "-loglevel", "error", "pipe:1"],
    { stdio: ["pipe", "pipe", "pipe"] },
  );

  let cleaned = false;
  let lastYtDlpError = "";
  let reportedError = false;
  const reportError = (err: Error) => {
    if (cleaned || reportedError) return;
    reportedError = true;
    onError?.(err);
  };
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    try {
      ytdlp.stdout.unpipe(ffmpeg.stdin);
    } catch {}
    try {
      ytdlp.kill("SIGKILL");
    } catch {}
    try {
      ffmpeg.kill("SIGKILL");
    } catch {}
    try {
      ffmpeg.stdin.destroy();
    } catch {}
    try {
      ytdlp.stdout.destroy();
    } catch {}
  };

  ytdlp.stdout.on("error", () => {});
  ffmpeg.stdin.on("error", () => {});
  ytdlp.stderr.on("data", (chunk) => {
    const text = chunk.toString().trim();
    if (text) {
      console.warn("[Music/yt-dlp]", text.slice(0, 200));
      const lastLine = text.split(/\r?\n/).filter(Boolean).at(-1);
      if (lastLine) lastYtDlpError = lastLine.slice(0, 200);
    }
  });
  ffmpeg.stderr.on("data", (chunk) => {
    const text = chunk.toString().trim();
    if (text) console.warn("[Music/ffmpeg]", text.slice(0, 200));
  });
  ytdlp.on("error", (err) => {
    console.error("[Music/yt-dlp] spawn error:", err.message);
    reportError(new Error(`เรียกใช้ yt-dlp ไม่สำเร็จ: ${err.message}`));
    cleanup();
  });
  ytdlp.on("close", (code) => {
    if (!cleaned && code !== 0 && code !== null) {
      reportError(new Error(lastYtDlpError || `yt-dlp จบการทำงานผิดพลาด (code ${code})`));
    }
  });
  ffmpeg.on("error", (err) => {
    console.error("[Music/ffmpeg] spawn error:", err.message);
    reportError(new Error(`เรียกใช้ ffmpeg ไม่สำเร็จ: ${err.message}`));
    cleanup();
  });
  ytdlp.stdout.pipe(ffmpeg.stdin);

  return { stream: ffmpeg.stdout, cleanup };
}

export type MusicSource = "youtube" | "mp3";
export type RepeatMode = "off" | "track" | "queue";
export type MusicCardState = "playing" | "paused" | "skipped" | "stopped" | "finished";

export interface MusicRequester {
  id: string;
  name: string;
}

export interface MusicTrack {
  id: string;
  source: MusicSource;
  title: string;
  url?: string;
  filePath?: string;
  trackId?: string;
  durationSec?: number | null;
  requestedBy: MusicRequester;
  thumbnailUrl?: string | null;
}

export interface StoredMp3Track {
  id: string;
  guildId: string;
  title: string;
  originalFilename: string;
  filePath: string;
  sizeBytes: number;
  durationSec: number | null;
  uploadedBy: string;
  createdAt: number;
}

export interface MusicQueueSnapshot {
  status: "idle" | "playing" | "paused";
  current: MusicTrack | null;
  queue: MusicTrack[];
  repeatMode: RepeatMode;
  elapsedSec: number;
}

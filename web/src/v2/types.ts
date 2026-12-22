import type React from "react";

export type Guild = {
  id: string;
  name: string;
  icon?: string | null;
};

export type User = {
  id: string;
  name: string;
  avatar: string | null;
};

export type Me = {
  user: User;
  owner: boolean;
  csrf: string;
};

export type PublicInfo = {
  loginReady: boolean;
  name?: string;
  backendOnline?: boolean;
  inviteUrl?: string | null;
};

export type PageId =
  | "overview"
  | "settings"
  | "voice"
  | "music"
  | "activity"
  | "memory"
  | "persona"
  | "tools";

export type ThemeMode = "auto" | "light" | "dark";

export type TtsEngine = "voxcpm2" | "piper";

export type PromptKind = "persona" | "voice";

export type ActivityItem = {
  id: string;
  guildId: string;
  phase: string;
  tool?: string;
  startedAt: number;
  updatedAt: number;
};

export type AuditItem = {
  id: number;
  actor: string;
  action: string;
  guildId: string | null;
  createdAt: number;
};

export type ServiceState = "online" | "starting" | "stopping" | "offline";

export type SystemStatus = {
  bot: ServiceState;
  voice: ServiceState;
  voiceManaged: boolean;
};

export type Snapshot = {
  at: number;
  discord: boolean;
  ollama: boolean;
  voice: boolean;
  system?: SystemStatus;
  mcp: { name: string; status: string }[];
  guilds: Guild[];
  activity: ActivityItem[];
  audit: AuditItem[];
};

export type ChannelInfo = {
  id: string;
  name: string;
};

export type MusicQueueItem = {
  id: string;
  source: "youtube" | "mp3";
  title: string;
  durationSec?: number | null;
  requestedBy: { name: string };
};

export type RepeatMode = "off" | "track" | "queue";

export type VoiceState = {
  channelId: string;
  channelName: string;
  active: boolean;
  mode?: "ai" | "music" | "tts";
  queueLength?: number;
  music?: {
    status: "idle" | "playing" | "paused";
    current: MusicQueueItem | null;
    queue: MusicQueueItem[];
    repeatMode?: RepeatMode;
    elapsedSec?: number;
  } | null;
};

export type GuildDetail = {
  settings: {
    model: string;
    chatChannelId: string | null;
    musicChannelId?: string | null;
    ttsEngine: TtsEngine;
    ttsVoice: string;
    enabled?: boolean;
  };
  voice: VoiceState | null;
  channels: ChannelInfo[];
};

export type VoicesMap = {
  voxcpm2: string[];
  piper: string[];
};

export type MusicTrack = {
  id: string;
  title: string;
  originalFilename: string;
  sizeBytes: number;
  durationSec: number | null;
  createdAt: number;
};

export type MusicData = {
  tracks: MusicTrack[];
  voice: VoiceState | null;
  musicChannelId?: string | null;
  channels?: ChannelInfo[];
};

export type MemoryCategory = "profile" | "preference" | "response" | "project";

export type MemoryEntry = {
  id: number;
  category?: MemoryCategory;
  value?: string;
  fact?: string;
  sourceId?: string;
  sourceText?: string;
  updatedAt?: number;
};

export type MemoryResponse = {
  entries: MemoryEntry[];
  total: number;
  page: number;
  think: boolean;
  auto: boolean;
};

export type PromptDocument = {
  content: string;
  revision: string;
};

export type McpServer = {
  name: string;
  status: "connected" | "error" | "disabled";
  tools: { name: string }[];
};

export type McpResponse = {
  localTools: { name: string }[];
  servers: McpServer[];
};

export type ToastTone = "success" | "error" | "info";

export type ToastItem = {
  id: string;
  tone: ToastTone;
  message: string;
};

export type DialogConfig = {
  title: string;
  body: React.ReactNode;
  action: () => Promise<unknown>;
  danger?: boolean;
  confirmLabel?: string;
  cancelLabel?: string;
  wide?: boolean;
};

export type StreamHandlers = {
  onStatus: (snapshot: Snapshot) => void;
  onError: () => void;
};

export interface NaoClient {
  getPublic(): Promise<PublicInfo>;
  getMe(): Promise<Me>;
  logout(): Promise<void>;
  getGuilds(): Promise<Guild[]>;
  subscribeEvents(handlers: StreamHandlers): () => void;
  getGuildDetail(guildId: string): Promise<GuildDetail>;
  updateGuildSettings(
    guildId: string,
    payload: {
      model?: string;
      chatChannelId?: string | null;
      musicChannelId?: string | null;
      enabled?: boolean;
    },
  ): Promise<void>;
  controlSystemBot(action: "start" | "stop" | "restart"): Promise<SystemStatus>;
  controlSystemVoice(action: "start" | "stop" | "restart"): Promise<SystemStatus>;
  resetConversation(guildId: string, channelId: string): Promise<void>;
  getModels(): Promise<string[]>;
  getModelCapabilities(name: string): Promise<string[]>;
  getVoices(): Promise<VoicesMap>;
  updateVoiceSettings(
    guildId: string,
    payload: { engine: TtsEngine; voice: string },
  ): Promise<void>;
  voiceAction(
    guildId: string,
    action: "join" | "stop" | "leave",
    transcriptChannelId?: string,
  ): Promise<void>;
  speakText(guildId: string, text: string): Promise<void>;
  getMusic(guildId: string): Promise<MusicData>;
  setMusicChannel(guildId: string, channelId: string | null): Promise<void>;
  setMusicRepeat(guildId: string, mode: RepeatMode): Promise<void>;
  playYouTube(guildId: string, query: string): Promise<void>;
  playMp3(guildId: string, trackId: string): Promise<void>;
  musicControl(
    guildId: string,
    action: "pause" | "resume" | "skip" | "stop",
  ): Promise<void>;
  uploadMp3(
    guildId: string,
    file: File,
    title: string,
    onProgress: (pct: number) => void,
  ): Promise<void>;
  deleteTrack(guildId: string, trackId: string): Promise<void>;
  getMemory(
    scope: string,
    page: number,
    legacy: boolean,
  ): Promise<MemoryResponse>;
  updatePreferences(payload: {
    scope: string;
    think?: boolean;
    auto?: boolean;
  }): Promise<void>;
  saveMemory(
    scope: string,
    text: string,
    editId: number | null,
  ): Promise<void>;
  deleteMemory(scope: string, id: number): Promise<void>;
  clearMemory(scope: string): Promise<void>;
  importLegacyMemory(scope: string, id: number): Promise<void>;
  getPrompt(kind: PromptKind): Promise<PromptDocument>;
  savePrompt(
    kind: PromptKind,
    payload: { content: string; revision: string },
  ): Promise<PromptDocument>;
  getMcp(): Promise<McpResponse>;
  reloadMcp(): Promise<void>;
  toggleMcp(name: string, enabled: boolean): Promise<void>;
}

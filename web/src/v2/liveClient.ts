import { api, setCsrf } from "../api";
import type {
  Guild,
  GuildDetail,
  McpResponse,
  Me,
  MemoryResponse,
  MusicData,
  NaoClient,
  PromptDocument,
  PromptKind,
  PublicInfo,
  RepeatMode,
  Snapshot,
  StreamHandlers,
  SystemStatus,
  TtsEngine,
  VoicesMap,
} from "./types";

const MP3_CHUNK_SIZE = 60_000;

export function createLiveClient(): NaoClient {
  return {
    getPublic() {
      return api<PublicInfo>("/api/public");
    },

    async getMe() {
      const data = await api<Me>("/api/me");
      setCsrf(data.csrf);
      return data;
    },

    async logout() {
      await api("/auth/logout", "POST", {});
    },

    getGuilds() {
      return api<Guild[]>("/api/guilds");
    },

    subscribeEvents(handlers: StreamHandlers) {
      const events = new EventSource("/api/events");
      events.addEventListener("status", (event) => {
        try {
          const data: Snapshot = JSON.parse((event as MessageEvent).data);
          handlers.onStatus(data);
        } catch {
          handlers.onError();
        }
      });
      events.onerror = () => {
        handlers.onError();
      };
      return () => {
        events.close();
      };
    },

    getGuildDetail(guildId: string) {
      return api<GuildDetail>(`/api/guilds/${guildId}`);
    },

    async updateGuildSettings(
      guildId: string,
      payload: {
        model?: string;
        chatChannelId?: string | null;
        musicChannelId?: string | null;
        enabled?: boolean;
      },
    ) {
      await api(`/api/guilds/${guildId}/settings`, "PATCH", payload);
    },

    async controlSystemBot(action: "start" | "stop" | "restart") {
      const res = await api<{ system: SystemStatus }>("/api/owner/system/bot", "POST", { action });
      return res.system;
    },

    async controlSystemVoice(action: "start" | "stop" | "restart") {
      const res = await api<{ system: SystemStatus }>("/api/owner/system/voice", "POST", { action });
      return res.system;
    },

    async resetConversation(guildId: string, channelId: string) {
      await api(`/api/guilds/${guildId}/reset`, "POST", {
        channelId,
        confirm: true,
      });
    },

    async getModels() {
      const result = await api<{ models?: string[] }>("/api/models");
      return result.models ?? [];
    },

    async getModelCapabilities(name: string) {
      const result = await api<{ capabilities?: string[] }>(
        `/api/models/capabilities?name=${encodeURIComponent(name)}`,
      );
      return result.capabilities ?? [];
    },

    getVoices() {
      return api<VoicesMap>("/api/voices");
    },

    async updateVoiceSettings(
      guildId: string,
      payload: { engine: TtsEngine; voice: string },
    ) {
      await api(`/api/guilds/${guildId}/voice`, "PATCH", payload);
    },

    async voiceAction(
      guildId: string,
      action: "join" | "stop" | "leave",
      transcriptChannelId?: string,
    ) {
      await api(
        `/api/guilds/${guildId}/voice/${action}`,
        "POST",
        transcriptChannelId ? { transcriptChannelId } : {},
      );
    },

    async speakText(guildId: string, text: string) {
      await api(`/api/guilds/${guildId}/voice/say`, "POST", { text });
    },

    getMusic(guildId: string) {
      return api<MusicData>(`/api/guilds/${guildId}/music`);
    },

    async setMusicChannel(guildId: string, channelId: string | null) {
      await api(`/api/guilds/${guildId}/music/channel`, "PATCH", {
        musicChannelId: channelId,
      });
    },

    async setMusicRepeat(guildId: string, mode: RepeatMode) {
      await api(`/api/guilds/${guildId}/music/repeat`, "POST", { mode });
    },

    async playYouTube(guildId: string, query: string) {
      await api(`/api/guilds/${guildId}/music/play/youtube`, "POST", { query });
    },

    async playMp3(guildId: string, trackId: string) {
      await api(`/api/guilds/${guildId}/music/play/mp3`, "POST", { trackId });
    },

    async musicControl(
      guildId: string,
      action: "pause" | "resume" | "skip" | "stop",
    ) {
      await api(`/api/guilds/${guildId}/music/${action}`, "POST", {});
    },

    async uploadMp3(
      guildId: string,
      file: File,
      title: string,
      onProgress: (pct: number) => void,
    ) {
      const totalChunks = Math.ceil(file.size / MP3_CHUNK_SIZE);
      const init = await api<{ uploadId: string }>(
        `/api/guilds/${guildId}/music/uploads/init`,
        "POST",
        {
          filename: file.name,
          title: title.trim() || file.name.replace(/\.mp3$/i, ""),
          totalSize: file.size,
          totalChunks,
        },
      );
      for (let index = 0; index < totalChunks; index++) {
        const start = index * MP3_CHUNK_SIZE;
        const slice = file.slice(
          start,
          Math.min(start + MP3_CHUNK_SIZE, file.size),
        );
        const bytes = new Uint8Array(await slice.arrayBuffer());
        let binary = "";
        for (let i = 0; i < bytes.length; i += 8192) {
          binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
        }
        await api(
          `/api/guilds/${guildId}/music/uploads/${init.uploadId}/chunk`,
          "POST",
          { index, data: btoa(binary) },
        );
        onProgress(Math.round(((index + 1) / totalChunks) * 100));
      }
      await api(
        `/api/guilds/${guildId}/music/uploads/${init.uploadId}/complete`,
        "POST",
        {},
      );
    },

    async deleteTrack(guildId: string, trackId: string) {
      await api(`/api/guilds/${guildId}/music/tracks/${trackId}`, "DELETE");
    },

    getMemory(scope: string, page: number, legacy: boolean) {
      return api<MemoryResponse>(
        `/api/me/memory?scope=${encodeURIComponent(scope)}&page=${page}&legacy=${legacy}`,
      );
    },

    async updatePreferences(payload: {
      scope: string;
      think?: boolean;
      auto?: boolean;
    }) {
      await api("/api/me/preferences", "PATCH", payload);
    },

    async saveMemory(scope: string, text: string, editId: number | null) {
      await api(
        editId !== null ? `/api/me/memory/${editId}` : "/api/me/memory",
        editId !== null ? "PATCH" : "POST",
        { scope, text },
      );
    },

    async deleteMemory(scope: string, id: number) {
      await api(`/api/me/memory/${id}`, "DELETE", { scope });
    },

    async clearMemory(scope: string) {
      await api("/api/me/memory/clear", "POST", { scope, confirm: true });
    },

    async importLegacyMemory(scope: string, id: number) {
      await api("/api/me/memory/import", "POST", { scope, id });
    },

    getPrompt(kind: PromptKind) {
      return api<PromptDocument>(`/api/owner/prompts/${kind}`);
    },

    savePrompt(kind: PromptKind, payload: { content: string; revision: string }) {
      return api<PromptDocument>(`/api/owner/prompts/${kind}`, "PUT", payload);
    },

    async getMcp() {
      const result = await api<Partial<McpResponse>>("/api/owner/mcp");
      return {
        localTools: result.localTools ?? [],
        servers: result.servers ?? [],
      };
    },

    async reloadMcp() {
      await api("/api/owner/mcp/reload", "POST", {});
    },

    async toggleMcp(name: string, enabled: boolean) {
      await api(`/api/owner/mcp/${encodeURIComponent(name)}`, "PATCH", {
        enabled,
      });
    },
  };
}

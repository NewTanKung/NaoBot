import type {
  AuditItem,
  Guild,
  GuildDetail,
  McpServer,
  Me,
  MemoryEntry,
  MusicTrack,
  NaoClient,
  PromptDocument,
  PromptKind,
  Snapshot,
  StreamHandlers,
  SystemStatus,
  TtsEngine,
  VoiceState,
} from "../v2/types";

export type PreviewScenario =
  | "music"
  | "voice"
  | "idle"
  | "stale"
  | "error"
  | "empty"
  | "login";

const SAMPLE_GUILDS: Guild[] = [
  { id: "333333333333333333", name: "Nao's little corner" },
  { id: "444444444444444444", name: "KMITL AI Lab" },
  { id: "555555555555555555", name: "Late Night Music Lounge" },
];

const INITIAL_MODELS = [
  "qwen3.5:9b",
  "hf.co/lucifer053/gemma-4-12b-it-uncensored-th-gguf:Q4_K_M",
  "llama3.2:8b-instruct",
  "deepseek-r1:14b",
];

const MODEL_CAPS: Record<string, string[]> = {
  "qwen3.5:9b": ["completion", "tools", "thinking"],
  "hf.co/lucifer053/gemma-4-12b-it-uncensored-th-gguf:Q4_K_M": [
    "completion",
    "thai-chat",
  ],
  "llama3.2:8b-instruct": ["completion", "tools"],
  "deepseek-r1:14b": ["completion", "thinking"],
};

const INITIAL_VOICES = {
  voxcpm2: ["nao-cheerful", "nao-gentle", "nao-energetic", "thai-male-warm"],
  piper: ["thai-female-soft", "thai-female-clear", "en-us-lessac-medium"],
};

const INITIAL_PERSONA = `# บุคลิกหลักของนาโอะ (NaoBot)
- พูดคุยเป็นกันเอง สุภาพ และเป็นธรรมชาติ
- ใช้ภาษาไทยที่กระชับ อ่านง่าย ไม่เยิ่นเย้อ
- แยกความจำส่วนตัวตามบัญชี เซิร์ฟเวอร์ และ DM อย่างเคร่งครัด
- เมื่อไม่มั่นใจข้อมูล ให้แจ้งผู้ใช้ตรงๆ ไม่แต่งคำตอบขึ้นมาเอง`;

const INITIAL_VOICE_RULES = `# กฎการตอบในห้องเสียง (Voice Session)
- ตอบสั้น กระชับ ไม่เกิน 2–3 ประโยคต่อรอบ
- หลีกเลี่ยงสัญลักษณ์ Markdown หรือโค้ดยาวๆ ในข้อความที่จะอ่านออกเสียง
- เรียกชื่อผู้พูดเมื่อตอบคำถามในห้องที่มีหลายคน`;

function sleep(ms: number) {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function makeRevision(seed: string) {
  return seed.padEnd(64, "a").slice(0, 64);
}

export class PreviewMockClient implements NaoClient {
  private scenario: PreviewScenario = "music";
  private owner = true;
  private loggedIn = true;
  private systemState: SystemStatus = {
    bot: "online",
    voice: "online",
    voiceManaged: true,
  };
  private listeners = new Set<StreamHandlers>();
  private guilds: Guild[] = [...SAMPLE_GUILDS];
  private auditSeq = 10;
  private memorySeq = 20;
  private trackSeq = 10;
  private queueSeq = 10;

  private guildDetails: Record<string, GuildDetail> = {};
  private tracksByGuild: Record<string, MusicTrack[]> = {};
  private memoryByScope: Record<
    string,
    { think: boolean; auto: boolean; entries: MemoryEntry[] }
  > = {};
  private legacyMemories: MemoryEntry[] = [
    {
      id: 901,
      fact: "ผู้ใช้ชอบดื่มชาเขียวไม่หวานตอนเขียนโค้ดดึกๆ",
    },
    {
      id: 902,
      fact: "โปรเจกต์หลักอยู่ที่ KMITL และใช้ TypeScript + Python",
    },
  ];
  private prompts: Record<PromptKind, PromptDocument> = {
    persona: { content: INITIAL_PERSONA, revision: makeRevision("1") },
    voice: { content: INITIAL_VOICE_RULES, revision: makeRevision("2") },
  };
  private mcpServers: McpServer[] = [
    {
      name: "filesystem",
      status: "connected",
      tools: [{ name: "read_file" }, { name: "list_dir" }],
    },
    {
      name: "github-readonly",
      status: "error",
      tools: [{ name: "search_issues" }],
    },
    {
      name: "home-assistant",
      status: "disabled",
      tools: [{ name: "toggle_light" }],
    },
  ];
  private auditLog: AuditItem[] = [];

  constructor() {
    this.seed();
  }

  private seed() {
    const now = Date.now();
    this.guildDetails = {
      "333333333333333333": {
        settings: {
          model: "qwen3.5:9b",
          chatChannelId: "c-chat-1",
          musicChannelId: "c-chat-2",
          ttsEngine: "piper",
          ttsVoice: "thai-female-soft",
        },
        voice: {
          channelId: "vc-1",
          channelName: "Chill Study",
          active: true,
          mode: "music",
          music: {
            status: "playing",
            repeatMode: "off",
            elapsedSec: 42,
            current: {
              id: "q-1",
              source: "youtube",
              title: "Midnight Rain Lo-Fi Beats to Code & Relax",
              durationSec: 238,
              requestedBy: { name: "NewTan" },
            },
            queue: [
              {
                id: "q-2",
                source: "mp3",
                title: "Morning Coffee (Acoustic Demo)",
                durationSec: 184,
                requestedBy: { name: "Mint" },
              },
              {
                id: "q-3",
                source: "youtube",
                title: "City Pop Night Drive Mix 1984",
                durationSec: 312,
                requestedBy: { name: "NewTan" },
              },
            ],
          },
        },
        channels: [
          { id: "c-chat-1", name: "คุยกับนาโอะ" },
          { id: "c-chat-2", name: "ห้องพัฒนาบอท" },
          { id: "c-chat-3", name: "ทั่วไป" },
        ],
      },
      "444444444444444444": {
        settings: {
          model: "hf.co/lucifer053/gemma-4-12b-it-uncensored-th-gguf:Q4_K_M",
          chatChannelId: "c-lab-1",
          ttsEngine: "voxcpm2",
          ttsVoice: "nao-cheerful",
        },
        voice: null,
        channels: [
          { id: "c-lab-1", name: "lab-assistant" },
          { id: "c-lab-2", name: "experiment-logs" },
        ],
      },
      "555555555555555555": {
        settings: {
          model: "llama3.2:8b-instruct",
          chatChannelId: null,
          ttsEngine: "piper",
          ttsVoice: "thai-female-clear",
        },
        voice: null,
        channels: [{ id: "c-music-1", name: "music-requests" }],
      },
    };

    this.tracksByGuild = {
      "333333333333333333": [
        {
          id: "t-1",
          title: "Morning Coffee (Acoustic Demo)",
          originalFilename: "morning_coffee_demo.mp3",
          sizeBytes: 4_820_000,
          durationSec: 184,
          createdAt: now - 3600_000 * 12,
        },
        {
          id: "t-2",
          title: "Rainy Campus Lo-Fi",
          originalFilename: "rainy_campus_lofi.mp3",
          sizeBytes: 6_140_000,
          durationSec: 226,
          createdAt: now - 3600_000 * 30,
        },
        {
          id: "t-3",
          title: "Synthwave Focus Loop",
          originalFilename: "synthwave_focus_loop.mp3",
          sizeBytes: 8_290_000,
          durationSec: 305,
          createdAt: now - 3600_000 * 72,
        },
      ],
      "444444444444444444": [
        {
          id: "t-4",
          title: "Demo Bell Chime",
          originalFilename: "bell_chime.mp3",
          sizeBytes: 412_000,
          durationSec: 12,
          createdAt: now - 3600_000 * 5,
        },
      ],
      "555555555555555555": [],
    };

    this.memoryByScope = {
      dm: {
        think: true,
        auto: true,
        entries: [
          {
            id: 1,
            category: "profile",
            value: "เรียกผมว่า บอส และคุยแบบเป็นกันเองเหมือนเพื่อนร่วมทีม",
            sourceId: "discord:dm-1042",
            sourceText: "ต่อไปเรียกผมว่าบอสได้เลยนะ",
            updatedAt: now - 3600_000 * 4,
          },
          {
            id: 2,
            category: "response",
            value: "เวลาอธิบายโค้ดให้สรุปสั้นๆ ก่อนแล้วค่อยลงรายละเอียด",
            sourceId: "dashboard:manual",
            sourceText: "เพิ่มผ่านศูนย์ควบคุม",
            updatedAt: now - 3600_000 * 18,
          },
          {
            id: 3,
            category: "preference",
            value: "ชอบเครื่องดื่มมัทฉะไม่หวานและเพลง Lo-Fi ตอนทำงาน",
            sourceId: "discord:dm-1089",
            sourceText: "เปิดเพลง Lo-Fi คลอกับมัทฉะเย็นคือดีสุดแล้ว",
            updatedAt: now - 3600_000 * 32,
          },
          {
            id: 4,
            category: "project",
            value: "กำลังรีดีไซน์ Dashboard ของ NaoBot เป็นสไตล์ Liquid Glass",
            sourceId: "dashboard:manual",
            sourceText: "บันทึกแผนโปรเจกต์ NaoBot",
            updatedAt: now - 3600_000 * 2,
          },
        ],
      },
      "guild:333333333333333333": {
        think: false,
        auto: true,
        entries: [
          {
            id: 10,
            category: "response",
            value: "ในเซิร์ฟเวอร์นี้ให้ตอบเป็นภาษาไทยและแนบลิงก์อ้างอิงเมื่อค้นข้อมูล",
            sourceId: "discord:guild-201",
            sourceText: "ถ้าค้นเว็บมาช่วยแปะลิงก์ให้หน่อยนะ",
            updatedAt: now - 3600_000 * 6,
          },
        ],
      },
    };

    this.auditLog = [
      {
        id: 1,
        actor: "NewTan",
        action: "music.play",
        guildId: "333333333333333333",
        createdAt: now - 180_000,
      },
      {
        id: 2,
        actor: "NewTan",
        action: "guild.settings",
        guildId: "333333333333333333",
        createdAt: now - 900_000,
      },
      {
        id: 3,
        actor: "NewTan",
        action: "voice.settings",
        guildId: "444444444444444444",
        createdAt: now - 2400_000,
      },
    ];
  }

  private pushAudit(action: string, guildId: string | null) {
    this.auditLog.unshift({
      id: ++this.auditSeq,
      actor: "NewTan",
      action,
      guildId,
      createdAt: Date.now(),
    });
    this.emitStatus();
  }

  private makeSnapshot(): Snapshot {
    const now = Date.now();
    const isEmpty = this.scenario === "empty";
    return {
      at: now,
      discord: this.systemState.bot === "online",
      ollama: this.scenario !== "error",
      voice: this.scenario !== "error" && this.systemState.voice === "online",
      system: this.owner ? { ...this.systemState } : undefined,
      mcp: this.mcpServers.map((s) => ({ name: s.name, status: s.status })),
      guilds: isEmpty ? [] : this.guilds,
      activity: isEmpty
        ? []
        : [
            {
              id: "job-1",
              guildId: "333333333333333333",
              phase: this.scenario === "idle" ? "done" : "thinking",
              tool: this.scenario === "idle" ? undefined : "web_search",
              startedAt: now - 14_000,
              updatedAt: now - 2_000,
            },
            {
              id: "job-2",
              guildId: "333333333333333333",
              phase: "done",
              tool: "memory_lookup",
              startedAt: now - 95_000,
              updatedAt: now - 88_000,
            },
          ],
      audit: isEmpty ? [] : this.auditLog.slice(0, 15),
    };
  }

  private emitStatus() {
    if (this.scenario === "stale") {
      for (const listener of this.listeners) listener.onError();
      return;
    }
    const snap = this.makeSnapshot();
    for (const listener of this.listeners) listener.onStatus(snap);
  }

  private assertNotError() {
    if (this.scenario === "error") {
      throw new Error("ยังเชื่อมต่อโมเดลไม่ได้ กรุณาลองใหม่อีกครั้ง (Error Mode)");
    }
  }

  getScenario() {
    return this.scenario;
  }

  isOwner() {
    return this.owner;
  }

  setOwner(owner: boolean) {
    this.owner = owner;
    this.emitStatus();
  }

  loginPreview() {
    this.loggedIn = true;
    if (this.scenario === "login") this.scenario = "music";
  }

  setScenario(next: PreviewScenario) {
    this.scenario = next;
    this.loggedIn = next !== "login";
    const main = this.guildDetails["333333333333333333"];
    if (main) {
      if (next === "music") {
        main.voice = {
          channelId: "vc-1",
          channelName: "Chill Study",
          active: true,
          mode: "music",
          music: {
            status: "playing",
            current: {
              id: "q-1",
              source: "youtube",
              title: "Midnight Rain Lo-Fi Beats to Code & Relax",
              durationSec: 238,
              requestedBy: { name: "NewTan" },
            },
            queue: [
              {
                id: "q-2",
                source: "mp3",
                title: "Morning Coffee (Acoustic Demo)",
                durationSec: 184,
                requestedBy: { name: "Mint" },
              },
            ],
          },
        };
      } else if (next === "voice") {
        main.voice = {
          channelId: "vc-2",
          channelName: "Lounge Voice",
          active: true,
          mode: "ai",
          music: null,
        };
      } else if (next === "idle" || next === "stale" || next === "error") {
        main.voice = null;
      }
    }
    this.emitStatus();
  }

  async getPublic() {
    await sleep(60);
    return {
      loginReady: true,
      name: "นาโอะ",
      backendOnline: true,
      inviteUrl:
        "https://discord.com/oauth2/authorize?client_id=123456789012345678&permissions=274881367104&scope=bot+applications.commands",
    };
  }

  async getMe(): Promise<Me> {
    await sleep(60);
    if (!this.loggedIn) {
      const err = new Error("กรุณาเข้าสู่ระบบ") as Error & { status?: number };
      err.status = 401;
      throw err;
    }
    return {
      user: { id: "675493044279312384", name: "NewTan", avatar: null },
      owner: this.owner,
      csrf: "preview-csrf",
    };
  }

  async logout() {
    this.loggedIn = false;
    this.scenario = "login";
  }

  async getGuilds() {
    await sleep(50);
    return this.scenario === "empty" ? [] : [...this.guilds];
  }

  subscribeEvents(handlers: StreamHandlers) {
    this.listeners.add(handlers);
    const initial = window.setTimeout(() => {
      if (this.scenario === "stale") handlers.onError();
      else handlers.onStatus(this.makeSnapshot());
    }, 80);
    const interval = window.setInterval(() => {
      if (this.scenario !== "stale") handlers.onStatus(this.makeSnapshot());
    }, 6000);
    return () => {
      this.listeners.delete(handlers);
      window.clearTimeout(initial);
      window.clearInterval(interval);
    };
  }

  async getGuildDetail(guildId: string) {
    await sleep(70);
    const found = this.guildDetails[guildId];
    if (!found) {
      throw new Error("ไม่พบข้อมูลเซิร์ฟเวอร์");
    }
    return structuredClone(found);
  }

  async updateGuildSettings(
    guildId: string,
    payload: {
      model?: string;
      chatChannelId?: string | null;
      musicChannelId?: string | null;
      enabled?: boolean;
    },
  ) {
    await sleep(140);
    this.assertNotError();
    const g = this.guildDetails[guildId];
    if (g) {
      if (payload.model !== undefined) g.settings.model = payload.model;
      if (payload.chatChannelId !== undefined) g.settings.chatChannelId = payload.chatChannelId;
      if (payload.musicChannelId !== undefined) g.settings.musicChannelId = payload.musicChannelId;
      if (payload.enabled !== undefined) {
        g.settings.enabled = payload.enabled;
        if (!payload.enabled) g.voice = null;
      }
      this.pushAudit(
        payload.enabled !== undefined &&
          payload.model === undefined &&
          payload.chatChannelId === undefined &&
          payload.musicChannelId === undefined
          ? "guild.toggle"
          : "guild.settings",
        guildId,
      );
    }
  }

  async controlSystemBot(action: "start" | "stop" | "restart") {
    await sleep(220);
    this.assertNotError();
    this.systemState.bot = action === "stop" ? "offline" : "online";
    this.pushAudit(`system.bot.${action}`, null);
    return { ...this.systemState };
  }

  async controlSystemVoice(action: "start" | "stop" | "restart") {
    await sleep(220);
    this.assertNotError();
    this.systemState.voice = action === "stop" ? "offline" : "online";
    this.systemState.voiceManaged = action !== "stop";
    this.pushAudit(`system.voice.${action}`, null);
    return { ...this.systemState };
  }

  async resetConversation(guildId: string) {
    await sleep(160);
    this.assertNotError();
    this.pushAudit("conversation.reset", guildId);
  }

  async getModels() {
    await sleep(40);
    return [...INITIAL_MODELS];
  }

  async getModelCapabilities(name: string) {
    await sleep(40);
    return MODEL_CAPS[name] ?? ["completion"];
  }

  async getVoices() {
    await sleep(40);
    return structuredClone(INITIAL_VOICES);
  }

  async updateVoiceSettings(
    guildId: string,
    payload: { engine: TtsEngine; voice: string },
  ) {
    await sleep(140);
    this.assertNotError();
    const g = this.guildDetails[guildId];
    if (g) {
      g.settings.ttsEngine = payload.engine;
      g.settings.ttsVoice = payload.voice;
      this.pushAudit("voice.settings", guildId);
    }
  }

  async voiceAction(guildId: string, action: "join" | "stop" | "leave") {
    await sleep(150);
    this.assertNotError();
    const g = this.guildDetails[guildId];
    if (!g) return;
    if (action === "join") {
      g.voice = {
        channelId: "vc-1",
        channelName: "General Voice",
        active: true,
        mode: "ai",
        music: null,
      };
      this.pushAudit("voice.join", guildId);
    } else if (action === "leave") {
      g.voice = null;
      this.pushAudit("voice.leave", guildId);
    } else {
      this.pushAudit("voice.stop", guildId);
    }
  }

  async speakText(guildId: string, text: string) {
    await sleep(140);
    this.assertNotError();
    const g = this.guildDetails[guildId];
    if (!g) return;
    if (g.voice?.mode === "music") {
      throw new Error("ตอนนี้นาโอะกำลังอยู่ในโหมดเล่นเพลง กรุณาใช้ /leave ก่อนค่ะ");
    }
    if (!text.trim()) {
      throw new Error("กรุณาพิมพ์ข้อความที่ต้องการให้นาโอะพูดค่ะ");
    }
    if (!g.voice) {
      g.voice = {
        channelId: "vc-1",
        channelName: "General Voice",
        active: true,
        mode: "tts",
        queueLength: 1,
        music: null,
      };
    } else {
      g.voice.active = true;
      g.voice.queueLength = (g.voice.queueLength ?? 0) + 1;
    }
    this.pushAudit("voice.say", guildId);
  }

  async getMusic(guildId: string) {
    await sleep(60);
    const tracks = this.tracksByGuild[guildId] ?? [];
    const detail = this.guildDetails[guildId];
    return structuredClone({
      tracks,
      voice: detail?.voice ?? null,
      musicChannelId: detail?.settings.musicChannelId ?? null,
      channels: detail?.channels ?? [],
    });
  }

  async setMusicChannel(guildId: string, channelId: string | null) {
    await sleep(100);
    this.assertNotError();
    const detail = this.guildDetails[guildId];
    if (detail) {
      detail.settings.musicChannelId = channelId;
      this.pushAudit("music.channel", guildId);
    }
  }

  async setMusicRepeat(guildId: string, mode: "off" | "track" | "queue") {
    await sleep(100);
    this.assertNotError();
    const music = this.guildDetails[guildId]?.voice?.music;
    if (music) {
      music.repeatMode = mode;
      this.pushAudit("music.control", guildId);
    }
  }

  private ensureMusicVoice(guildId: string): VoiceState {
    const g = this.guildDetails[guildId];
    if (!g.voice || g.voice.mode !== "music") {
      g.voice = {
        channelId: "vc-music",
        channelName: "Chill Study",
        active: true,
        mode: "music",
        music: { status: "idle", current: null, queue: [], repeatMode: "off", elapsedSec: 0 },
      };
    }
    if (!g.voice.music) {
      g.voice.music = { status: "idle", current: null, queue: [], repeatMode: "off", elapsedSec: 0 };
    }
    return g.voice;
  }

  async playYouTube(guildId: string, query: string) {
    await sleep(180);
    this.assertNotError();
    const v = this.ensureMusicVoice(guildId);
    const item = {
      id: `q-${++this.queueSeq}`,
      source: "youtube" as const,
      title: query.startsWith("http")
        ? "YouTube Audio Stream"
        : `${query} (Official Audio)`,
      durationSec: 215,
      requestedBy: { name: "NewTan" },
    };
    if (!v.music!.current) {
      v.music!.current = item;
      v.music!.status = "playing";
    } else {
      v.music!.queue.push(item);
    }
    this.pushAudit("music.play", guildId);
  }

  async playMp3(guildId: string, trackId: string) {
    await sleep(140);
    this.assertNotError();
    const track = (this.tracksByGuild[guildId] ?? []).find(
      (t) => t.id === trackId,
    );
    if (!track) return;
    const v = this.ensureMusicVoice(guildId);
    const item = {
      id: `q-${++this.queueSeq}`,
      source: "mp3" as const,
      title: track.title,
      durationSec: track.durationSec,
      requestedBy: { name: "NewTan" },
    };
    if (!v.music!.current) {
      v.music!.current = item;
      v.music!.status = "playing";
    } else {
      v.music!.queue.push(item);
    }
    this.pushAudit("music.play", guildId);
  }

  async musicControl(
    guildId: string,
    action: "pause" | "resume" | "skip" | "stop",
  ) {
    await sleep(120);
    this.assertNotError();
    const music = this.guildDetails[guildId]?.voice?.music;
    if (!music) return;
    if (action === "pause") music.status = "paused";
    else if (action === "resume") music.status = "playing";
    else if (action === "skip") {
      const next = music.queue.shift() ?? null;
      music.current = next;
      music.status = next ? "playing" : "idle";
    } else if (action === "stop") {
      music.current = null;
      music.queue = [];
      music.status = "idle";
    }
    this.pushAudit("music.control", guildId);
  }

  async uploadMp3(
    guildId: string,
    file: File,
    title: string,
    onProgress: (pct: number) => void,
  ) {
    this.assertNotError();
    for (let pct = 15; pct <= 100; pct += 17) {
      await sleep(120);
      onProgress(Math.min(100, pct));
    }
    const list = (this.tracksByGuild[guildId] ??= []);
    list.unshift({
      id: `t-${++this.trackSeq}`,
      title: title || file.name.replace(/\.mp3$/i, ""),
      originalFilename: file.name,
      sizeBytes: file.size,
      durationSec: 196,
      createdAt: Date.now(),
    });
    this.pushAudit("music.upload", guildId);
  }

  async deleteTrack(guildId: string, trackId: string) {
    await sleep(130);
    this.assertNotError();
    this.tracksByGuild[guildId] = (this.tracksByGuild[guildId] ?? []).filter(
      (t) => t.id !== trackId,
    );
    this.pushAudit("music.delete", guildId);
  }

  private getScopeStore(scope: string) {
    if (!this.memoryByScope[scope]) {
      this.memoryByScope[scope] = { think: false, auto: true, entries: [] };
    }
    return this.memoryByScope[scope];
  }

  async getMemory(scope: string, page: number, legacy: boolean) {
    await sleep(80);
    const store = this.getScopeStore(scope);
    if (legacy) {
      return structuredClone({
        entries: this.legacyMemories.slice((page - 1) * 10, page * 10),
        total: this.legacyMemories.length,
        page,
        think: store.think,
        auto: store.auto,
      });
    }
    return structuredClone({
      entries: store.entries.slice((page - 1) * 10, page * 10),
      total: store.entries.length,
      page,
      think: store.think,
      auto: store.auto,
    });
  }

  async updatePreferences(payload: {
    scope: string;
    think?: boolean;
    auto?: boolean;
  }) {
    await sleep(100);
    this.assertNotError();
    const store = this.getScopeStore(payload.scope);
    if (payload.think !== undefined) store.think = payload.think;
    if (payload.auto !== undefined) store.auto = payload.auto;
    this.pushAudit("preferences.update", null);
  }

  async saveMemory(scope: string, text: string, editId: number | null) {
    await sleep(130);
    this.assertNotError();
    const store = this.getScopeStore(scope);
    if (editId !== null) {
      const target = store.entries.find((e) => e.id === editId);
      if (target) {
        target.value = text;
        target.updatedAt = Date.now();
      }
      this.pushAudit("memory.edit", null);
    } else {
      store.entries.unshift({
        id: ++this.memorySeq,
        category: "preference",
        value: text,
        sourceId: "dashboard:preview",
        sourceText: text,
        updatedAt: Date.now(),
      });
      this.pushAudit("memory.add", null);
    }
  }

  async deleteMemory(scope: string, id: number) {
    await sleep(120);
    this.assertNotError();
    const store = this.getScopeStore(scope);
    store.entries = store.entries.filter((e) => e.id !== id);
    this.pushAudit("memory.forget", null);
  }

  async clearMemory(scope: string) {
    await sleep(140);
    this.assertNotError();
    this.getScopeStore(scope).entries = [];
    this.pushAudit("memory.clear", null);
  }

  async importLegacyMemory(scope: string, id: number) {
    await sleep(140);
    this.assertNotError();
    const found = this.legacyMemories.find((m) => m.id === id);
    if (!found) return;
    this.legacyMemories = this.legacyMemories.filter((m) => m.id !== id);
    this.getScopeStore(scope).entries.unshift({
      id: ++this.memorySeq,
      category: "preference",
      value: found.fact,
      sourceId: "legacy:import",
      sourceText: found.fact,
      updatedAt: Date.now(),
    });
    this.pushAudit("memory.import", null);
  }

  async getPrompt(kind: PromptKind) {
    await sleep(80);
    return structuredClone(this.prompts[kind]);
  }

  async savePrompt(
    kind: PromptKind,
    payload: { content: string; revision: string },
  ) {
    await sleep(160);
    this.assertNotError();
    const nextDoc = {
      content: payload.content,
      revision: makeRevision(String(Date.now())),
    };
    this.prompts[kind] = nextDoc;
    this.pushAudit(kind === "voice" ? "prompt.voice" : "prompt.persona", null);
    return structuredClone(nextDoc);
  }

  async getMcp() {
    await sleep(90);
    return structuredClone({
      localTools: [
        { name: "web_search" },
        { name: "memory_lookup" },
        { name: "time_now" },
        { name: "music_search" },
      ],
      servers: this.mcpServers,
    });
  }

  async reloadMcp() {
    await sleep(240);
    this.assertNotError();
    this.pushAudit("mcp.reload", null);
  }

  async toggleMcp(name: string, enabled: boolean) {
    await sleep(150);
    this.assertNotError();
    const server = this.mcpServers.find((s) => s.name === name);
    if (server) {
      server.status = enabled ? "connected" : "disabled";
      this.pushAudit("mcp.toggle", null);
    }
  }
}

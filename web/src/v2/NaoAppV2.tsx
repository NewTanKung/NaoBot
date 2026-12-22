import { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import { Clock3 } from "lucide-react";
import { formatBangkokTime, getPageMeta } from "./constants";
import { PAGE_TRANSITION } from "./motion";
import type {
  DialogConfig,
  Guild,
  GuildDetail,
  McpServer,
  Me,
  MemoryResponse,
  MusicData,
  NaoClient,
  PageId,
  PromptDocument,
  PromptKind,
  RepeatMode,
  Snapshot,
  ThemeMode,
  ToastItem,
  ToastTone,
  TtsEngine,
  VoicesMap,
} from "./types";
import { Brand, GlassDialog, ToastStack } from "./components/GlassPrimitives";
import { Sidebar } from "./components/Sidebar";
import { Topbar } from "./components/Topbar";
import { DynamicMiniBar } from "./components/DynamicMiniBar";
import { CommandPalette } from "./components/CommandPalette";
import { SiteFooter } from "./components/SiteFooter";
import { LoginPage } from "./pages/LoginPage";
import { OverviewPage } from "./pages/OverviewPage";
import { SettingsPage } from "./pages/SettingsPage";
import { VoicePage } from "./pages/VoicePage";
import { MusicPage } from "./pages/MusicPage";
import { ActivityPage } from "./pages/ActivityPage";
import { MemoryPage } from "./pages/MemoryPage";
import { PersonaPage } from "./pages/PersonaPage";
import { ToolsPage } from "./pages/ToolsPage";

const THEME_STORAGE_KEY = "nao-v2-theme";

function loadInitialTheme(): ThemeMode {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === "light" || saved === "dark" || saved === "auto") return saved;
  } catch {
    // ignore storage errors
  }
  return "auto";
}

export function NaoAppV2({
  client,
  previewMode = false,
  onPreviewLogin,
}: {
  client: NaoClient;
  previewMode?: boolean;
  onPreviewLogin?: () => void;
}) {
  const [theme, setTheme] = useState<ThemeMode>(loadInitialTheme);
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);
  const [loginReady, setLoginReady] = useState(false);
  const [inviteUrl, setInviteUrl] = useState<string | null>(null);
  const [loginError, setLoginError] = useState(
    new URLSearchParams(location.search).get("login") === "failed"
      ? "เข้าสู่ระบบไม่สำเร็จหรือหน้าล็อกอินหมดอายุ กรุณาลองเข้าสู่ระบบใหม่"
      : "",
  );
  const [page, setPage] = useState<PageId>("overview");
  const [guilds, setGuilds] = useState<Guild[]>([]);
  const [guildId, setGuildId] = useState("");
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [stale, setStale] = useState(true);
  const [mobileMenu, setMobileMenu] = useState(false);
  const [cmdOpen, setCmdOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [dialog, setDialog] = useState<DialogConfig | null>(null);

  const [guild, setGuild] = useState<GuildDetail | null>(null);
  const [models, setModels] = useState<string[]>([]);
  const [voices, setVoices] = useState<VoicesMap>({ voxcpm2: [], piper: [] });
  const [model, setModel] = useState("");
  const [caps, setCaps] = useState<string[]>([]);
  const [channel, setChannel] = useState("");
  const [musicChannel, setMusicChannel] = useState("");
  const [engine, setEngine] = useState<TtsEngine>("voxcpm2");
  const [voice, setVoice] = useState("");

  const [musicData, setMusicData] = useState<MusicData | null>(null);
  const [uploadPct, setUploadPct] = useState<number | null>(null);

  const [scope, setScope] = useState("dm");
  const [memory, setMemory] = useState<MemoryResponse | null>(null);
  const [memoryPage, setMemoryPage] = useState(1);
  const [legacy, setLegacy] = useState(false);

  const [kind, setKind] = useState<PromptKind>("persona");
  const [prompt, setPrompt] = useState<PromptDocument | null>(null);
  const [draft, setDraft] = useState("");

  const [servers, setServers] = useState<McpServer[]>([]);
  const [localTools, setLocalTools] = useState<{ name: string }[]>([]);
  const [toolsLoading, setToolsLoading] = useState(true);

  const currentGuildRef = useRef(guildId);
  const currentMemoryRef = useRef("");
  const dirtyRef = useRef(false);
  currentGuildRef.current = guildId;
  currentMemoryRef.current = `${scope}:${memoryPage}:${legacy}`;
  dirtyRef.current = Boolean(prompt && draft !== prompt.content);

  // Sync theme attribute on <html>
  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // ignore
    }
  }, [theme]);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const pushToast = useCallback(
    (message: string, tone: ToastTone = "success") => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => [...prev.slice(-3), { id, tone, message }]);
      if (tone !== "error") {
        window.setTimeout(() => {
          setToasts((prev) => prev.filter((item) => item.id !== id));
        }, 3800);
      }
    },
    [],
  );

  const perform = useCallback(
    async (action: () => Promise<unknown>, successMsg = "บันทึกเรียบร้อยแล้ว") => {
      setBusy(true);
      try {
        await action();
        pushToast(successMsg, "success");
        return true;
      } catch (err: unknown) {
        const error = err as Error & { status?: number };
        pushToast(error.message || "ดำเนินการไม่สำเร็จ", "error");
        if (error.status === 401) setMe(null);
        return false;
      } finally {
        setBusy(false);
      }
    },
    [pushToast],
  );

  // Ctrl+K / Cmd+K shortcut
  useEffect(() => {
    if (!me) return;
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setCmdOpen((prev) => !prev);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [me]);

  // Warn before unloading tab with unsaved prompt edits
  useEffect(() => {
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (dirtyRef.current) event.preventDefault();
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, []);

  // Boot session check
  useEffect(() => {
    let alive = true;
    setLoading(true);
    Promise.all([
      client.getPublic().then((info) => {
        if (alive) {
          setLoginReady(info.loginReady);
          setInviteUrl(info.inviteUrl ?? null);
        }
      }),
      client
        .getMe()
        .then((user) => {
          if (alive) setMe(user);
        })
        .catch((err: Error & { status?: number }) => {
          if (!alive) return;
          if (err.status === 401) setMe(null);
          else setLoginError(err.message);
        }),
    ]).finally(() => {
      if (alive) setLoading(false);
    });
    return () => {
      alive = false;
    };
  }, [client]);

  // Subscribe to SSE status events
  useEffect(() => {
    if (!me) return;
    let alive = true;
    let lastAt = 0;

    client
      .getGuilds()
      .then((rows) => {
        if (!alive) return;
        setGuilds(rows);
        setGuildId((prev) =>
          rows.some((r) => r.id === prev) ? prev : (rows[0]?.id ?? ""),
        );
      })
      .catch((err: Error) => pushToast(err.message, "error"));

    const unsubscribe = client.subscribeEvents({
      onStatus(data) {
        if (!alive) return;
        lastAt = Date.now();
        setSnapshot(data);
        setGuilds(data.guilds);
        setStale(false);
        setGuildId((prev) =>
          data.guilds.some((r) => r.id === prev)
            ? prev
            : (data.guilds[0]?.id ?? ""),
        );
      },
      onError() {
        if (!alive) return;
        setStale(true);
        void client.getMe().catch((err: Error & { status?: number }) => {
          if (err.status === 401 || err.status === 403) {
            setMe(null);
            setLoginError(err.message);
          }
        });
      },
    });

    const staleTimer = window.setInterval(() => {
      if (lastAt > 0 && Date.now() - lastAt > 15_000) setStale(true);
    }, 5000);

    return () => {
      alive = false;
      unsubscribe();
      window.clearInterval(staleTimer);
    };
  }, [me, client, pushToast]);

  // Ensure non-owner falls back off owner-only pages
  useEffect(() => {
    if (me && !me.owner && (page === "persona" || page === "tools")) {
      setPage("overview");
    }
  }, [me, page]);

  const refreshGuild = useCallback(async () => {
    if (!guildId) {
      setGuild(null);
      return;
    }
    const detail = await client.getGuildDetail(guildId);
    if (currentGuildRef.current !== guildId) return;
    setGuild(detail);
    setModel(detail.settings.model);
    setChannel(detail.settings.chatChannelId ?? "");
    setMusicChannel(detail.settings.musicChannelId ?? "");
    const rawEngine = detail.settings.ttsEngine as string;
    setEngine(rawEngine === "piper" ? "piper" : "voxcpm2");
    setVoice(detail.settings.ttsVoice);
  }, [client, guildId]);

  useEffect(() => {
    setGuild(null);
    if (me && guildId) {
      void refreshGuild().catch((err: Error) => pushToast(err.message, "error"));
    }
  }, [me, guildId, refreshGuild, pushToast]);

  const refreshMusic = useCallback(async () => {
    if (!guildId) {
      setMusicData(null);
      return;
    }
    const data = await client.getMusic(guildId);
    if (currentGuildRef.current !== guildId) return;
    setMusicData(data);
  }, [client, guildId]);

  // Fetch models on overview (for quick switcher), settings, and voice pages
  useEffect(() => {
    if (!me) return;
    if (page === "overview" || page === "settings" || page === "voice") {
      client
        .getModels()
        .then(setModels)
        .catch((err: Error) => pushToast(err.message, "error"));
    }
    if (page === "voice") {
      client
        .getVoices()
        .then(setVoices)
        .catch((err: Error) => pushToast(err.message, "error"));
    }
  }, [me, page, client, pushToast]);

  useEffect(() => {
    let alive = true;
    setCaps([]);
    if (me && model && page === "settings") {
      client
        .getModelCapabilities(model)
        .then((next) => {
          if (alive) setCaps(next);
        })
        .catch(() => {});
    }
    return () => {
      alive = false;
    };
  }, [me, model, page, client]);

  useEffect(() => {
    if (!me || !guildId) return;
    if (page === "music" || guild?.voice?.mode === "music") {
      void refreshMusic().catch(() => {});
    }
    if (page === "music") {
      const timer = window.setInterval(() => {
        void refreshMusic().catch(() => {});
      }, 5000);
      return () => window.clearInterval(timer);
    }
  }, [me, page, guildId, guild?.voice?.mode, refreshMusic]);

  const refreshMemory = useCallback(async () => {
    const key = `${scope}:${memoryPage}:${legacy}`;
    const data = await client.getMemory(scope, memoryPage, legacy);
    if (currentMemoryRef.current === key) setMemory(data);
  }, [client, scope, memoryPage, legacy]);

  useEffect(() => {
    if (me && page === "memory") {
      setMemory(null);
      void refreshMemory().catch((err: Error) => pushToast(err.message, "error"));
    }
  }, [me, page, refreshMemory, pushToast]);

  const refreshTools = useCallback(async () => {
    const data = await client.getMcp();
    setServers(data.servers);
    setLocalTools(data.localTools);
  }, [client]);

  useEffect(() => {
    let alive = true;
    if (me?.owner && page === "persona") {
      setPrompt(null);
      setDraft("");
      client
        .getPrompt(kind)
        .then((doc) => {
          if (!alive) return;
          setPrompt(doc);
          setDraft(doc.content);
        })
        .catch((err: Error) => pushToast(err.message, "error"));
    }
    if (me?.owner && page === "tools") {
      setToolsLoading(true);
      client
        .getMcp()
        .then((data) => {
          if (!alive) return;
          setServers(data.servers);
          setLocalTools(data.localTools);
          setToolsLoading(false);
        })
        .catch((err: Error) => {
          if (!alive) return;
          pushToast(err.message, "error");
          setToolsLoading(false);
        });
    }
    return () => {
      alive = false;
    };
  }, [me, page, kind, client, pushToast]);

  const navigate = useCallback(
    (next: PageId) => {
      if (busy) return;
      const run = async () => {
        setPage(next);
        setMobileMenu(false);
        if (next !== "persona") setPrompt(null);
      };
      if (dirtyRef.current && page === "persona" && next !== "persona") {
        setDialog({
          title: "ยังมีการแก้ไขที่ไม่ได้บันทึก",
          body: "ต้องการออกจากหน้านี้และละทิ้งการแก้ไขหรือไม่?",
          danger: true,
          action: run,
        });
      } else {
        void run();
      }
    },
    [busy, page],
  );

  const handleLogout = useCallback(() => {
    void perform(async () => {
      await client.logout();
      setMe(null);
    }, "ออกจากระบบแล้ว");
  }, [client, perform]);

  const handleMusicControl = useCallback(
    (action: "pause" | "resume" | "skip" | "stop") => {
      if (!guildId) return;
      const label =
        action === "pause"
          ? "พักเพลงแล้ว"
          : action === "resume"
            ? "เล่นเพลงต่อแล้ว"
            : action === "skip"
              ? "ข้ามเพลงแล้ว"
              : "หยุดเพลงและล้างคิวแล้ว";
      void perform(async () => {
        await client.musicControl(guildId, action);
        await Promise.all([refreshMusic(), refreshGuild()]);
      }, label);
    },
    [client, guildId, perform, refreshMusic, refreshGuild],
  );

  const handleRepeatChange = useCallback(
    (mode: RepeatMode) => {
      if (!guildId) return;
      const label =
        mode === "track"
          ? "ตั้งค่าวนเพลงเดียวแล้ว (REPEAT TRACK)"
          : mode === "queue"
            ? "ตั้งค่าวนทั้งคิวแล้ว (REPEAT QUEUE)"
            : "ปิดโหมดเล่นซ้ำแล้ว (REPEAT OFF)";
      void perform(async () => {
        await client.setMusicRepeat(guildId, mode);
        await Promise.all([refreshMusic(), refreshGuild()]);
      }, label);
    },
    [client, guildId, perform, refreshMusic, refreshGuild],
  );

  const handleSaveMusicChannel = useCallback(
    async (channelId: string | null) => {
      if (!guildId) return;
      await perform(async () => {
        await client.setMusicChannel(guildId, channelId);
        await Promise.all([refreshMusic(), refreshGuild()]);
      }, channelId ? "ตั้งค่าห้องแจ้งเตือนเพลงแล้ว" : "ล้างห้องแจ้งเตือนเพลงแล้ว");
    },
    [client, guildId, perform, refreshMusic, refreshGuild],
  );

  const handleVoiceAction = useCallback(
    (action: "join" | "stop" | "leave", transcriptChannelId?: string) => {
      if (!guildId) return;
      const label =
        action === "join"
          ? "เข้าห้องเสียงแล้ว"
          : action === "stop"
            ? "หยุดพูดแล้ว"
            : "ออกจากห้องเสียงแล้ว";
      void perform(async () => {
        await client.voiceAction(guildId, action, transcriptChannelId);
        await Promise.all([refreshGuild(), refreshMusic()]);
      }, label);
    },
    [client, guildId, perform, refreshGuild, refreshMusic],
  );

  const handleSpeakText = useCallback(
    async (text: string) => {
      if (!guildId) return false;
      return perform(async () => {
        await client.speakText(guildId, text);
        await refreshGuild();
      }, "ส่งข้อความให้นาโอะพูดแล้ว");
    },
    [client, guildId, perform, refreshGuild],
  );

  const handleToggleGuildEnabled = useCallback(
    (enabled: boolean) => {
      if (!guildId) return;
      void perform(async () => {
        await client.updateGuildSettings(guildId, { enabled });
        await Promise.all([refreshGuild(), refreshMusic()]);
      }, enabled ? "เปิดใช้งานนาโอะในเซิร์ฟเวอร์นี้แล้ว" : "พักการใช้งานนาโอะในเซิร์ฟเวอร์นี้แล้ว");
    },
    [client, guildId, perform, refreshGuild, refreshMusic],
  );

  const handleSystemBot = useCallback(
    (action: "start" | "stop" | "restart") => {
      const execute = async () => {
        const system = await client.controlSystemBot(action);
        setSnapshot((prev) =>
          prev && system
            ? {
                ...prev,
                discord: system.bot === "online",
                system,
              }
            : prev,
        );
      };
      if (action === "stop") {
        setDialog({
          title: "ปิดบอท Discord ทั้งระบบ?",
          body: "บอทจะออกจากทุกห้องเสียงและหยุดตอบทุกเซิร์ฟเวอร์ หน้าเว็บศูนย์ควบคุมจะยังเปิดอยู่เพื่อให้คุณกดเปิดใหม่ได้ตลอดเวลา",
          danger: true,
          confirmLabel: "ปิดบอท",
          action: execute,
        });
      } else {
        void perform(
          execute,
          action === "start" ? "เปิดบอท Discord แล้ว" : "รีสตาร์ทบอท Discord แล้ว",
        );
      }
    },
    [client, perform],
  );

  const handleSystemVoice = useCallback(
    (action: "start" | "stop" | "restart") => {
      const label =
        action === "start"
          ? "ส่งคำสั่งเปิด Voice Service แล้ว"
          : action === "stop"
            ? "ปิด Voice Service แล้ว"
            : "รีสตาร์ท Voice Service แล้ว";
      void perform(async () => {
        const system = await client.controlSystemVoice(action);
        setSnapshot((prev) =>
          prev && system
            ? {
                ...prev,
                voice: system.voice === "online",
                system,
              }
            : prev,
        );
      }, label);
    },
    [client, perform],
  );

  const pageMeta = getPageMeta(page);
  const guildName =
    guilds.find((row) => row.id === guildId)?.name ??
    "ยังไม่มีเซิร์ฟเวอร์ที่เข้าถึงได้";
  const activeVoice = musicData?.voice ?? guild?.voice ?? null;

  return (
    <MotionConfig reducedMotion="user">
      {loading ? (
        <main className="lg-boot">
          <Brand />
          <p>กำลังตรวจสอบการเข้าสู่ระบบ…</p>
        </main>
      ) : !me ? (
        <LoginPage
          loginReady={loginReady}
          error={loginError}
          onPreviewLogin={previewMode ? onPreviewLogin : undefined}
        />
      ) : (
        <div className="lg-shell">
          <a className="skip-link" href="#lg-main-content">
            ข้ามไปเนื้อหา
          </a>

          <Sidebar
            me={me}
            guilds={guilds}
            guildId={guildId}
            inviteUrl={inviteUrl}
            page={page}
            mobileOpen={mobileMenu}
            onSelectGuild={setGuildId}
            onNavigate={navigate}
            onToggleMobile={setMobileMenu}
            onLogout={handleLogout}
          />

          <div className="lg-workspace">
            <Topbar
              page={page}
              snapshot={snapshot}
              stale={stale}
              theme={theme}
              onThemeChange={setTheme}
              onOpenCommand={() => setCmdOpen(true)}
              onOpenMobileMenu={() => setMobileMenu(true)}
            />

            <main id="lg-main-content" className="lg-main">
              <div className="lg-page-heading">
                <div>
                  <span className="lg-eyebrow">
                    {pageMeta.eyebrow || guildName}
                  </span>
                  <h1>
                    {page === "overview" ? "ภาพรวมของนาโอะ" : pageMeta.label}
                  </h1>
                  <p>{pageMeta.description}</p>
                </div>
                {page === "overview" && (
                  <span className="lg-updated numeric">
                    <Clock3 size={14} aria-hidden="true" />
                    {snapshot
                      ? `อัปเดต ${formatBangkokTime(snapshot.at)}`
                      : "กำลังโหลดข้อมูล"}
                  </span>
                )}
              </div>

              {stale && snapshot && (
                <div className="lg-banner warning">
                  <span>
                    การเชื่อมต่อสดขาดหาย ข้อมูลล่าสุดอาจเปลี่ยนไปแล้ว
                    กำลังลองเชื่อมต่อใหม่
                  </span>
                </div>
              )}

              <AnimatePresence mode="wait">
                <motion.div
                  key={`${page}:${guildId}`}
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  transition={PAGE_TRANSITION}
                >
                  {page === "overview" && (
                    <OverviewPage
                      owner={me.owner}
                      guildId={guildId}
                      guild={guild}
                      models={models}
                      snapshot={snapshot}
                      stale={stale}
                      busy={busy}
                      onNavigate={navigate}
                      onQuickModel={(nextModel) => {
                        if (!guildId || !nextModel) return;
                        void perform(async () => {
                          await client.updateGuildSettings(guildId, {
                            model: nextModel,
                            chatChannelId: guild?.settings.chatChannelId ?? null,
                          });
                          await refreshGuild();
                        }, `สลับโมเดลเป็น ${nextModel} แล้ว`);
                      }}
                      onQuickVoice={(action) => handleVoiceAction(action)}
                      onToggleGuildEnabled={handleToggleGuildEnabled}
                      onSystemBot={handleSystemBot}
                      onSystemVoice={handleSystemVoice}
                    />
                  )}

                  {page === "settings" && (
                    <SettingsPage
                      guildId={guildId}
                      guild={guild}
                      models={models}
                      model={model}
                      caps={caps}
                      channel={channel}
                      musicChannel={musicChannel}
                      busy={busy}
                      onModelChange={setModel}
                      onChannelChange={setChannel}
                      onMusicChannelChange={setMusicChannel}
                      onToggleEnabled={handleToggleGuildEnabled}
                      onSave={() =>
                        void perform(async () => {
                          await client.updateGuildSettings(guildId, {
                            model,
                            chatChannelId: channel || null,
                            musicChannelId: musicChannel || null,
                          });
                          await Promise.all([refreshGuild(), refreshMusic()]);
                        })
                      }
                      onConfirmReset={() =>
                        setDialog({
                          title: "เริ่มบทสนทนาใหม่ในห้องนี้?",
                          body: "ล้างประวัติสนทนาของทุกคนในห้องที่เลือก ความจำระยะยาวยังคงอยู่",
                          danger: true,
                          action: async () => {
                            await client.resetConversation(guildId, channel);
                          },
                        })
                      }
                    />
                  )}

                  {page === "voice" && (
                    <VoicePage
                      guildId={guildId}
                      guild={guild}
                      voices={voices}
                      engine={engine}
                      voice={voice}
                      channel={channel}
                      busy={busy}
                      onEngineChange={(nextEngine) => {
                        setEngine(nextEngine);
                        setVoice("");
                      }}
                      onVoiceChange={setVoice}
                      onChannelChange={setChannel}
                      onSaveVoice={() =>
                        void perform(async () => {
                          await client.updateVoiceSettings(guildId, {
                            engine,
                            voice,
                          });
                          await refreshGuild();
                        })
                      }
                      onVoiceAction={(action) =>
                        handleVoiceAction(action, channel || undefined)
                      }
                      onSpeakText={handleSpeakText}
                    />
                  )}

                  {page === "music" && (
                    <MusicPage
                      guildId={guildId}
                      musicData={musicData}
                      busy={busy}
                      uploadPct={uploadPct}
                      onPlayYouTube={async (query) => {
                        await perform(async () => {
                          await client.playYouTube(guildId, query);
                          await Promise.all([refreshMusic(), refreshGuild()]);
                        }, "เพิ่มเพลงจาก YouTube เข้าคิวแล้ว");
                      }}
                      onPlayMp3={(track) =>
                        void perform(async () => {
                          await client.playMp3(guildId, track.id);
                          await Promise.all([refreshMusic(), refreshGuild()]);
                        }, `เพิ่มเพลง "${track.title}" เข้าคิวแล้ว`)
                      }
                      onMusicControl={handleMusicControl}
                      onRepeatChange={handleRepeatChange}
                      onSaveMusicChannel={handleSaveMusicChannel}
                      onLeaveVoice={() => handleVoiceAction("leave")}
                      onUploadMp3={async (file, title) => {
                        if (!file.name.toLowerCase().endsWith(".mp3")) {
                          pushToast("รองรับเฉพาะไฟล์ .mp3 เท่านั้น", "error");
                          return false;
                        }
                        if (file.size <= 0 || file.size > 25 * 1024 * 1024) {
                          pushToast("ขนาดไฟล์ MP3 ต้องไม่เกิน 25 MB", "error");
                          return false;
                        }
                        setUploadPct(0);
                        try {
                          return await perform(async () => {
                            await client.uploadMp3(
                              guildId,
                              file,
                              title.trim() || file.name.replace(/\.mp3$/i, ""),
                              setUploadPct,
                            );
                            await refreshMusic();
                          }, "อัปโหลดเพลง MP3 เรียบร้อยแล้ว");
                        } finally {
                          setUploadPct(null);
                        }
                      }}
                      onDeleteTrack={(track) =>
                        setDialog({
                          title: "ลบไฟล์เพลง MP3?",
                          body: `ต้องการลบ "${track.title}" ออกจากคลังเพลงของเซิร์ฟเวอร์หรือไม่?`,
                          danger: true,
                          action: async () => {
                            await client.deleteTrack(guildId, track.id);
                            await refreshMusic();
                          },
                        })
                      }
                    />
                  )}

                  {page === "activity" && (
                    <ActivityPage
                      guildId={guildId}
                      owner={me.owner}
                      snapshot={snapshot}
                    />
                  )}

                  {page === "memory" && (
                    <MemoryPage
                      guilds={guilds}
                      scope={scope}
                      memory={memory}
                      memoryPage={memoryPage}
                      legacy={legacy}
                      busy={busy}
                      onScopeChange={(nextScope) => {
                        setScope(nextScope);
                        setMemoryPage(1);
                      }}
                      onToggleLegacy={() => {
                        setLegacy((prev) => !prev);
                        setMemoryPage(1);
                      }}
                      onPageChange={setMemoryPage}
                      onUpdatePrefs={(patch) =>
                        void perform(async () => {
                          await client.updatePreferences({ scope, ...patch });
                          await refreshMemory();
                        })
                      }
                      onSaveMemory={async (text, editId) => {
                        await perform(async () => {
                          await client.saveMemory(scope, text, editId);
                          await refreshMemory();
                        });
                      }}
                      onConfirmImport={(entry) =>
                        setDialog({
                          title: "นำความจำเข้าพื้นที่นี้?",
                          body: entry.fact ?? entry.value,
                          action: async () => {
                            await client.importLegacyMemory(scope, entry.id);
                            await refreshMemory();
                          },
                        })
                      }
                      onConfirmForget={(entry) =>
                        setDialog({
                          title: "ลืมเรื่องนี้?",
                          body: entry.value ?? entry.fact,
                          danger: true,
                          action: async () => {
                            await client.deleteMemory(scope, entry.id);
                            await refreshMemory();
                          },
                        })
                      }
                      onConfirmClear={() =>
                        setDialog({
                          title: "ล้างความจำของคุณในพื้นที่นี้?",
                          body: "ลบเฉพาะความจำของบัญชีคุณในพื้นที่ที่เลือก การตั้งค่าในพื้นที่อื่นยังอยู่",
                          danger: true,
                          action: async () => {
                            await client.clearMemory(scope);
                            await refreshMemory();
                          },
                        })
                      }
                    />
                  )}

                  {page === "persona" && me.owner && (
                    <PersonaPage
                      kind={kind}
                      prompt={prompt}
                      draft={draft}
                      dirty={dirtyRef.current}
                      busy={busy}
                      onSelectKind={(nextKind) => {
                        if (nextKind === kind) return;
                        if (dirtyRef.current) {
                          setDialog({
                            title: "ละทิ้งการแก้ไข?",
                            body: "ไฟล์นี้ยังไม่ได้บันทึก",
                            danger: true,
                            action: async () => setKind(nextKind),
                          });
                        } else {
                          setKind(nextKind);
                        }
                      }}
                      onDraftChange={setDraft}
                      onRequestSave={(diffBody) =>
                        setDialog({
                          title: "ตรวจการเปลี่ยนแปลงก่อนบันทึก",
                          body: diffBody,
                          wide: true,
                          action: async () => {
                            if (!prompt) return;
                            const saved = await client.savePrompt(kind, {
                              content: draft,
                              revision: prompt.revision,
                            });
                            setPrompt(saved);
                            setDraft(saved.content);
                          },
                        })
                      }
                    />
                  )}

                  {page === "tools" && me.owner && (
                    <ToolsPage
                      loading={toolsLoading}
                      localTools={localTools}
                      servers={servers}
                      busy={busy}
                      onReload={() =>
                        void perform(async () => {
                          await client.reloadMcp();
                          await refreshTools();
                        }, "โหลด MCP ใหม่แล้ว ตรวจสถานะการเชื่อมต่อด้านล่าง")
                      }
                      onToggle={(name, enabled) =>
                        void perform(async () => {
                          await client.toggleMcp(name, enabled);
                          await refreshTools();
                        }, "อัปเดต MCP แล้ว ตรวจสถานะการเชื่อมต่อด้านล่าง")
                      }
                    />
                  )}
                </motion.div>
              </AnimatePresence>

              <SiteFooter />
            </main>
          </div>

          <DynamicMiniBar
            voice={activeVoice}
            busy={busy}
            onNavigate={navigate}
            onMusicControl={handleMusicControl}
            onVoiceAction={(action) => handleVoiceAction(action)}
          />

          <CommandPalette
            open={cmdOpen}
            owner={me.owner}
            guilds={guilds}
            guildId={guildId}
            guildEnabled={guild?.settings.enabled ?? true}
            botOnline={Boolean(snapshot?.discord)}
            voiceOnline={Boolean(snapshot?.voice)}
            inviteUrl={inviteUrl}
            voice={activeVoice}
            theme={theme}
            onClose={() => setCmdOpen(false)}
            onNavigate={navigate}
            onSelectGuild={setGuildId}
            onThemeChange={setTheme}
            onMusicControl={handleMusicControl}
            onLeaveVoice={() => handleVoiceAction("leave")}
            onToggleGuildEnabled={handleToggleGuildEnabled}
            onSystemBot={handleSystemBot}
            onSystemVoice={handleSystemVoice}
          />

          <GlassDialog
            config={dialog}
            busy={busy}
            onClose={() => setDialog(null)}
            onConfirm={() => {
              const action = dialog?.action;
              setDialog(null);
              if (action) void perform(action, "ดำเนินการเรียบร้อยแล้ว");
            }}
          />
        </div>
      )}

      <ToastStack toasts={toasts} onDismiss={dismissToast} />
    </MotionConfig>
  );
}

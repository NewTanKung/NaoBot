import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  LogOut,
  Monitor,
  Moon,
  Pause,
  Play,
  PlusCircle,
  Power,
  RotateCw,
  Search,
  Server,
  Sun,
} from "lucide-react";
import { PAGES } from "../constants";
import type { Guild, PageId, ThemeMode, VoiceState } from "../types";
import { MORPH_SPRING } from "../motion";

type CommandAction = {
  id: string;
  group: string;
  label: string;
  hint?: string;
  icon: typeof Search;
  run: () => void;
};

export function CommandPalette({
  open,
  owner,
  guilds,
  guildId,
  guildEnabled,
  botOnline,
  voiceOnline,
  inviteUrl,
  voice,
  theme,
  onClose,
  onNavigate,
  onSelectGuild,
  onThemeChange,
  onMusicControl,
  onLeaveVoice,
  onToggleGuildEnabled,
  onSystemBot,
  onSystemVoice,
}: {
  open: boolean;
  owner: boolean;
  guilds: Guild[];
  guildId: string;
  guildEnabled?: boolean;
  botOnline?: boolean;
  voiceOnline?: boolean;
  inviteUrl?: string | null;
  voice: VoiceState | null | undefined;
  theme: ThemeMode;
  onClose: () => void;
  onNavigate: (page: PageId) => void;
  onSelectGuild: (id: string) => void;
  onThemeChange: (mode: ThemeMode) => void;
  onMusicControl: (action: "pause" | "resume" | "skip" | "stop") => void;
  onLeaveVoice: () => void;
  onToggleGuildEnabled?: (enabled: boolean) => void;
  onSystemBot?: (action: "start" | "stop" | "restart") => void;
  onSystemVoice?: (action: "start" | "stop" | "restart") => void;
}) {
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) {
      setQuery("");
      setActiveIndex(0);
      return;
    }
    const timer = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(timer);
  }, [open]);

  const actions = useMemo<CommandAction[]>(() => {
    const items: CommandAction[] = [];

    for (const page of PAGES) {
      if (page.ownerOnly && !owner) continue;
      items.push({
        id: `page:${page.id}`,
        group: "ไปที่หน้า",
        label: page.label,
        hint: page.groupLabel,
        icon: page.icon,
        run: () => onNavigate(page.id),
      });
    }

    if (voice?.mode === "music" && voice.music?.current) {
      const paused = voice.music.status === "paused";
      items.push({
        id: "action:music-toggle",
        group: "คำสั่งด่วน",
        label: paused ? "เล่นเพลงต่อ" : "พักเพลง",
        hint: voice.music.current.title,
        icon: paused ? Play : Pause,
        run: () => onMusicControl(paused ? "resume" : "pause"),
      });
    }

    if (voice) {
      items.push({
        id: "action:voice-leave",
        group: "คำสั่งด่วน",
        label: "ออกจากห้องเสียง",
        hint: voice.channelName,
        icon: LogOut,
        run: onLeaveVoice,
      });
    }

    if (guildId && onToggleGuildEnabled) {
      items.push({
        id: "action:guild-toggle",
        group: "คำสั่งด่วน",
        label: guildEnabled
          ? "ปิดใช้งานบอทในเซิร์ฟเวอร์นี้ชั่วคราว"
          : "เปิดใช้งานบอทในเซิร์ฟเวอร์นี้",
        icon: Power,
        run: () => onToggleGuildEnabled(!guildEnabled),
      });
    }

    if (owner && onSystemBot) {
      items.push({
        id: "action:system-bot",
        group: "ระบบของเจ้าของ",
        label: botOnline ? "รีสตาร์ทบอท Discord" : "เปิดบอท Discord",
        icon: botOnline ? RotateCw : Power,
        run: () => onSystemBot(botOnline ? "restart" : "start"),
      });
    }

    if (owner && onSystemVoice && !voiceOnline) {
      items.push({
        id: "action:system-voice-start",
        group: "ระบบของเจ้าของ",
        label: "เปิด Voice Service",
        icon: Power,
        run: () => onSystemVoice("start"),
      });
    }

    if (inviteUrl) {
      items.push({
        id: "action:invite-bot",
        group: "คำสั่งด่วน",
        label: "เพิ่มบอทเข้าเซิร์ฟเวอร์",
        hint: "Discord OAuth",
        icon: PlusCircle,
        run: () => {
          window.open(inviteUrl, "_blank", "noopener,noreferrer");
        },
      });
    }

    for (const g of guilds) {
      items.push({
        id: `guild:${g.id}`,
        group: "สลับเซิร์ฟเวอร์",
        label: g.name,
        hint: g.id === guildId ? "ใช้อยู่" : undefined,
        icon: Server,
        run: () => onSelectGuild(g.id),
      });
    }

    items.push(
      {
        id: "theme:light",
        group: "ธีมหน้าจอ",
        label: "สลับเป็นโหมดสว่าง (Light)",
        hint: theme === "light" ? "ใช้อยู่" : undefined,
        icon: Sun,
        run: () => onThemeChange("light"),
      },
      {
        id: "theme:dark",
        group: "ธีมหน้าจอ",
        label: "สลับเป็นโหมดมืด (Dark)",
        hint: theme === "dark" ? "ใช้อยู่" : undefined,
        icon: Moon,
        run: () => onThemeChange("dark"),
      },
      {
        id: "theme:auto",
        group: "ธีมหน้าจอ",
        label: "ปรับธีมตามระบบ (Auto)",
        hint: theme === "auto" ? "ใช้อยู่" : undefined,
        icon: Monitor,
        run: () => onThemeChange("auto"),
      },
    );

    return items;
  }, [
    owner,
    guilds,
    guildId,
    guildEnabled,
    botOnline,
    voiceOnline,
    inviteUrl,
    voice,
    theme,
    onNavigate,
    onSelectGuild,
    onThemeChange,
    onMusicControl,
    onLeaveVoice,
    onToggleGuildEnabled,
    onSystemBot,
    onSystemVoice,
  ]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return actions;
    return actions.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        item.group.toLowerCase().includes(q) ||
        (item.hint ?? "").toLowerCase().includes(q),
    );
  }, [actions, query]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  let lastGroup = "";

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="lg-overlay"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.14 }}
          onClick={(event) => {
            if (event.target === event.currentTarget) onClose();
          }}
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label="ค้นหาด่วนและคำสั่ง"
            className="lg-cmd-dialog"
            initial={{ opacity: 0, scale: 0.95, y: -14 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: -10 }}
            transition={MORPH_SPRING}
          >
            <div className="lg-cmd-input-wrap">
              <Search size={18} style={{ color: "var(--muted)" }} aria-hidden="true" />
              <input
                ref={inputRef}
                type="text"
                placeholder="พิมพ์ชื่อหน้า เซิร์ฟเวอร์ ธีม หรือคำสั่ง..."
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Escape") {
                    event.preventDefault();
                    onClose();
                  } else if (event.key === "ArrowDown") {
                    event.preventDefault();
                    setActiveIndex((prev) =>
                      filtered.length ? (prev + 1) % filtered.length : 0,
                    );
                  } else if (event.key === "ArrowUp") {
                    event.preventDefault();
                    setActiveIndex((prev) =>
                      filtered.length
                        ? (prev - 1 + filtered.length) % filtered.length
                        : 0,
                    );
                  } else if (event.key === "Enter" && filtered[activeIndex]) {
                    event.preventDefault();
                    const picked = filtered[activeIndex];
                    onClose();
                    picked.run();
                  }
                }}
              />
              <span className="lg-kbd" aria-hidden="true">
                ESC
              </span>
            </div>
            <div className="lg-cmd-list">
              {filtered.map((item, idx) => {
                const Icon = item.icon;
                const showGroup = item.group !== lastGroup;
                lastGroup = item.group;
                return (
                  <div key={item.id}>
                    {showGroup && (
                      <div className="lg-cmd-group">{item.group}</div>
                    )}
                    <button
                      type="button"
                      className={`lg-cmd-item ${idx === activeIndex ? "active" : ""}`}
                      onMouseEnter={() => setActiveIndex(idx)}
                      onClick={() => {
                        onClose();
                        item.run();
                      }}
                    >
                      <Icon size={16} aria-hidden="true" />
                      <span>{item.label}</span>
                      {item.hint && <small>{item.hint}</small>}
                    </button>
                  </div>
                );
              })}
              {!filtered.length && (
                <div
                  style={{
                    padding: "24px 12px",
                    textAlign: "center",
                    fontSize: "0.84rem",
                    color: "var(--muted)",
                  }}
                >
                  ไม่พบคำสั่งที่ตรงกับ &ldquo;{query}&rdquo;
                </div>
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

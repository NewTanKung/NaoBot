import { useState } from "react";
import { motion } from "motion/react";
import { LogOut, Save, Send, Square, Volume2 } from "lucide-react";
import type { GuildDetail, TtsEngine, VoicesMap } from "../types";
import { GLASS_SPRING } from "../motion";
import {
  EmptyState,
  GlassButton,
  StatusBadge,
} from "../components/GlassPrimitives";
import { GlassSurface } from "../components/GlassSurface";

export function VoicePage({
  guildId,
  guild,
  voices,
  engine,
  voice,
  channel,
  busy,
  onEngineChange,
  onVoiceChange,
  onChannelChange,
  onSaveVoice,
  onVoiceAction,
  onSpeakText,
}: {
  guildId: string;
  guild: GuildDetail | null;
  voices: VoicesMap;
  engine: TtsEngine;
  voice: string;
  channel: string;
  busy: boolean;
  onEngineChange: (engine: TtsEngine) => void;
  onVoiceChange: (voice: string) => void;
  onChannelChange: (channel: string) => void;
  onSaveVoice: () => void;
  onVoiceAction: (action: "join" | "stop" | "leave") => void;
  onSpeakText: (text: string) => Promise<boolean>;
}) {
  const [sayText, setSayText] = useState("");

  if (!guildId) {
    return (
      <GlassSurface variant="card" className="lg-card-pad">
        <EmptyState title="ยังไม่มีเซิร์ฟเวอร์ที่เข้าถึงได้">
          ตรวจว่าบอทอยู่ในเซิร์ฟเวอร์และบัญชีคุณมีสิทธิ์แอดมิน
        </EmptyState>
      </GlassSurface>
    );
  }
  if (!guild) {
    return (
      <GlassSurface variant="card" className="lg-card-pad">
        <EmptyState title="กำลังโหลดการตั้งค่าเสียง" />
      </GlassSurface>
    );
  }

  const isMusicMode = guild.voice?.mode === "music";
  const modeLabel =
    guild.voice?.mode === "music"
      ? " (โหมดเพลง)"
      : guild.voice?.mode === "tts"
        ? " (โหมด TTS)"
        : " (โหมด AI)";
  const canSpeak = !busy && !isMusicMode && sayText.trim().length > 0;
  const submitSpeak = async () => {
    const trimmed = sayText.trim();
    if (!trimmed || busy || isMusicMode) return;
    const ok = await onSpeakText(trimmed);
    if (ok) setSayText("");
  };

  return (
    <div className="lg-stack">
      <GlassSurface variant="card" as="section" className="lg-card-pad lg-form-stack">
        <div className="lg-card-head" style={{ marginBottom: 4 }}>
          <div>
            <h2>สั่งให้นาโอะพูด (Text-to-Speech)</h2>
            <p>พิมพ์ข้อความแล้วนาโอะจะพูดตามตรงๆ ในห้องเสียงทันที (กด Ctrl+Enter เพื่อส่ง)</p>
          </div>
          {guild.voice && !isMusicMode && (guild.voice.queueLength ?? 0) > 0 && (
            <StatusBadge tone="good" pulse>
              คิวพูด {guild.voice.queueLength}
            </StatusBadge>
          )}
        </div>

        <label className="lg-field-group">
          <span>ข้อความที่ต้องการให้พูด</span>
          <textarea
            className="lg-field"
            rows={3}
            maxLength={500}
            disabled={busy || isMusicMode}
            value={sayText}
            placeholder={
              isMusicMode
                ? "ปิดการใช้งานชั่วคราวขณะอยู่ในโหมดเล่นเพลง"
                : "พิมพ์ข้อความที่ต้องการให้นาโอะพูดออกเสียง..."
            }
            onChange={(event) => setSayText(event.target.value)}
            onKeyDown={(event) => {
              if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
                event.preventDefault();
                void submitSpeak();
              }
            }}
          />
        </label>

        <div className="lg-form-footer">
          <span>
            {isMusicMode
              ? "ขณะนี้อยู่ในโหมดเล่นเพลง กรุณาออกจากห้องหรือใช้ /leave ก่อนสั่งพูด"
              : guild.voice
                ? `พูดในห้อง ${guild.voice.channelName}${modeLabel} · ${sayText.length}/500`
                : `จะเข้าห้องเสียงที่คุณอยู่ด้วยโหมด TTS อัตโนมัติ · ${sayText.length}/500`}
          </span>
          <div className="lg-button-row">
            {guild.voice && !isMusicMode && (
              <GlassButton
                type="button"
                variant="secondary"
                disabled={busy}
                onClick={() => onVoiceAction("stop")}
              >
                <Square size={15} /> หยุดพูด
              </GlassButton>
            )}
            <GlassButton
              type="button"
              variant="primary"
              disabled={!canSpeak}
              onClick={() => void submitSpeak()}
            >
              <Send size={16} /> พูดเลย
            </GlassButton>
          </div>
        </div>
      </GlassSurface>

      <GlassSurface variant="card" as="section" className="lg-card-pad lg-form-stack">
        <div className="lg-card-head" style={{ marginBottom: 4 }}>
          <div>
            <h2>เสียงที่เป็นนาโอะ</h2>
            <p>เลือกเอนจินสังเคราะห์เสียงและน้ำเสียงที่ใช้ในห้องสนทนา</p>
          </div>
          <StatusBadge
            tone={
              !guild.voice
                ? "muted"
                : isMusicMode
                  ? "warn"
                  : "good"
            }
            pulse={Boolean(guild.voice && !isMusicMode)}
          >
            {guild.voice
              ? `${guild.voice.channelName}${modeLabel}`
              : "ยังไม่ได้เข้าห้อง"}
          </StatusBadge>
        </div>

        {guild.voice?.mode === "music" && (
          <div className="lg-banner warning" style={{ marginBottom: 0 }}>
            <span>
              ขณะนี้อยู่ในโหมดเล่นเพลง (ปิดการพูดและฟังคำสั่งเสียงแล้ว)
              ใช้ปุ่มออกจากห้องหรือ /leave เพื่อกลับโหมดคุยเสียง
            </span>
          </div>
        )}

        <div className="lg-field-group">
          <span>เอนจินเสียง</span>
          <div className="lg-segmented" role="group" aria-label="เลือกเอนจินเสียง">
            {(
              [
                { id: "voxcpm2", label: "VoxCPM2 — เสียงธรรมชาติ 48kHz" },
                { id: "piper", label: "Piper — รวดเร็วและเบา" },
              ] as const
            ).map((item) => {
              const active = engine === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  className={`lg-seg-btn ${active ? "active" : ""}`}
                  aria-pressed={active}
                  onClick={() => onEngineChange(item.id)}
                >
                  {active && (
                    <motion.span
                      layoutId="tts-engine-pill"
                      transition={GLASS_SPRING}
                      className="lg-seg-pill"
                      aria-hidden="true"
                    />
                  )}
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        <label className="lg-field-group">
          เสียงพูด
          <select
            className="lg-field"
            value={voice}
            onChange={(event) => onVoiceChange(event.target.value)}
          >
            <option value="" disabled>
              เลือกเสียงที่พร้อมใช้
            </option>
            {[...new Set([voice, ...(voices[engine] ?? [])])]
              .filter(Boolean)
              .map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
          </select>
        </label>

        <div className="lg-form-footer">
          <span>อัปเดตห้องเสียงที่กำลังใช้งานด้วย</span>
          <GlassButton
            type="button"
            variant="primary"
            disabled={busy || !voice}
            onClick={onSaveVoice}
          >
            <Save size={16} />
            บันทึกเสียง
          </GlassButton>
        </div>
      </GlassSurface>

      <GlassSurface variant="card" as="section" className="lg-card-pad lg-form-stack">
        <div>
          <h2>ห้องสนทนาเสียง</h2>
          <p style={{ fontSize: "0.84rem", marginTop: 3 }}>
            เข้าห้องเสียงใน Discord ก่อน แล้วให้นาโอะตามคุณไป บอทต้องมีสิทธิ์
            Connect และ Speak
          </p>
        </div>

        <label className="lg-field-group">
          ช่องบันทึกข้อความ (ไม่บังคับ)
          <select
            className="lg-field"
            value={channel}
            onChange={(event) => onChannelChange(event.target.value)}
          >
            <option value="">ไม่ส่งข้อความประกอบ</option>
            {guild.channels.map((row) => (
              <option key={row.id} value={row.id}>
                # {row.name}
              </option>
            ))}
          </select>
        </label>

        <div className="lg-button-row">
          <GlassButton
            type="button"
            variant="primary"
            disabled={busy}
            onClick={() => onVoiceAction("join")}
          >
            <Volume2 size={16} /> เข้าห้องเดียวกับฉัน
          </GlassButton>
          <GlassButton
            type="button"
            variant="secondary"
            disabled={busy || !guild.voice}
            onClick={() => onVoiceAction("stop")}
          >
            <Square size={15} /> หยุดพูด
          </GlassButton>
          <GlassButton
            type="button"
            variant="danger-outline"
            disabled={busy || !guild.voice}
            onClick={() => onVoiceAction("leave")}
          >
            <LogOut size={16} /> ออกจากห้อง
          </GlassButton>
        </div>
      </GlassSurface>
    </div>
  );
}

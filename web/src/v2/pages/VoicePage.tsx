import { motion } from "motion/react";
import { LogOut, Save, Square, Volume2 } from "lucide-react";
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
}) {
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

  return (
    <div className="lg-stack">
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
                : guild.voice.mode === "music"
                  ? "warn"
                  : "good"
            }
            pulse={Boolean(guild.voice && guild.voice.mode !== "music")}
          >
            {guild.voice
              ? `${guild.voice.channelName}${guild.voice.mode === "music" ? " (โหมดเพลง)" : ""}`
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
                { id: "piper", label: "Piper — รวดเร็วและเบา" },
                { id: "f5", label: "F5-TTS — เสียงโคลน" },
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
            {[...new Set([voice, ...voices[engine]])]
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

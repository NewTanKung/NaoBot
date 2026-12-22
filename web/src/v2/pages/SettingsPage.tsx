import { Save, Trash2 } from "lucide-react";
import type { GuildDetail } from "../types";
import { EmptyState, GlassButton, GlassToggle } from "../components/GlassPrimitives";
import { GlassSurface } from "../components/GlassSurface";

export function SettingsPage({
  guildId,
  guild,
  models,
  model,
  caps,
  channel,
  musicChannel,
  busy,
  onModelChange,
  onChannelChange,
  onMusicChannelChange,
  onToggleEnabled,
  onSave,
  onConfirmReset,
}: {
  guildId: string;
  guild: GuildDetail | null;
  models: string[];
  model: string;
  caps: string[];
  channel: string;
  musicChannel: string;
  busy: boolean;
  onModelChange: (value: string) => void;
  onChannelChange: (value: string) => void;
  onMusicChannelChange: (value: string) => void;
  onToggleEnabled: (enabled: boolean) => void;
  onSave: () => void;
  onConfirmReset: () => void;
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
        <EmptyState title="กำลังโหลดการตั้งค่า" />
      </GlassSurface>
    );
  }

  return (
    <div className="lg-stack">
      <GlassSurface variant="card" as="section" className="lg-card-pad lg-form-stack">
        <div className="lg-pref-row" style={{ paddingTop: 0, borderBottom: 0 }}>
          <div>
            <h2>เปิดใช้งานนาโอะในเซิร์ฟเวอร์นี้</h2>
            <p>
              เมื่อปิด บอทจะหยุดตอบข้อความและคำสั่ง พร้อมออกจากห้องเสียงของเซิร์ฟเวอร์นี้ (ไม่กระทบเซิร์ฟเวอร์อื่น)
            </p>
          </div>
          <GlassToggle
            checked={guild.settings.enabled ?? true}
            disabled={busy}
            label="เปิดใช้งานนาโอะในเซิร์ฟเวอร์นี้"
            onChange={onToggleEnabled}
          />
        </div>
      </GlassSurface>

      <GlassSurface variant="card" as="section" className="lg-card-pad lg-form-stack">
        <div>
          <h2>โมเดลและการสนทนา</h2>
          <p style={{ fontSize: "0.84rem", marginTop: 3 }}>
            การเปลี่ยนโมเดลมีผลตั้งแต่คำถามถัดไป ทั้งข้อความและเสียง
          </p>
        </div>

        <label className="lg-field-group">
          โมเดล Ollama
          <select
            className="lg-field"
            value={model}
            onChange={(event) => onModelChange(event.target.value)}
          >
            <option value="" disabled>
              เลือกโมเดลที่ติดตั้งแล้ว
            </option>
            {[...new Set([model, ...models])].filter(Boolean).map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
        </label>

        {caps.length > 0 && (
          <div className="lg-chip-list" aria-label="ความสามารถของโมเดล">
            {caps.map((cap) => (
              <span className="lg-chip" key={cap}>
                {cap}
              </span>
            ))}
          </div>
        )}

        <label className="lg-field-group">
          ห้องคุยอัตโนมัติ
          <select
            className="lg-field"
            value={channel}
            onChange={(event) => onChannelChange(event.target.value)}
          >
            <option value="">ปิด — ตอบเมื่อ @mention หรือใช้คำสั่ง</option>
            {guild.channels.map((row) => (
              <option key={row.id} value={row.id}>
                # {row.name}
              </option>
            ))}
          </select>
        </label>

        <label className="lg-field-group">
          ห้องแจ้งเตือนเพลง (Music Card)
          <select
            className="lg-field"
            value={musicChannel}
            onChange={(event) => onMusicChannelChange(event.target.value)}
          >
            <option value="">ยังไม่ได้ตั้งค่า (ต้องเลือกก่อนสั่งเล่นจากหน้าเว็บ)</option>
            {guild.channels.map((row) => (
              <option key={row.id} value={row.id}>
                # {row.name}
              </option>
            ))}
          </select>
        </label>

        <div className="lg-form-footer">
          <span>ค่าร่วมของเซิร์ฟเวอร์นี้</span>
          <GlassButton
            type="button"
            variant="primary"
            disabled={busy || !model}
            onClick={onSave}
          >
            <Save size={16} />
            {busy ? "กำลังบันทึก…" : "บันทึกการตั้งค่า"}
          </GlassButton>
        </div>
      </GlassSurface>

      <GlassSurface
        variant="card"
        as="section"
        className="lg-card-pad lg-danger-card"
      >
        <div>
          <h2>เริ่มบทสนทนาใหม่</h2>
          <p>ล้างบริบทสนทนาในห้องที่เลือก ความจำระยะยาวยังอยู่</p>
        </div>
        <GlassButton
          type="button"
          variant="danger-outline"
          disabled={busy || !channel}
          onClick={onConfirmReset}
        >
          <Trash2 size={15} /> ล้างบริบทห้องที่เลือก
        </GlassButton>
      </GlassSurface>
    </div>
  );
}

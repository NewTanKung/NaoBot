import {
  Activity,
  ArrowRight,
  AudioLines,
  Bot,
  Cpu,
  FolderHeart,
  LogOut,
  MessageSquare,
  Music,
  Plug,
  Power,
  RotateCw,
  Settings2,
  Volume2,
  Zap,
} from "lucide-react";
import { PHASES } from "../constants";
import type { GuildDetail, PageId, Snapshot } from "../types";
import {
  EmptyState,
  GlassButton,
  GlassToggle,
  StatusBadge,
} from "../components/GlassPrimitives";
import { GlassSurface } from "../components/GlassSurface";

export function OverviewPage({
  owner,
  guildId,
  guild,
  models,
  snapshot,
  stale,
  busy,
  onNavigate,
  onQuickModel,
  onQuickVoice,
  onToggleGuildEnabled,
  onSystemBot,
  onSystemVoice,
}: {
  owner: boolean;
  guildId: string;
  guild: GuildDetail | null;
  models: string[];
  snapshot: Snapshot | null;
  stale: boolean;
  busy: boolean;
  onNavigate: (page: PageId) => void;
  onQuickModel: (model: string) => void;
  onQuickVoice: (action: "join" | "leave") => void;
  onToggleGuildEnabled: (enabled: boolean) => void;
  onSystemBot: (action: "start" | "stop" | "restart") => void;
  onSystemVoice: (action: "start" | "stop" | "restart") => void;
}) {
  const activities =
    snapshot?.activity.filter((row) => row.guildId === guildId) ?? [];
  const active = activities.filter(
    (row) => !["done", "error", "cancelled"].includes(row.phase),
  );
  const isOnline = Boolean(snapshot?.discord && !stale);
  const guildEnabled = guild?.settings?.enabled ?? true;
  const allReady =
    isOnline && Boolean(snapshot?.ollama && snapshot?.voice) && guildEnabled;
  const botState =
    snapshot?.system?.bot ?? (snapshot?.discord ? "online" : "offline");
  const voiceState =
    snapshot?.system?.voice ?? (snapshot?.voice ? "online" : "offline");
  const modelOptions = [
    ...new Set([guild?.settings?.model, ...models].filter(Boolean) as string[]),
  ];

  return (
    <>
      <GlassSurface
        variant="card"
        as="section"
        className="lg-hero-strip"
        aria-label="สถานะบอท"
      >
        <span
          className={`lg-hero-symbol ${
            !snapshot ? "" : stale ? "warn" : allReady ? "ready" : "warn"
          }`}
          aria-hidden="true"
        >
          <Bot size={26} strokeWidth={1.7} />
        </span>
        <div className="lg-hero-copy">
          <h2>
            {!snapshot
              ? "กำลังตรวจสอบการเชื่อมต่อ"
              : stale
                ? "สัญญาณสดขาดหาย"
                : !isOnline
                  ? "บอท Discord ปิดอยู่"
                  : !guildEnabled
                    ? "นาโอะถูกปิดชั่วคราวในเซิร์ฟเวอร์นี้"
                    : allReady
                      ? "นาโอะพร้อมใช้งาน"
                      : "บางบริการยังไม่พร้อม"}
          </h2>
          <p>
            {stale && snapshot
              ? "ข้อมูลล่าสุดอาจเปลี่ยนไปแล้ว ระบบกำลังลองเชื่อมต่อใหม่"
              : !isOnline && owner
                ? "กดปุ่มเปิดบอท Discord เพื่อเริ่มใช้งานได้ทันทีจากหน้าเว็บ"
                : !guildEnabled
                  ? "บอทหยุดตอบข้อความและคำสั่งในเซิร์ฟเวอร์นี้ชั่วคราว"
                  : allReady
                    ? "Discord โมเดล และบริการเสียงเชื่อมต่อครบพร้อมใช้งาน"
                    : "ตรวจสอบสถานะบริการด้านล่าง ข้อมูลจะอัปเดตอัตโนมัติ"}
          </p>
        </div>
        {snapshot && !isOnline && !stale && owner ? (
          <GlassButton
            type="button"
            variant="primary"
            disabled={busy || botState === "starting"}
            onClick={() => onSystemBot("start")}
          >
            <Power size={16} />
            {botState === "starting" ? "กำลังเปิดบอท…" : "เปิดบอท Discord"}
          </GlassButton>
        ) : guild && !guildEnabled ? (
          <GlassButton
            type="button"
            variant="primary"
            disabled={busy}
            onClick={() => onToggleGuildEnabled(true)}
          >
            <Power size={16} /> เปิดใช้งานในเซิร์ฟเวอร์นี้
          </GlassButton>
        ) : (
          <GlassButton
            type="button"
            variant="secondary"
            disabled={!guildId}
            onClick={() => onNavigate("settings")}
          >
            <Settings2 size={16} /> แก้การตั้งค่า
          </GlassButton>
        )}
      </GlassSurface>

      {/* Quick Controls Bar */}
      {guildId && (
        <div className="lg-quick-controls" role="region" aria-label="คำสั่งด่วน">
          <span className="lg-quick-controls-label">
            <Zap size={14} aria-hidden="true" />
            คุมด่วน
          </span>
          <div className="lg-quick-toggle-pill">
            <span>{guildEnabled ? "เปิดใช้ในเซิร์ฟเวอร์นี้" : "พักในเซิร์ฟเวอร์นี้"}</span>
            <GlassToggle
              checked={guildEnabled}
              disabled={busy || !guild}
              label="เปิดใช้งานนาโอะในเซิร์ฟเวอร์นี้"
              onChange={onToggleGuildEnabled}
            />
          </div>
          <select
            className="lg-field lg-quick-model-select"
            aria-label="สลับโมเดล Ollama ด่วน"
            value={guild?.settings?.model ?? ""}
            disabled={busy || !guild || !modelOptions.length}
            onChange={(event) => onQuickModel(event.target.value)}
          >
            {!modelOptions.length && <option value="">กำลังโหลดโมเดล…</option>}
            {modelOptions.map((name) => (
              <option key={name} value={name}>
                โมเดล: {name}
              </option>
            ))}
          </select>
          <GlassButton
            type="button"
            size="sm"
            variant="secondary"
            disabled={busy || !guild || !guildEnabled}
            onClick={() => onQuickVoice(guild?.voice ? "leave" : "join")}
          >
            {guild?.voice ? (
              <>
                <LogOut size={14} /> ออกจากห้องเสียง
              </>
            ) : (
              <>
                <Volume2 size={14} /> เข้าห้องเสียง
              </>
            )}
          </GlassButton>
          <GlassButton
            type="button"
            size="sm"
            variant="secondary"
            onClick={() => onNavigate("music")}
          >
            <Music size={14} /> เปิดเครื่องเล่นเพลง
          </GlassButton>
        </div>
      )}

      <div className="lg-bento">
        <GlassSurface variant="card" as="section" className="lg-card-pad">
          <div className="lg-card-head">
            <div>
              <h2>การตั้งค่าที่ใช้อยู่</h2>
              <p>ค่าที่มีผลในเซิร์ฟเวอร์นี้</p>
            </div>
            <span className="lg-tag">เซิร์ฟเวอร์นี้</span>
          </div>
          <dl className="lg-kv-list">
            <div className="lg-kv-row model-row">
              <dt>
                <Cpu size={17} aria-hidden="true" /> โมเดล
              </dt>
              <dd>
                <strong className="lg-model-name">
                  {guild?.settings?.model ??
                    (guildId
                      ? "กำลังโหลดโมเดล…"
                      : "ยังไม่ได้เลือกเซิร์ฟเวอร์")}
                </strong>
                <small>ใช้กับคำถามถัดไปทั้งข้อความและเสียง</small>
              </dd>
            </div>
            <div className="lg-kv-row">
              <dt>
                <MessageSquare size={17} aria-hidden="true" /> ห้องคุยอัตโนมัติ
              </dt>
              <dd>
                {!guild
                  ? "—"
                  : guild.settings?.chatChannelId
                    ? `# ${guild.channels.find((row) => row.id === guild.settings.chatChannelId)?.name ?? "ห้องที่ตั้งค่าไว้"}`
                    : "ตอบเมื่อเรียกชื่อหรือใช้คำสั่ง"}
              </dd>
            </div>
            <div className="lg-kv-row">
              <dt>
                <AudioLines size={17} aria-hidden="true" /> ห้องเสียง
              </dt>
              <dd>
                {guild?.voice
                  ? `${guild.voice.channelName}${
                      guild.voice.mode === "music"
                        ? " (โหมดเพลง)"
                        : guild.voice.mode === "tts"
                          ? " (โหมด TTS)"
                          : " (คุย AI)"
                    }`
                  : "ยังไม่ได้เข้าห้อง"}
              </dd>
            </div>
          </dl>
          <button
            type="button"
            className="lg-text-btn"
            style={{ marginTop: 8 }}
            disabled={!guildId}
            onClick={() => onNavigate("settings")}
          >
            จัดการโมเดลและห้องแชท <ArrowRight size={15} />
          </button>
        </GlassSurface>

        <GlassSurface variant="card" as="section" className="lg-card-pad">
          <div className="lg-card-head">
            <div>
              <h2>สถานะบริการ</h2>
              <p>อัปเดตสดผ่านสตรีมสถานะ</p>
            </div>
            <StatusBadge
              tone={!snapshot ? "muted" : stale ? "warn" : "good"}
              pulse={Boolean(snapshot && !stale)}
            >
              <span className="live-label">
                {!snapshot
                  ? "กำลังตรวจสอบ"
                  : stale
                    ? "ข้อมูลเก่า"
                    : "อัปเดตสด"}
              </span>
            </StatusBadge>
          </div>
          <div className="lg-health-list">
            {[
              {
                key: "discord",
                label: "Discord",
                desc: "การเชื่อมต่อเซิร์ฟเวอร์",
                ok: snapshot?.discord,
                state: botState,
                icon: MessageSquare,
              },
              {
                key: "ollama",
                label: "Ollama",
                desc: "โมเดลภาษาในเครื่อง",
                ok: snapshot?.ollama,
                state: snapshot?.ollama ? "online" : "offline",
                icon: Cpu,
              },
              {
                key: "voice",
                label: "Voice Service",
                desc: "การฟังและการพูด",
                ok: snapshot?.voice,
                state: voiceState,
                icon: AudioLines,
              },
            ].map((item) => {
              const Icon = item.icon;
              return (
                <div className="lg-health-row-wrap" key={item.key}>
                  <div className="lg-health-row">
                    <span className="lg-health-icon" aria-hidden="true">
                      <Icon size={18} />
                    </span>
                    <div>
                      <h3>{item.label}</h3>
                      <p>{item.desc}</p>
                    </div>
                    <StatusBadge
                      tone={
                        !snapshot
                          ? "muted"
                          : stale
                            ? "warn"
                            : item.state === "starting" || item.state === "stopping"
                              ? "warn"
                              : item.ok
                                ? "good"
                                : "bad"
                      }
                    >
                      {!snapshot
                        ? "รอตรวจ"
                        : stale
                          ? "ข้อมูลเก่า"
                          : item.state === "starting"
                            ? "กำลังเปิด"
                            : item.state === "stopping"
                              ? "กำลังปิด"
                              : item.ok
                                ? "พร้อม"
                                : "ออฟไลน์"}
                    </StatusBadge>
                  </div>

                  {owner && snapshot && !stale && item.key === "discord" && (
                    <div className="lg-service-actions" role="group" aria-label="ควบคุมบอท Discord">
                      {item.state === "online" ? (
                        <>
                          <GlassButton
                            type="button"
                            size="sm"
                            variant="secondary"
                            disabled={busy}
                            onClick={() => onSystemBot("restart")}
                          >
                            <RotateCw size={13} /> รีสตาร์ท
                          </GlassButton>
                          <GlassButton
                            type="button"
                            size="sm"
                            variant="danger-outline"
                            disabled={busy}
                            onClick={() => onSystemBot("stop")}
                          >
                            <Power size={13} /> ปิดบอท
                          </GlassButton>
                        </>
                      ) : (
                        <GlassButton
                          type="button"
                          size="sm"
                          variant="primary"
                          disabled={busy || item.state === "starting"}
                          onClick={() => onSystemBot("start")}
                        >
                          <Power size={13} />
                          {item.state === "starting" ? "กำลังเปิด…" : "เปิดบอท"}
                        </GlassButton>
                      )}
                    </div>
                  )}

                  {owner && snapshot && !stale && item.key === "voice" && (
                    <div className="lg-service-actions" role="group" aria-label="ควบคุม Voice Service">
                      {item.state === "online" ? (
                        <>
                          <GlassButton
                            type="button"
                            size="sm"
                            variant="secondary"
                            disabled={busy}
                            onClick={() => onSystemVoice("restart")}
                          >
                            <RotateCw size={13} /> รีสตาร์ท
                          </GlassButton>
                          {snapshot.system?.voiceManaged && (
                            <GlassButton
                              type="button"
                              size="sm"
                              variant="danger-outline"
                              disabled={busy}
                              onClick={() => onSystemVoice("stop")}
                            >
                              <Power size={13} /> ปิด
                            </GlassButton>
                          )}
                        </>
                      ) : (
                        <GlassButton
                          type="button"
                          size="sm"
                          variant="secondary"
                          disabled={busy || item.state === "starting"}
                          onClick={() => onSystemVoice("start")}
                        >
                          <Power size={13} />
                          {item.state === "starting" ? "กำลังเปิด…" : "เปิดบริการเสียง"}
                        </GlassButton>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          <div className="lg-service-foot">
            <Plug size={15} aria-hidden="true" />
            <span>
              {!snapshot
                ? "กำลังตรวจสอบ MCP"
                : snapshot.mcp.length
                  ? `MCP เชื่อมต่อ ${snapshot.mcp.filter((server) => server.status === "connected").length} จาก ${snapshot.mcp.length} เซิร์ฟเวอร์`
                  : "ยังไม่ได้ตั้งค่า MCP server"}
            </span>
          </div>
        </GlassSurface>
      </div>

      <div className="lg-bento">
        <GlassSurface variant="card" as="section" className="lg-card-pad">
          <div className="lg-card-head">
            <div>
              <h2>งานในเซิร์ฟเวอร์นี้</h2>
              <p>ไม่แสดงข้อความสนทนาหรือผลลัพธ์ดิบ</p>
            </div>
            <StatusBadge tone={active.length > 0 ? "good" : "muted"} pulse={active.length > 0}>
              {active.length ? `${active.length} งานกำลังทำ` : "ว่างอยู่"}
            </StatusBadge>
          </div>
          {activities.length ? (
            <div className="lg-activity-list">
              {activities.slice(0, 5).map((item) => {
                const isRunning = active.some((a) => a.id === item.id);
                const secs = Math.max(
                  0,
                  Math.floor(
                    ((isRunning ? Date.now() : item.updatedAt) -
                      item.startedAt) /
                      1000,
                  ),
                );
                return (
                  <div className="lg-activity-row" key={item.id}>
                    <span className="lg-activity-icon" aria-hidden="true">
                      <Activity size={16} />
                    </span>
                    <div>
                      <strong>{PHASES[item.phase] ?? item.phase}</strong>
                      <small>{item.tool ?? "การตอบข้อความ"}</small>
                    </div>
                    <span className="numeric" style={{ color: "var(--muted)", fontSize: "0.75rem" }}>
                      {secs} วินาที
                    </span>
                  </div>
                );
              })}
            </div>
          ) : (
            <EmptyState title="ยังไม่มีงานในช่วงนี้">
              เมื่อมีคนคุยกับนาโอะ สถานะงานจะปรากฏที่นี่แบบเรียลไทม์
            </EmptyState>
          )}
          <button
            type="button"
            className="lg-text-btn"
            style={{ marginTop: 8 }}
            onClick={() => onNavigate("activity")}
          >
            ดูกิจกรรมทั้งหมด <ArrowRight size={15} />
          </button>
        </GlassSurface>

        <GlassSurface variant="card" as="section" className="lg-card-pad">
          <div className="lg-card-head">
            <div>
              <h2>จัดการเพิ่มเติม</h2>
              <p>เข้าถึงส่วนที่ใช้บ่อยได้ในคลิกเดียว</p>
            </div>
          </div>
          <div className="lg-quick-link-list">
            <button
              type="button"
              className="lg-quick-link"
              onClick={() => onNavigate("voice")}
            >
              <span className="lg-quick-link-icon" aria-hidden="true">
                <Volume2 size={18} />
              </span>
              <span>
                <strong>เสียงของนาโอะ</strong>
                <small>เลือก Piper หรือ F5-TTS และจัดการห้องสนทนา</small>
              </span>
              <ArrowRight size={16} style={{ color: "var(--muted)" }} />
            </button>
            <button
              type="button"
              className="lg-quick-link"
              onClick={() => onNavigate("music")}
            >
              <span className="lg-quick-link-icon" aria-hidden="true">
                <Music size={18} />
              </span>
              <span>
                <strong>เครื่องเล่นและคลังเพลง</strong>
                <small>เปิด YouTube หรืออัปโหลดไฟล์ MP3 ประจำเซิร์ฟเวอร์</small>
              </span>
              <ArrowRight size={16} style={{ color: "var(--muted)" }} />
            </button>
            <button
              type="button"
              className="lg-quick-link"
              onClick={() => onNavigate("memory")}
            >
              <span className="lg-quick-link-icon" aria-hidden="true">
                <FolderHeart size={18} />
              </span>
              <span>
                <strong>ความจำของฉัน</strong>
                <small>จัดการสิ่งที่จำและ Think Mode ส่วนตัวของคุณ</small>
              </span>
              <ArrowRight size={16} style={{ color: "var(--muted)" }} />
            </button>
          </div>
        </GlassSurface>
      </div>
    </>
  );
}

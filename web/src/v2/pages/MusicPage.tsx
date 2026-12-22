import { useEffect, useMemo, useState } from "react";
import {
  Hash,
  LogOut,
  Music,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Save,
  Search,
  SkipForward,
  Square,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { formatBytes, formatDuration } from "../constants";
import type { MusicData, MusicTrack, RepeatMode } from "../types";
import {
  EmptyState,
  Equalizer,
  GlassButton,
  StatusBadge,
} from "../components/GlassPrimitives";
import { GlassSurface } from "../components/GlassSurface";

export function MusicPage({
  guildId,
  musicData,
  busy,
  uploadPct,
  onPlayYouTube,
  onPlayMp3,
  onMusicControl,
  onRepeatChange,
  onSaveMusicChannel,
  onLeaveVoice,
  onUploadMp3,
  onDeleteTrack,
}: {
  guildId: string;
  musicData: MusicData | null;
  busy: boolean;
  uploadPct: number | null;
  onPlayYouTube: (query: string) => Promise<void>;
  onPlayMp3: (track: MusicTrack) => void;
  onMusicControl: (action: "pause" | "resume" | "skip" | "stop") => void;
  onRepeatChange: (mode: RepeatMode) => void;
  onSaveMusicChannel: (channelId: string | null) => Promise<void>;
  onLeaveVoice: () => void;
  onUploadMp3: (file: File, title: string) => Promise<boolean>;
  onDeleteTrack: (track: MusicTrack) => void;
}) {
  const [ytQuery, setYtQuery] = useState("");
  const [mp3File, setMp3File] = useState<File | null>(null);
  const [mp3Title, setMp3Title] = useState("");
  const [dragging, setDragging] = useState(false);
  const [trackSearch, setTrackSearch] = useState("");
  const [selectedMusicChannel, setSelectedMusicChannel] = useState(
    musicData?.musicChannelId ?? "",
  );

  useEffect(() => {
    setSelectedMusicChannel(musicData?.musicChannelId ?? "");
  }, [musicData?.musicChannelId]);

  const filteredTracks = useMemo(() => {
    const tracks = musicData?.tracks ?? [];
    const q = trackSearch.trim().toLowerCase();
    if (!q) return tracks;
    return tracks.filter(
      (t) =>
        t.title.toLowerCase().includes(q) ||
        t.originalFilename.toLowerCase().includes(q),
    );
  }, [musicData?.tracks, trackSearch]);

  if (!guildId) {
    return (
      <GlassSurface variant="card" className="lg-card-pad">
        <EmptyState icon={Music} title="ยังไม่มีเซิร์ฟเวอร์ที่เข้าถึงได้">
          ตรวจว่าบอทอยู่ในเซิร์ฟเวอร์และบัญชีคุณมีสิทธิ์แอดมิน
        </EmptyState>
      </GlassSurface>
    );
  }

  const pickFile = (file: File | null) => {
    setMp3File(file);
    if (file && !mp3Title.trim()) {
      setMp3Title(file.name.replace(/\.mp3$/i, "").slice(0, 120));
    }
  };

  const current = musicData?.voice?.music?.current ?? null;
  const musicStatus = musicData?.voice?.music?.status ?? "idle";
  const repeatMode: RepeatMode = musicData?.voice?.music?.repeatMode ?? "off";
  const elapsedSec = musicData?.voice?.music?.elapsedSec ?? 0;
  const inMusicMode = musicData?.voice?.mode === "music";
  const hasMusicChannel = Boolean(musicData?.musicChannelId);
  const nextRepeatMode: RepeatMode =
    repeatMode === "off" ? "track" : repeatMode === "track" ? "queue" : "off";
  const repeatLabel =
    repeatMode === "track"
      ? "REPEAT TRACK"
      : repeatMode === "queue"
        ? "REPEAT QUEUE"
        : "REPEAT OFF";

  return (
    <div className="lg-stack">
      <GlassSurface variant="card" as="section" className="lg-card-pad lg-form-stack">
        <div className="lg-card-head" style={{ marginBottom: 0 }}>
          <div>
            <h2>ห้องแจ้งเตือนเพลงใน Discord</h2>
            <p>
              กำหนดห้องข้อความสำหรับส่งและอัปเดต Music Card (ทั้งตอนเล่นจาก Discord และหน้าเว็บ)
            </p>
          </div>
          <StatusBadge tone={hasMusicChannel ? "good" : "warn"}>
            {hasMusicChannel ? "ตั้งค่าแล้ว" : "ยังไม่ตั้งค่า"}
          </StatusBadge>
        </div>

        <div className="lg-inline-form">
          <select
            className="lg-field"
            aria-label="ห้องแจ้งเตือนเพลงใน Discord"
            value={selectedMusicChannel}
            disabled={busy || !musicData}
            onChange={(event) => setSelectedMusicChannel(event.target.value)}
          >
            <option value="">-- เลือกห้องข้อความสำหรับ Music Card --</option>
            {(musicData?.channels ?? []).map((row) => (
              <option key={row.id} value={row.id}>
                # {row.name}
              </option>
            ))}
          </select>
          <GlassButton
            type="button"
            variant="primary"
            disabled={
              busy ||
              !musicData ||
              selectedMusicChannel === (musicData?.musicChannelId ?? "")
            }
            onClick={() =>
              void onSaveMusicChannel(selectedMusicChannel || null)
            }
          >
            <Save size={16} /> บันทึกห้อง
          </GlassButton>
        </div>

        {musicData && !hasMusicChannel && (
          <div className="lg-banner warning">
            <Hash size={15} aria-hidden="true" />
            <span>
              กรุณาตั้งค่าห้องแจ้งเตือนเพลงด้านบนก่อน จึงจะสั่งเล่นเพลงจากหน้าเว็บได้
            </span>
          </div>
        )}
      </GlassSurface>

      <GlassSurface variant="card" as="section" className="lg-card-pad lg-form-stack">
        <div className="lg-card-head" style={{ marginBottom: 0 }}>
          <div>
            <h2>เครื่องเล่นเพลง</h2>
            <p>
              เมื่อเข้าโหมดเล่นเพลง บอทจะปิดการพูดและฟังคำสั่งเสียงอัตโนมัติ
              (self-deaf)
            </p>
          </div>
          <StatusBadge
            tone={inMusicMode ? "good" : musicData?.voice ? "warn" : "muted"}
            pulse={inMusicMode && musicStatus === "playing"}
          >
            {inMusicMode
              ? `โหมดเล่นเพลง · ${musicData?.voice?.channelName}`
              : musicData?.voice
                ? `โหมดคุย AI · ${musicData.voice.channelName}`
                : "ยังไม่ได้เข้าห้องเสียง"}
          </StatusBadge>
        </div>

        {current ? (
          <div className="lg-now-playing">
            <span className="lg-now-playing-icon">
              <Equalizer playing={musicStatus === "playing"} />
            </span>
            <div className="lg-now-playing-meta">
              <strong>{current.title}</strong>
              <small>
                {musicStatus === "paused" ? "พักอยู่" : "กำลังเล่น"} ·{" "}
                {current.source === "youtube" ? "YouTube" : "MP3"} ·{" "}
                {`${elapsedSec > 0 ? formatDuration(elapsedSec) : "0:00"} / ${current.durationSec ? formatDuration(current.durationSec) : "LIVE"}`}{" "}
                · {repeatLabel} · ขอโดย {current.requestedBy.name}
              </small>
            </div>
          </div>
        ) : (
          <EmptyState icon={Music} title="ยังไม่มีเพลงที่กำลังเล่น">
            เข้าห้องเสียงใน Discord แล้วเลือกเล่นจาก YouTube หรือคลัง MP3 ด้านล่าง
          </EmptyState>
        )}

        <div className="lg-button-row">
          {musicStatus === "paused" ? (
            <GlassButton
              type="button"
              variant="primary"
              disabled={busy || !inMusicMode}
              onClick={() => onMusicControl("resume")}
            >
              <Play size={16} /> เล่นต่อ
            </GlassButton>
          ) : (
            <GlassButton
              type="button"
              variant="secondary"
              disabled={busy || musicStatus !== "playing"}
              onClick={() => onMusicControl("pause")}
            >
              <Pause size={16} /> พักเพลง
            </GlassButton>
          )}
          <GlassButton
            type="button"
            variant="secondary"
            disabled={busy || !inMusicMode || !current}
            onClick={() => onMusicControl("skip")}
          >
            <SkipForward size={16} /> ข้าม
          </GlassButton>
          <GlassButton
            type="button"
            variant={repeatMode === "off" ? "secondary" : "primary"}
            disabled={busy || !inMusicMode}
            onClick={() => onRepeatChange(nextRepeatMode)}
          >
            {repeatMode === "track" ? (
              <Repeat1 size={16} />
            ) : (
              <Repeat size={16} />
            )}{" "}
            {repeatMode === "track"
              ? "วนเพลงเดียว"
              : repeatMode === "queue"
                ? "วนทั้งคิว"
                : "ไม่วนซ้ำ"}
          </GlassButton>
          <GlassButton
            type="button"
            variant="secondary"
            disabled={busy || !inMusicMode}
            onClick={() => onMusicControl("stop")}
          >
            <Square size={15} /> หยุดและล้างคิว
          </GlassButton>
          <GlassButton
            type="button"
            variant="danger-outline"
            disabled={busy || !musicData?.voice}
            onClick={onLeaveVoice}
          >
            <LogOut size={16} /> ออกจากห้อง
          </GlassButton>
        </div>

        {musicData?.voice?.music?.queue?.length ? (
          <div style={{ display: "grid", gap: 8, marginTop: 6 }}>
            <h3>คิวถัดไป ({musicData.voice.music.queue.length})</h3>
            <ul className="lg-track-list">
              {musicData.voice.music.queue.slice(0, 20).map((item, idx) => (
                <li key={item.id} className="lg-track-row">
                  <span className="lg-track-index numeric">{idx + 1}</span>
                  <div className="lg-track-meta">
                    <strong>{item.title}</strong>
                    <small>
                      {item.source === "youtube" ? "YouTube" : "MP3"} ·{" "}
                      {formatDuration(item.durationSec)} ·{" "}
                      {item.requestedBy.name}
                    </small>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </GlassSurface>

      <GlassSurface variant="card" as="section" className="lg-card-pad lg-form-stack">
        <div>
          <h2>เล่นจาก YouTube</h2>
          <p style={{ fontSize: "0.84rem", marginTop: 3 }}>
            รองรับลิงก์วิดีโอเดี่ยว, Playlist (ไม่เกิน 50 เพลง) หรือพิมพ์ชื่อเพลงเพื่อค้นหา
          </p>
        </div>
        <form
          className="lg-inline-form"
          onSubmit={(event) => {
            event.preventDefault();
            const q = ytQuery.trim();
            if (!q || busy) return;
            void onPlayYouTube(q).then(() => setYtQuery(""));
          }}
        >
          <input
            type="text"
            className="lg-field"
            placeholder="https://youtube.com/watch?v=... หรือพิมพ์ชื่อเพลง"
            value={ytQuery}
            onChange={(event) => setYtQuery(event.target.value)}
          />
          <GlassButton
            type="submit"
            variant="primary"
            disabled={busy || !ytQuery.trim() || !hasMusicChannel}
          >
            <Play size={16} /> เล่น
          </GlassButton>
        </form>
      </GlassSurface>

      <GlassSurface variant="card" as="section" className="lg-card-pad lg-form-stack">
        <div>
          <h2>อัปโหลดไฟล์ MP3</h2>
          <p style={{ fontSize: "0.84rem", marginTop: 3 }}>
            ลากไฟล์ .mp3 มาวางหรือคลิกเลือก (ไม่เกิน 25 MB ต่อไฟล์) แยกคลังตามเซิร์ฟเวอร์
          </p>
        </div>

        <div
          className={`lg-dropzone ${dragging ? "dragging" : ""}`}
          onDragOver={(event) => {
            event.preventDefault();
            if (!dragging) setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(event) => {
            event.preventDefault();
            setDragging(false);
            const dropped = event.dataTransfer.files?.[0] ?? null;
            if (dropped) pickFile(dropped);
          }}
        >
          <input
            type="file"
            aria-label="เลือกไฟล์ MP3"
            accept=".mp3,audio/mpeg"
            disabled={busy || uploadPct !== null}
            onChange={(event) => pickFile(event.target.files?.[0] ?? null)}
          />
          <Upload
            size={24}
            style={{ color: "var(--accent-text)" }}
            aria-hidden="true"
          />
          <strong>
            {mp3File
              ? `${mp3File.name} (${formatBytes(mp3File.size)})`
              : "ลากไฟล์ MP3 มาวางที่นี่ หรือคลิกเพื่อเลือกไฟล์"}
          </strong>
          <small>รองรับไฟล์ .mp3 สูงสุด 25 MB</small>
        </div>

        <label className="lg-field-group">
          ชื่อเพลงที่แสดงใน Discord (/play mp3)
          <input
            type="text"
            className="lg-field"
            maxLength={120}
            placeholder="ชื่อเพลง"
            value={mp3Title}
            disabled={busy || uploadPct !== null}
            onChange={(event) => setMp3Title(event.target.value)}
          />
        </label>

        {uploadPct !== null && (
          <div
            className="lg-progress"
            aria-label={`กำลังอัปโหลด ${uploadPct}%`}
          >
            <div
              className="lg-progress-fill"
              style={{ width: `${uploadPct}%` }}
            />
            <span>{uploadPct}%</span>
          </div>
        )}

        <div className="lg-form-footer">
          <span>
            {mp3File
              ? `${mp3File.name} (${formatBytes(mp3File.size)})`
              : "ยังไม่ได้เลือกไฟล์"}
          </span>
          <GlassButton
            type="button"
            variant="primary"
            disabled={busy || !mp3File || uploadPct !== null}
            onClick={() => {
              if (!mp3File) return;
              void onUploadMp3(mp3File, mp3Title).then((ok) => {
                if (ok) {
                  setMp3File(null);
                  setMp3Title("");
                }
              });
            }}
          >
            <Upload size={16} />
            {uploadPct !== null
              ? `กำลังอัปโหลด ${uploadPct}%`
              : "อัปโหลดเพลง"}
          </GlassButton>
        </div>
      </GlassSurface>

      <GlassSurface variant="card" as="section" className="lg-card-pad lg-form-stack">
        <div className="lg-card-head" style={{ marginBottom: 0 }}>
          <div>
            <h2>คลังเพลง MP3 ของเซิร์ฟเวอร์</h2>
            <p>กดเล่นเพื่อเพิ่มเข้าคิว หรือค้นหาจากชื่อเพลง/ชื่อไฟล์</p>
          </div>
          <span className="lg-updated numeric">
            {musicData?.tracks?.length ?? 0} เพลง
          </span>
        </div>

        {(musicData?.tracks?.length ?? 0) > 0 && (
          <div className="lg-search-box">
            <Search size={15} aria-hidden="true" />
            <input
              type="text"
              className="lg-field"
              placeholder="ค้นหาเพลงในคลัง..."
              value={trackSearch}
              onChange={(event) => setTrackSearch(event.target.value)}
            />
            {trackSearch && (
              <button
                type="button"
                className="lg-icon-btn lg-search-clear"
                aria-label="ล้างคำค้นหา"
                onClick={() => setTrackSearch("")}
              >
                <X size={14} />
              </button>
            )}
          </div>
        )}

        {!musicData ? (
          <EmptyState icon={Music} title="กำลังโหลดคลังเพลง" />
        ) : filteredTracks.length ? (
          <ul className="lg-track-list">
            {filteredTracks.map((track) => (
              <li key={track.id} className="lg-track-row">
                <span className="lg-activity-icon" aria-hidden="true">
                  <Music size={16} />
                </span>
                <div className="lg-track-meta">
                  <strong>{track.title}</strong>
                  <small>
                    {track.originalFilename} ·{" "}
                    {formatDuration(track.durationSec)} ·{" "}
                    {formatBytes(track.sizeBytes)}
                  </small>
                </div>
                <div className="lg-track-actions">
                  <GlassButton
                    type="button"
                    size="sm"
                    variant="secondary"
                    disabled={busy || !hasMusicChannel}
                    onClick={() => onPlayMp3(track)}
                  >
                    <Play size={14} /> เล่น
                  </GlassButton>
                  <GlassButton
                    type="button"
                    size="sm"
                    variant="danger-outline"
                    disabled={busy}
                    aria-label={`ลบเพลง ${track.title}`}
                    onClick={() => onDeleteTrack(track)}
                  >
                    <Trash2 size={14} />
                  </GlassButton>
                </div>
              </li>
            ))}
          </ul>
        ) : musicData.tracks.length ? (
          <EmptyState icon={Search} title="ไม่พบเพลงที่ตรงกับคำค้นหา">
            ลองพิมพ์คำอื่นหรือกดล้างคำค้นหาเพื่อดูเพลงทั้งหมด
          </EmptyState>
        ) : (
          <EmptyState icon={Music} title="ยังไม่มีไฟล์ MP3 ในคลัง">
            อัปโหลดไฟล์ .mp3 ด้านบน แล้วสมาชิกสามารถพิมพ์ /play mp3 เพื่อเล่นใน Discord ได้เลย
          </EmptyState>
        )}
      </GlassSurface>
    </div>
  );
}

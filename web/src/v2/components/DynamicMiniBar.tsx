import { AnimatePresence, motion } from "motion/react";
import {
  AudioLines,
  LogOut,
  Pause,
  Play,
  SkipForward,
  Square,
} from "lucide-react";
import type { PageId, VoiceState } from "../types";
import { MORPH_SPRING } from "../motion";
import { Equalizer } from "./GlassPrimitives";

export function DynamicMiniBar({
  voice,
  busy,
  onNavigate,
  onMusicControl,
  onVoiceAction,
}: {
  voice: VoiceState | null | undefined;
  busy: boolean;
  onNavigate: (page: PageId) => void;
  onMusicControl: (action: "pause" | "resume" | "skip" | "stop") => void;
  onVoiceAction: (action: "stop" | "leave") => void;
}) {
  const isMusic = voice?.mode === "music" && Boolean(voice?.music?.current);
  const isVoiceAi = Boolean(voice && voice.mode !== "music");
  const visible = Boolean(isMusic || isVoiceAi);

  return (
    <div className="lg-minibar-wrap">
      <AnimatePresence>
        {visible && voice && (
          <motion.div
            key={isMusic ? "mini-music" : "mini-voice"}
            className="lg-chrome lg-minibar"
            initial={{ opacity: 0, y: 24, scale: 0.94 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 20, scale: 0.94 }}
            transition={MORPH_SPRING}
            role="region"
            aria-label={isMusic ? "แถบควบคุมเพลงด่วน" : "แถบควบคุมห้องเสียงด่วน"}
          >
            {isMusic && voice.music?.current ? (
              <>
                <button
                  type="button"
                  className="lg-minibar-info"
                  onClick={() => onNavigate("music")}
                >
                  <span className="lg-minibar-badge">
                    <Equalizer playing={voice.music.status === "playing"} />
                  </span>
                  <span className="lg-minibar-text">
                    <strong>{voice.music.current.title}</strong>
                    <small>
                      {voice.music.status === "paused" ? "พักอยู่" : "กำลังเล่น"} ·{" "}
                      {voice.channelName}
                    </small>
                  </span>
                </button>
                <div className="lg-minibar-controls">
                  {voice.music.status === "paused" ? (
                    <button
                      type="button"
                      className="lg-icon-btn"
                      aria-label="เล่นเพลงต่อ"
                      disabled={busy}
                      onClick={() => onMusicControl("resume")}
                    >
                      <Play size={17} />
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="lg-icon-btn"
                      aria-label="พักเพลง"
                      disabled={busy}
                      onClick={() => onMusicControl("pause")}
                    >
                      <Pause size={17} />
                    </button>
                  )}
                  <button
                    type="button"
                    className="lg-icon-btn"
                    aria-label="ข้ามเพลง"
                    disabled={busy}
                    onClick={() => onMusicControl("skip")}
                  >
                    <SkipForward size={17} />
                  </button>
                  <button
                    type="button"
                    className="lg-icon-btn danger"
                    aria-label="หยุดเพลงและล้างคิว"
                    disabled={busy}
                    onClick={() => onMusicControl("stop")}
                  >
                    <Square size={15} />
                  </button>
                </div>
              </>
            ) : (
              <>
                <button
                  type="button"
                  className="lg-minibar-info"
                  onClick={() => onNavigate("voice")}
                >
                  <span className="lg-minibar-badge">
                    <AudioLines size={17} aria-hidden="true" />
                  </span>
                  <span className="lg-minibar-text">
                    <strong>ห้องเสียง {voice.channelName}</strong>
                    <small>
                      {voice.mode === "tts"
                        ? "โหมดพูดตามข้อความ (TTS)"
                        : "โหมดสนทนา AI พร้อมฟังคำสั่งเสียง"}
                    </small>
                  </span>
                </button>
                <div className="lg-minibar-controls">
                  <button
                    type="button"
                    className="lg-icon-btn"
                    aria-label="หยุดพูด"
                    disabled={busy}
                    onClick={() => onVoiceAction("stop")}
                  >
                    <Square size={15} />
                  </button>
                  <button
                    type="button"
                    className="lg-icon-btn danger"
                    aria-label="ออกจากห้องเสียง"
                    disabled={busy}
                    onClick={() => onVoiceAction("leave")}
                  >
                    <LogOut size={16} />
                  </button>
                </div>
              </>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

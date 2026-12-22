import {
  ContainerBuilder,
  MessageFlags,
  SeparatorBuilder,
  TextDisplayBuilder,
} from "discord.js";
import type { MusicCardState, MusicTrack, RepeatMode } from "./types.js";

export function formatClock(sec?: number | null): string {
  if (sec === undefined || sec === null || !Number.isFinite(sec) || sec < 0) {
    return "--:--";
  }
  const total = Math.floor(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function truncateTitle(title: string, maxLen = 180): string {
  const clean = title.replace(/\s+/g, " ").trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1)}…`;
}

const STATE_HEADERS: Record<MusicCardState, { icon: string; label: string }> = {
  playing: { icon: "▶️", label: "Now Playing" },
  paused: { icon: "⏸️", label: "Paused" },
  skipped: { icon: "⏭️", label: "Skipped" },
  stopped: { icon: "⏹️", label: "Stopped" },
  finished: { icon: "✅", label: "Finished" },
};

const REPEAT_LABELS: Record<RepeatMode, string> = {
  off: "REPEAT OFF",
  track: "REPEAT TRACK",
  queue: "REPEAT QUEUE",
};

export interface MusicCardPayload {
  flags: MessageFlags.IsComponentsV2;
  components: [ContainerBuilder];
  allowedMentions: { parse: [] };
}

export function buildMusicCardMessage(params: {
  state: MusicCardState;
  track: MusicTrack;
  elapsedSec: number;
  repeatMode: RepeatMode;
  queue: MusicTrack[];
}): MusicCardPayload {
  const header = STATE_HEADERS[params.state];
  const title = truncateTitle(params.track.title || "Untitled");
  const totalText =
    params.track.durationSec && params.track.durationSec > 0
      ? formatClock(params.track.durationSec)
      : "LIVE";
  const elapsedClamped =
    params.track.durationSec && params.track.durationSec > 0
      ? Math.min(Math.max(0, params.elapsedSec), params.track.durationSec)
      : Math.max(0, params.elapsedSec);
  const lengthText = `${formatClock(elapsedClamped)} / ${totalText}`;
  const repeatText = REPEAT_LABELS[params.repeatMode];

  let queueLine = "-# There is no track left in queue";
  if (params.queue.length === 1) {
    queueLine = `-# 1 track left in queue — Up next: ${truncateTitle(params.queue[0].title, 80)}`;
  } else if (params.queue.length > 1) {
    queueLine = `-# ${params.queue.length} tracks left in queue — Up next: ${truncateTitle(params.queue[0].title, 80)}`;
  }

  const bodyContent = [
    `**LENGTH** ${lengthText} — **${repeatText}**`,
    `**ADDED BY** <@${params.track.requestedBy.id}>`,
    queueLine,
  ].join("\n");

  const container = new ContainerBuilder()
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(`### ${header.icon} ${header.label} — ${title}`),
    )
    .addSeparatorComponents(new SeparatorBuilder().setDivider(true))
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(bodyContent));

  return {
    flags: MessageFlags.IsComponentsV2,
    components: [container],
    allowedMentions: { parse: [] },
  };
}

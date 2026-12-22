import { ChannelType, PermissionsBitField, type Guild, type TextBasedChannel } from "discord.js";
import { randomUUID } from "node:crypto";
import { getModelCapabilities } from "../llm/ollama.js";
import { getGuildMusicChannel, setGuildSettings } from "../memory/history.js";
import { activeVoiceSessions, VoiceSession } from "../voice/session.js";
import { musicStore } from "../music/store.js";
import { resolveYoutube } from "../music/youtube.js";
import type { MusicQueueSnapshot, MusicTrack, RepeatMode } from "../music/types.js";

export async function selectGuildModel(guildId: string, model: string) {
  const capabilities = await getModelCapabilities(model);
  setGuildSettings(guildId, { model });
  return capabilities;
}
export function setGuildVoice(guildId: string, engine: string, voice: string) {
  setGuildSettings(guildId, { ttsEngine: engine, ttsVoice: voice });
  activeVoiceSessions.get(guildId)?.speaker.setVoiceConfig(engine, voice);
}
export async function setChatChannel(guild: Guild, channelId: string | null) {
  if (channelId) {
    const channel = await guild.channels.fetch(channelId);
    const me = guild.members.me ?? await guild.members.fetchMe();
    if (!channel || channel.type !== ChannelType.GuildText || !channel.permissionsFor(me)?.has([
      PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages,
    ])) throw new Error("เลือกห้องข้อความที่บอทมีสิทธิ์อ่านและส่งข้อความ");
  }
  setGuildSettings(guild.id, { chatChannelId: channelId });
}

export async function setMusicChannel(guild: Guild, channelId: string | null) {
  let fetched: TextBasedChannel | undefined;
  if (channelId) {
    const channel = await guild.channels.fetch(channelId);
    const me = guild.members.me ?? await guild.members.fetchMe();
    if (!channel || channel.type !== ChannelType.GuildText || !channel.permissionsFor(me)?.has([
      PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages,
    ])) throw new Error("เลือกห้องข้อความที่บอทมีสิทธิ์อ่านและส่งข้อความ");
    fetched = channel;
  }
  setGuildSettings(guild.id, { musicChannelId: channelId });
  const session = activeVoiceSessions.get(guild.id);
  if (session && session.mode === "music" && fetched) {
    session.setMusicTextChannel(fetched);
  }
}

export async function resolveMusicTextChannel(
  guild: Guild,
  fallback?: TextBasedChannel,
): Promise<TextBasedChannel | undefined> {
  const configuredId = getGuildMusicChannel(guild.id);
  if (configuredId) {
    const channel = await guild.channels.fetch(configuredId).catch(() => null);
    const me = guild.members.me ?? await guild.members.fetchMe();
    if (
      channel &&
      channel.type === ChannelType.GuildText &&
      channel.permissionsFor(me)?.has([
        PermissionsBitField.Flags.ViewChannel,
        PermissionsBitField.Flags.SendMessages,
      ])
    ) {
      return channel;
    }
  }
  return fallback;
}

export async function requireMusicChannel(guild: Guild): Promise<TextBasedChannel> {
  const configuredId = getGuildMusicChannel(guild.id);
  if (!configuredId) {
    throw new Error("กรุณาตั้งค่าห้องแจ้งเตือนเพลงก่อนสั่งเล่นเพลงจากหน้าเว็บ");
  }
  const channel = await guild.channels.fetch(configuredId).catch(() => null);
  const me = guild.members.me ?? await guild.members.fetchMe();
  if (
    !channel ||
    channel.type !== ChannelType.GuildText ||
    !channel.permissionsFor(me)?.has([
      PermissionsBitField.Flags.ViewChannel,
      PermissionsBitField.Flags.SendMessages,
    ])
  ) {
    throw new Error("ห้องแจ้งเตือนเพลงที่ตั้งไว้ใช้งานไม่ได้ กรุณาตั้งค่าห้องแจ้งเตือนเพลงใหม่");
  }
  return channel;
}
const joining = new Set<string>();
export async function joinMemberVoice(guild: Guild, userId: string, transcript?: TextBasedChannel) {
  if (joining.has(guild.id)) throw new Error("กำลังเข้าห้องเสียง กรุณารอสักครู่");
  joining.add(guild.id);
  try {
    const member = await guild.members.fetch({ user: userId, force: true });
    const channel = member.voice.channel;
    if (!channel || channel.type !== ChannelType.GuildVoice) throw new Error("คุณต้องอยู่ในห้องเสียงปกติก่อน");
    const me = guild.members.me ?? await guild.members.fetchMe();
    if (!channel.permissionsFor(me)?.has([PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.Connect, PermissionsBitField.Flags.Speak]))
      throw new Error("บอทไม่มีสิทธิ์ Connect/Speak ในห้องนี้");
    const current = activeVoiceSessions.get(guild.id);
    if (current) {
      if (current.mode === "music") {
        throw new Error("ตอนนี้นาโอะอยู่ในโหมดเล่นเพลง กรุณาใช้ /leave ก่อนเพื่อกลับโหมดคุยเสียง");
      }
      if (current.voiceChannel.id === channel.id) return current;
      throw new Error("บอทอยู่ในห้องอื่นแล้ว กรุณาออกจากห้องเดิมก่อน");
    }
    const session = new VoiceSession(channel, transcript, "ai");
    try { await session.start(); activeVoiceSessions.set(guild.id, session); return session; }
    catch (error) { session.destroy(); throw error; }
  } finally { joining.delete(guild.id); }
}

export async function ensureMusicSession(guild: Guild, userId: string, textChannel?: TextBasedChannel) {
  if (joining.has(guild.id)) throw new Error("กำลังเข้าห้องเสียง กรุณารอสักครู่");
  joining.add(guild.id);
  try {
    const member = await guild.members.fetch({ user: userId, force: true });
    const channel = member.voice.channel;
    if (!channel || channel.type !== ChannelType.GuildVoice) {
      throw new Error("คุณต้องอยู่ในห้องเสียงปกติก่อน");
    }
    const me = guild.members.me ?? await guild.members.fetchMe();
    if (!channel.permissionsFor(me)?.has([
      PermissionsBitField.Flags.ViewChannel,
      PermissionsBitField.Flags.Connect,
      PermissionsBitField.Flags.Speak,
    ])) {
      throw new Error("บอทไม่มีสิทธิ์ Connect/Speak ในห้องนี้");
    }
    const current = activeVoiceSessions.get(guild.id);
    if (current) {
      if (current.voiceChannel.id !== channel.id) {
        throw new Error(`บอทอยู่ในห้อง **${current.voiceChannel.name}** แล้ว กรุณาใช้ /leave ก่อน`);
      }
      const switched = current.mode !== "music";
      current.switchToMusicMode(textChannel);
      current.setMusicTextChannel(textChannel);
      return { session: current, switchedFromAi: switched };
    }
    const session = new VoiceSession(channel, textChannel, "music");
    try {
      await session.start();
      activeVoiceSessions.set(guild.id, session);
      return { session, switchedFromAi: false };
    } catch (error) {
      session.destroy();
      throw error;
    }
  } finally {
    joining.delete(guild.id);
  }
}

export async function playYoutubeInGuild(
  guild: Guild,
  userId: string,
  userName: string,
  query: string,
  textChannel?: TextBasedChannel,
  options?: { requireConfiguredChannel?: boolean },
) {
  const targetChannel = options?.requireConfiguredChannel
    ? await requireMusicChannel(guild)
    : await resolveMusicTextChannel(guild, textChannel);
  const tracks = await resolveYoutube(query, { id: userId, name: userName });
  const { session, switchedFromAi } = await ensureMusicSession(guild, userId, targetChannel);
  const enqueueResult = session.musicPlayer!.enqueue(tracks);
  return {
    tracks,
    startedNow: enqueueResult.startedNow,
    position: enqueueResult.position,
    switchedFromAi,
    channelName: session.voiceChannel.name,
    musicChannelId: targetChannel?.id ?? null,
    music: session.musicPlayer!.getSnapshot(),
  };
}

export async function playMp3InGuild(
  guild: Guild,
  userId: string,
  userName: string,
  trackId: string,
  textChannel?: TextBasedChannel,
  options?: { requireConfiguredChannel?: boolean },
) {
  const targetChannel = options?.requireConfiguredChannel
    ? await requireMusicChannel(guild)
    : await resolveMusicTextChannel(guild, textChannel);
  const stored = musicStore.getTrack(guild.id, trackId);
  if (!stored) {
    throw new Error("ไม่พบไฟล์ MP3 นี้ในคลังเพลงของเซิร์ฟเวอร์");
  }
  const { session, switchedFromAi } = await ensureMusicSession(guild, userId, targetChannel);
  const track: MusicTrack = {
    id: randomUUID(),
    source: "mp3",
    title: stored.title,
    filePath: stored.filePath,
    trackId: stored.id,
    durationSec: stored.durationSec,
    requestedBy: { id: userId, name: userName },
  };
  const enqueueResult = session.musicPlayer!.enqueue([track]);
  return {
    track,
    startedNow: enqueueResult.startedNow,
    position: enqueueResult.position,
    switchedFromAi,
    channelName: session.voiceChannel.name,
    musicChannelId: targetChannel?.id ?? null,
    music: session.musicPlayer!.getSnapshot(),
  };
}

export function skipGuildMusic(guildId: string) {
  const session = activeVoiceSessions.get(guildId);
  if (!session || session.mode !== "music" || !session.musicPlayer) return null;
  return session.musicPlayer.skip();
}

export function pauseGuildMusic(guildId: string): boolean {
  const session = activeVoiceSessions.get(guildId);
  if (!session || session.mode !== "music" || !session.musicPlayer) return false;
  return session.musicPlayer.pause();
}

export function resumeGuildMusic(guildId: string): boolean {
  const session = activeVoiceSessions.get(guildId);
  if (!session || session.mode !== "music" || !session.musicPlayer) return false;
  return session.musicPlayer.resume();
}

export function setGuildMusicRepeat(guildId: string, mode: RepeatMode): RepeatMode | null {
  const session = activeVoiceSessions.get(guildId);
  if (!session || session.mode !== "music" || !session.musicPlayer) return null;
  return session.musicPlayer.setRepeatMode(mode);
}

export function getGuildMusicState(guildId: string): MusicQueueSnapshot | null {
  const session = activeVoiceSessions.get(guildId);
  if (!session || session.mode !== "music" || !session.musicPlayer) return null;
  return session.musicPlayer.getSnapshot();
}

export function leaveGuildVoice(guildId: string) { activeVoiceSessions.get(guildId)?.destroy(); }
export function stopGuildVoice(guildId: string) { activeVoiceSessions.get(guildId)?.interrupt(); }

import { VoiceState } from "discord.js";
import { activeVoiceSessions } from "../../voice/session.js";

export function handleVoiceStateUpdate(oldState: VoiceState, newState: VoiceState) {
  const guildId = oldState.guild.id || newState.guild.id;
  const session = activeVoiceSessions.get(guildId);
  if (!session) return;

  // If change happened in the bot's current voice channel
  const channelId = session.voiceChannel.id;
  if (oldState.channelId === channelId || newState.channelId === channelId) {
    session.checkEmptyChannel();
  }
}

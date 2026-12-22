export interface MemoryContext {
  scope: string;
  userId: string;
  displayName: string;
  channelKey: string;
  sourceId: string;
  sourceText: string;
  model: string;
  generation?: number;
}

export function conversationKey(guildId: string | null | undefined, channelId: string, userId: string): string {
  return guildId ? `${guildId}:${channelId}` : `dm:${userId}`;
}

export function memoryContext(input: {
  guildId?: string | null; channelId: string; userId: string; userName: string; text: string;
}, model: string, sourceId: string): MemoryContext {
  const context: MemoryContext = {
    scope: input.guildId ? `guild:${input.guildId}` : `dm:${input.userId}`,
    userId: input.userId, displayName: input.userName,
    channelKey: conversationKey(input.guildId, input.channelId, input.userId),
    sourceId, sourceText: input.text, model,
  };
  context.generation = getProfile(context).generation;
  return context;
}

export function discordDisplayName(user: { displayName?: string; username: string }, member?: unknown): string {
  const guildMember = member as { displayName?: string; nick?: string | null } | null;
  return guildMember?.displayName || guildMember?.nick || user.displayName || user.username;
}
import { getProfile } from "./store.js";

import { GuildMember, Guild } from "discord.js";
import { config } from "../config.js";

const allowedGuilds = config.ALLOWED_GUILD_IDS
  .split(",")
  .map((g) => g.trim())
  .filter(Boolean);

export function isGuildAllowed(guild: Guild | null): boolean {
  if (!guild) return true; // Direct messages
  if (allowedGuilds.length === 0) return true; // If empty, all guilds allowed
  return allowedGuilds.includes(guild.id);
}

export function isAdmin(member: GuildMember | null): boolean {
  if (!member) return false;
  // If user has Administrator permission
  if (member.permissions.has("Administrator")) return true;
  // If specific ADMIN_ROLE_ID is set
  if (config.ADMIN_ROLE_ID && member.roles.cache.has(config.ADMIN_ROLE_ID)) return true;
  return false;
}

// User cooldown tracker
const userCooldowns: Map<string, number> = new Map();

export function checkCooldown(userId: string, cooldownSec: number = 2): boolean {
  const now = Date.now();
  const lastTime = userCooldowns.get(userId) || 0;
  if (now - lastTime < cooldownSec * 1000) {
    return false; // In cooldown
  }
  userCooldowns.set(userId, now);
  return true;
}

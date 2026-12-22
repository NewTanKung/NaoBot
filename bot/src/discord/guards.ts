import { GuildMember, Guild, PermissionsBitField } from "discord.js";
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

export function isAdmin(member: GuildMember | { permissions: string; roles: string[] } | null): boolean {
  if (!member) return false;
  // If user has Administrator permission
  const permissions = typeof member.permissions === "string"
    ? new PermissionsBitField(BigInt(member.permissions))
    : member.permissions;
  if (permissions.has("Administrator")) return true;
  // If specific ADMIN_ROLE_ID is set
  if (config.ADMIN_ROLE_ID) {
    const hasRole = Array.isArray(member.roles)
      ? member.roles.includes(config.ADMIN_ROLE_ID)
      : member.roles.cache.has(config.ADMIN_ROLE_ID);
    if (hasRole) return true;
  }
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

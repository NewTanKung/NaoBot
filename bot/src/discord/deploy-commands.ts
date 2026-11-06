import { REST, Routes } from "discord.js";
import { config } from "../config.js";
import { commands } from "./commands/index.js";

export async function deployCommands() {
  if (!config.DISCORD_TOKEN || !config.DISCORD_CLIENT_ID) {
    console.error("[DeployCommands] DISCORD_TOKEN or DISCORD_CLIENT_ID is missing.");
    return;
  }

  const rest = new REST({ version: "10" }).setToken(config.DISCORD_TOKEN);
  const body = commands.map((c) => c.data.toJSON());

  console.log(`[DeployCommands] Registering ${body.length} slash commands...`);

  try {
    // 1. Global deployment (for DMs and all servers)
    await rest.put(Routes.applicationCommands(config.DISCORD_CLIENT_ID), { body });
    console.log(`[DeployCommands] Successfully registered commands globally.`);

    // 2. Instant deployment to all current guilds (bypasses 1-hour global cache)
    try {
      const guilds: any = await rest.get(Routes.userGuilds());
      if (Array.isArray(guilds)) {
        for (const guild of guilds) {
          try {
            await rest.put(
              Routes.applicationGuildCommands(config.DISCORD_CLIENT_ID, guild.id),
              { body }
            );
            console.log(`[DeployCommands] Instantly synced commands to server: "${guild.name}" (${guild.id})`);
          } catch (err: any) {
            console.warn(`[DeployCommands] Could not sync to guild ${guild.id}:`, err.message);
          }
        }
      }
    } catch (err: any) {
      console.warn("[DeployCommands] Could not fetch bot guilds for instant sync:", err.message);
    }
  } catch (error) {
    console.error("[DeployCommands] Failed to register slash commands:", error);
  }
}

// Run standalone if called directly
if (import.meta.url.endsWith(process.argv[1]?.replace(/\\/g, "/") || "")) {
  deployCommands().then(() => process.exit(0));
}

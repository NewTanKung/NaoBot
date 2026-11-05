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
    // If ALLOWED_GUILD_IDS is provided, register directly to guild for instant testing (no 1-hour global cache)
    const allowed = config.ALLOWED_GUILD_IDS.split(",").map((s) => s.trim()).filter(Boolean);
    if (allowed.length > 0) {
      for (const guildId of allowed) {
        await rest.put(
          Routes.applicationGuildCommands(config.DISCORD_CLIENT_ID, guildId),
          { body }
        );
        console.log(`[DeployCommands] Successfully registered commands to guild ${guildId}`);
      }
    } else {
      // Global deployment
      await rest.put(Routes.applicationCommands(config.DISCORD_CLIENT_ID), { body });
      console.log(`[DeployCommands] Successfully registered commands globally.`);
    }
  } catch (error) {
    console.error("[DeployCommands] Failed to register slash commands:", error);
  }
}

// Run standalone if called directly
if (import.meta.url.endsWith(process.argv[1]?.replace(/\\/g, "/") || "")) {
  deployCommands().then(() => process.exit(0));
}

import { Client, GatewayIntentBits, Partials, Events } from "discord.js";
import { config } from "../config.js";
import { handleInteractionCreate } from "./events/interactionCreate.js";
import { handleMessageCreate } from "./events/messageCreate.js";
import { handleVoiceStateUpdate } from "./events/voiceStateUpdate.js";
import { deployCommands } from "./deploy-commands.js";

export function createDiscordClient(includeMessageContent: boolean = true): Client {
  const intents = [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.GuildVoiceStates,
    GatewayIntentBits.DirectMessages,
  ];

  if (includeMessageContent) {
    intents.push(GatewayIntentBits.MessageContent);
  }

  const client = new Client({
    intents,
    partials: [Partials.Channel, Partials.Message],
  });

  client.once(Events.ClientReady, async (readyClient) => {
    console.log(`[Discord] Logged in as ${readyClient.user.tag}!`);
    console.log(`[Discord] Bot ID: ${readyClient.user.id}`);
    
    // Deploy slash commands on startup
    await deployCommands();
  });

  client.on(Events.InteractionCreate, handleInteractionCreate);
  client.on(Events.MessageCreate, (message) => handleMessageCreate(message, client));
  client.on(Events.VoiceStateUpdate, handleVoiceStateUpdate);

  return client;
}

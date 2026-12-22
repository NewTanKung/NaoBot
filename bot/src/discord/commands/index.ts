import { Collection, ChatInputCommandInteraction, AutocompleteInteraction } from "discord.js";
import { joinCommand } from "./join.js";
import { leaveCommand } from "./leave.js";
import { stopCommand } from "./stop.js";
import { sayCommand } from "./say.js";
import { askCommand } from "./ask.js";
import { resetCommand } from "./reset.js";
import { memoryCommand } from "./memory.js";
import { voiceCommand } from "./voice.js";
import { modelCommand } from "./model.js";
import { searchCommand } from "./search.js";
import { chatChannelCommand } from "./chat-channel.js";
import { mcpCommand } from "./mcp.js";
import { thinkCommand } from "./think.js";
import { playCommand } from "./play.js";
import { musicChannelCommand } from "./music-channel.js";
import { skipCommand, pauseCommand, resumeCommand, repeatCommand, queueCommand } from "./music-controls.js";

export interface Command {
  data: {
    name: string;
    toJSON(): any;
  };
  execute(interaction: ChatInputCommandInteraction): Promise<void>;
  autocomplete?(interaction: AutocompleteInteraction): Promise<void>;
}

export const commands = new Collection<string, Command>();

const commandList: Command[] = [
  joinCommand,
  leaveCommand,
  stopCommand,
  sayCommand,
  askCommand,
  resetCommand,
  memoryCommand,
  voiceCommand,
  modelCommand,
  searchCommand,
  chatChannelCommand,
  musicChannelCommand,
  mcpCommand,
  thinkCommand,
  playCommand,
  skipCommand,
  pauseCommand,
  resumeCommand,
  repeatCommand,
  queueCommand,
];

for (const cmd of commandList) {
  commands.set(cmd.data.name, cmd);
}

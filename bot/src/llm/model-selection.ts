import { config } from "../config.js";
import { getGuildSettings } from "../memory/history.js";
import { getModelCapabilities } from "./ollama.js";

export interface ModelSelectionInput {
  guildId?: string;
  modelOverride?: string;
  hasImages: boolean;
  signal?: AbortSignal;
}

// Resolve each turn so Discord changes take effect without restarting a session.
export async function resolveTurnModel(input: ModelSelectionInput): Promise<string> {
  const selected = input.modelOverride
    || (input.guildId ? getGuildSettings(input.guildId)?.model : undefined)
    || config.OLLAMA_MODEL;
  if (!input.hasImages || input.modelOverride) return selected;
  const capabilities = await getModelCapabilities(selected, input.signal);
  return capabilities.includes("vision") ? selected : config.VISION_MODEL;
}

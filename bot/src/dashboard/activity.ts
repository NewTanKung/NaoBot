import { randomUUID } from "node:crypto";
import type { TurnState } from "../llm/turn-state.js";

export interface Activity {
  id: string;
  guildId?: string;
  phase: string;
  startedAt: number;
  updatedAt: number;
  tool?: string;
}
const turns = new Map<string, Activity>();
let lastBusyAt = Date.now();
const terminalPhases = new Set(["done", "error", "cancelled"]);
const phases = new Set([
  "preparing",
  "loading",
  "thinking",
  "summarizing",
  "searching",
  "tool",
  "answering",
  "done",
  "error",
  "cancelled",
]);
export function startActivity(guildId?: string): string {
  const id = randomUUID();
  const now = Date.now();
  lastBusyAt = now;
  turns.set(id, {
    id,
    guildId,
    phase: "preparing",
    startedAt: now,
    updatedAt: now,
  });
  for (const [key, turn] of turns)
    if (turn.updatedAt < now - 600_000) turns.delete(key);
  while (turns.size > 200) turns.delete(turns.keys().next().value!);
  return id;
}
export function updateActivity(
  id: string,
  state: TurnState | { phase: "done" | "error" | "cancelled" },
) {
  const turn = turns.get(id);
  if (turn && phases.has(state.phase)) {
    const now = Date.now();
    lastBusyAt = now;
    turn.phase = state.phase;
    turn.updatedAt = now;
    // Never publish notices, error text, arguments, sources, or tool output.
    turn.tool =
      state.phase === "tool" &&
      "detail" in state &&
      /^[\w-]{1,100}$/.test(state.detail ?? "")
        ? state.detail
        : undefined;
  }
}
export function getActiveTurnCount(): number {
  let count = 0;
  for (const turn of turns.values()) {
    if (!terminalPhases.has(turn.phase)) count++;
  }
  return count;
}
export function getLastActivityTimestamp(): number {
  return lastBusyAt;
}
export function listActivity(guildIds: string[], owner: boolean) {
  // DM activity remains private even to the bot owner.
  return [...turns.values()]
    .filter(
      (turn) => turn.guildId && (owner || guildIds.includes(turn.guildId)),
    )
    .reverse();
}

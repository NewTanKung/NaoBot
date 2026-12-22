import { db } from "./db.js";
import type { MemoryContext } from "./context.js";

export function getThinkPreference(context: MemoryContext): boolean {
  const row = db.prepare("SELECT think_enabled FROM turn_preferences WHERE scope = ? AND user_id = ?")
    .get(context.scope, context.userId) as { think_enabled: number } | undefined;
  return row?.think_enabled === 1;
}

export function setThinkPreference(context: MemoryContext, enabled: boolean): void {
  db.prepare(`INSERT INTO turn_preferences (scope,user_id,think_enabled,updated_at) VALUES (?,?,?,?)
    ON CONFLICT(scope,user_id) DO UPDATE SET think_enabled=excluded.think_enabled,updated_at=excluded.updated_at`)
    .run(context.scope, context.userId, enabled ? 1 : 0, Date.now());
}

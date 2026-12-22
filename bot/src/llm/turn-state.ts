export type TurnPhase = "preparing" | "loading" | "thinking" | "summarizing" | "searching" | "tool" | "answering";

export interface TurnState {
  phase: TurnPhase;
  detail?: string;
  notice?: string;
}

export type StateListener = (state: TurnState) => Promise<void>;

/** A failed UI update must never retry generation or a tool with side effects. */
export async function reportState(listener: StateListener | undefined, state: TurnState): Promise<void> {
  try { await listener?.(state); }
  catch (error) { console.warn("[TurnState] Status update failed:", error); }
}

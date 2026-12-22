/** Carries completion metadata only: never log or expose the model's private trace. */
export class ThinkingIncompleteError extends Error {
  constructor(readonly doneReason?: string, readonly evalCount?: number) {
    super("โมเดลจบช่วงคิดก่อนส่งคำตอบ");
    this.name = "ThinkingIncompleteError";
  }
}

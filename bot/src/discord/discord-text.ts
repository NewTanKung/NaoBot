import type { ChatInputCommandInteraction, Message, TextBasedChannel } from "discord.js";
import type { TurnState } from "../llm/turn-state.js";

const UPDATE_MS = 1500;
const PAGE_SIZE = 1800;
const labels = {
  preparing: "⏳ กำลังเตรียมคำตอบ", loading: "⏳ กำลังรอโมเดล",
  thinking: "🧠 กำลังคิด", searching: "🔎 กำลังค้นข้อมูล",
  summarizing: "📝 กำลังสรุปคำตอบ",
  tool: "🛠️ กำลังใช้เครื่องมือ", answering: "✍️ กำลังตอบ",
  done: "✅ เสร็จแล้ว", error: "❌ เกิดข้อผิดพลาด", cancelled: "⏹️ หยุดแล้ว",
};

function pages(text: string): string[] {
  const result: string[] = [];
  while (text.length > PAGE_SIZE) {
    const size = /[\uD800-\uDBFF]/.test(text[PAGE_SIZE - 1]) ? PAGE_SIZE - 1 : PAGE_SIZE;
    result.push(text.slice(0, size));
    text = text.slice(size);
  }
  result.push(text);
  return result;
}

/** One editable reply per turn; only long answers create continuation messages. */
export class StreamingMessageUpdater {
  private messages: Array<{ edit(options: any): Promise<unknown> }> = [];
  private rendered: string[] = [];
  private buffer = "";
  private state: keyof typeof labels = "preparing";
  private detail = "";
  private notice = "";
  private startedAt = Date.now();
  private lastEditTime = 0;
  private timer?: NodeJS.Timeout;
  private ended = false;
  private queue: Promise<void> = Promise.resolve();

  constructor(private channel?: TextBasedChannel | null, private replyTo?: Message,
    private interaction?: ChatInputCommandInteraction) {}

  static forInteraction(interaction: ChatInputCommandInteraction): StreamingMessageUpdater {
    return new StreamingMessageUpdater(interaction.channel, undefined, interaction);
  }

  async start(): Promise<void> {
    if (this.timer || this.ended) return;
    await this.flush();
    if (this.ended) return;
    this.timer = setInterval(() => { void this.flush().catch(() => {}); }, UPDATE_MS);
    this.timer.unref();
  }

  async setState(state: TurnState): Promise<void> {
    if (this.ended) return;
    this.state = state.phase;
    this.detail = state.detail ?? "";
    if (state.notice) this.notice = state.notice;
    if (Date.now() - this.lastEditTime >= UPDATE_MS) await this.flush();
  }

  async append(chunk: string): Promise<void> {
    if (this.ended) return;
    this.buffer += chunk;
    this.state = "answering";
    this.detail = "";
    if (!this.messages.length || Date.now() - this.lastEditTime >= UPDATE_MS) await this.flush();
  }

  private async create(content: string, first: boolean): Promise<{ edit(options: any): Promise<unknown> }> {
    const options = { content, allowedMentions: { parse: [] as const, repliedUser: false } };
    if (first && this.interaction) {
      await this.interaction.editReply(options);
      return { edit: options => this.interaction!.editReply(options) };
    }
    if (first && this.replyTo) {
      try { return await this.replyTo.reply(options); } catch (error) {
        if (!this.channel || !("send" in this.channel)) throw error;
      }
    }
    if (this.channel && "send" in this.channel) return (this.channel as any).send(options);
    if (this.interaction) return this.interaction.followUp(options);
    throw new Error("ไม่สามารถส่งคำตอบในช่องนี้ได้");
  }

  private flush(): Promise<void> {
    const operation = this.queue.then(async () => {
      const elapsed = Math.floor((Date.now() - this.startedAt) / 1000);
      const detail = this.detail.replace(/[`\r\n]/g, "").slice(0, 65);
      const status = `${labels[this.state]}${detail ? `: ${detail}` : ""} · ${elapsed} วินาที`;
      const footer = `\n\n-# ${status}${this.notice ? `\n-# ${this.notice}` : ""}`.slice(0, 190);
      const parts = pages(this.buffer);
      for (let i = 0; i < parts.length; i++) {
        const content = parts[i] + (i === parts.length - 1 ? footer : "");
        if (this.rendered[i] === content) continue;
        if (this.messages[i]) await this.messages[i].edit({ content, allowedMentions: { parse: [], repliedUser: false } });
        else this.messages[i] = await this.create(content, i === 0);
        this.rendered[i] = content;
      }
      this.lastEditTime = Date.now();
    });
    this.queue = operation.catch(error => { console.warn("[DiscordText] Message update failed:", error); });
    return operation;
  }

  private async end(state: "done" | "error" | "cancelled"): Promise<void> {
    if (this.ended) return;
    this.ended = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    this.state = state;
    this.detail = "";
    if (!this.buffer.trim() && state === "done") this.buffer = "โมเดลไม่ได้ส่งข้อความตอบกลับค่ะ";
    await this.flush();
  }

  async finish(): Promise<void> { await this.end("done"); }
  async cancel(): Promise<void> { await this.end("cancelled"); }
  async fail(error: unknown): Promise<void> {
    if (this.ended) return;
    const reason = error instanceof Error ? error.message : String(error);
    this.buffer += `${this.buffer ? "\n\n" : ""}เกิดข้อผิดพลาด: ${reason.slice(0, 300)}`;
    await this.end("error");
  }
}

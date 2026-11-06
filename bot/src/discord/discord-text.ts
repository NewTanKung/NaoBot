import { Message, TextBasedChannel } from "discord.js";

export class StreamingMessageUpdater {
  private channel: any;
  private replyTo?: Message;
  private currentMessage?: Message;
  private buffer: string = "";
  private lastEditTime: number = 0;
  private updateTimer?: NodeJS.Timeout;
  private isEnded: boolean = false;

  constructor(channel: TextBasedChannel, replyTo?: Message) {
    this.channel = channel;
    this.replyTo = replyTo;
  }

  async append(chunk: string) {
    this.buffer += chunk;
    const now = Date.now();

    // If initial message hasn't been sent yet
    if (!this.currentMessage && this.buffer.trim().length > 0) {
      if (this.replyTo && typeof this.replyTo.reply === "function") {
        try {
          this.currentMessage = await this.replyTo.reply({
            content: this.buffer.slice(0, 1950) + " ▌",
            allowedMentions: { repliedUser: false },
          });
        } catch {
          if (typeof this.channel.send === "function") {
            this.currentMessage = await this.channel.send({
              content: this.buffer.slice(0, 1950) + " ▌",
              allowedMentions: { parse: [] },
            });
          }
        }
      } else if (typeof this.channel.send === "function") {
        this.currentMessage = await this.channel.send({
          content: this.buffer.slice(0, 1950) + " ▌",
          allowedMentions: { parse: [] },
        });
      }
      this.lastEditTime = now;
      return;
    }

    // Schedule throttled edit every 1000ms
    if (!this.updateTimer && this.currentMessage && now - this.lastEditTime >= 1000) {
      await this.editCurrent();
    } else if (!this.updateTimer) {
      this.updateTimer = setTimeout(async () => {
        this.updateTimer = undefined;
        await this.editCurrent();
      }, 1000 - (now - this.lastEditTime));
    }
  }

  private async editCurrent() {
    if (!this.currentMessage || this.isEnded) return;
    this.lastEditTime = Date.now();

    // Discord message limit is 2000 characters
    if (this.buffer.length <= 1950) {
      try {
        await this.currentMessage.edit({
          content: this.buffer + " ▌",
          allowedMentions: { parse: [] },
        });
      } catch {}
    } else {
      // If message exceeds 1950 characters, finalize current message and spawn continuation
      const firstPart = this.buffer.slice(0, 1950);
      this.buffer = this.buffer.slice(1950);
      try {
        await this.currentMessage.edit({
          content: firstPart,
          allowedMentions: { parse: [] },
        });
      } catch {}
      if (typeof this.channel.send === "function") {
        this.currentMessage = await this.channel.send({
          content: this.buffer + " ▌",
          allowedMentions: { parse: [] },
        });
      }
    }
  }

  async finish() {
    this.isEnded = true;
    if (this.updateTimer) {
      clearTimeout(this.updateTimer);
      this.updateTimer = undefined;
    }

    // Strip unwanted prefixes and trailing monologue/aside parentheses
    const cleaned = this.buffer
      .replace(/^(?:(?:นาโอ|นาโอะ|Nao|\*\*นาโอ\*\*|\*\*นาโอะ\*\*)\s*[:：\-]\s*|(?:หึ|ฮึ)[~!~… ]+\s*)/i, "")
      .replace(/\n+\s*[\(（][^\)）]+[\)）]\s*$/g, "")
      .replace(/\s*[\(（][^\)）]{10,}[\)）]\s*$/g, "")
      .trim();
    const finalContent = (cleaned || this.buffer).slice(0, 2000) || "...";

    if (this.currentMessage) {
      try {
        await this.currentMessage.edit({
          content: finalContent,
          allowedMentions: { parse: [] },
        });
      } catch {}
    } else if (finalContent.length > 0) {
      if (this.replyTo && typeof this.replyTo.reply === "function") {
        try {
          await this.replyTo.reply({
            content: finalContent,
            allowedMentions: { repliedUser: false },
          });
        } catch {
          if (typeof this.channel.send === "function") {
            await this.channel.send({
              content: finalContent,
              allowedMentions: { parse: [] },
            });
          }
        }
      } else if (typeof this.channel.send === "function") {
        await this.channel.send({
          content: finalContent,
          allowedMentions: { parse: [] },
        });
      }
    }
  }
}

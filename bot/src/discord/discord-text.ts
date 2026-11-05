import { Message, TextBasedChannel } from "discord.js";

export class StreamingMessageUpdater {
  private channel: any;
  private currentMessage?: Message;
  private buffer: string = "";
  private lastEditTime: number = 0;
  private updateTimer?: NodeJS.Timeout;
  private isEnded: boolean = false;

  constructor(channel: TextBasedChannel) {
    this.channel = channel;
  }

  async append(chunk: string) {
    this.buffer += chunk;
    const now = Date.now();

    // If initial message hasn't been sent yet
    if (!this.currentMessage && this.buffer.trim().length > 0) {
      if (typeof this.channel.send === "function") {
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

    if (this.currentMessage) {
      try {
        await this.currentMessage.edit({
          content: this.buffer.slice(0, 2000) || "...",
          allowedMentions: { parse: [] },
        });
      } catch {}
    } else if (this.buffer.trim().length > 0 && typeof this.channel.send === "function") {
      await this.channel.send({
        content: this.buffer.slice(0, 2000),
        allowedMentions: { parse: [] },
      });
    }
  }
}

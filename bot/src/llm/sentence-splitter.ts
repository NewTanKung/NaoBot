export class SentenceSplitter {
  private buffer: string = "";
  private isFirstSentence: boolean = true;

  push(chunk: string): string[] {
    this.buffer += chunk;
    const sentences: string[] = [];

    while (this.buffer.length > 0) {
      const sentence = this.extractNextSentence();
      if (!sentence) {
        break;
      }
      sentences.push(sentence);
      this.isFirstSentence = false;
    }

    return sentences;
  }

  flush(): string[] {
    const trimmed = this.buffer.trim();
    this.buffer = "";
    this.isFirstSentence = true;
    if (trimmed.length > 0) {
      return [trimmed];
    }
    return [];
  }

  private extractNextSentence(): string | null {
    const minThaiLen = this.isFirstSentence ? 15 : 25;
    const maxLen = 120;

    // 1. Check for explicit sentence terminators (. ! ? \n)
    for (let i = 0; i < this.buffer.length; i++) {
      const char = this.buffer[i];
      if (char === "\n" || char === "!" || char === "?" || (char === "." && (i + 1 === this.buffer.length || this.buffer[i + 1] === " "))) {
        // Any sentence with at least 3 characters ending in punctuation
        if (i >= 3) {
          const sentence = this.buffer.slice(0, i + 1).trim();
          this.buffer = this.buffer.slice(i + 1);
          if (sentence.length > 0) return sentence;
        }
      }
    }

    // 2. For Thai without punctuation: check for whitespace separation after accumulating minThaiLen
    if (this.buffer.length >= minThaiLen) {
      for (let i = minThaiLen; i < this.buffer.length; i++) {
        if (this.buffer[i] === " " || this.buffer[i] === "\t") {
          const sentence = this.buffer.slice(0, i).trim();
          this.buffer = this.buffer.slice(i + 1);
          if (sentence.length > 0) return sentence;
        }
      }
    }

    // 3. Fallback: if buffer is longer than maxLen, force split at last whitespace
    if (this.buffer.length >= maxLen) {
      const lastSpace = this.buffer.lastIndexOf(" ", maxLen);
      const splitIdx = lastSpace > minThaiLen ? lastSpace : maxLen;
      const sentence = this.buffer.slice(0, splitIdx).trim();
      this.buffer = this.buffer.slice(splitIdx);
      if (sentence.length > 0) return sentence;
    }

    return null;
  }
}

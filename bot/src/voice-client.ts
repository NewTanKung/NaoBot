import { config } from "./config.js";
import { Readable } from "node:stream";

export interface STTResponse {
  text: string;
  language: string;
  duration_sec: number;
}

export interface VoiceListResponse {
  voxcpm2: string[];
  piper: string[];
}

export function resolveVoiceBaseUrl(): string {
  const router = config.SWARM_ROUTER_URL?.trim();
  if (router) {
    return `${router.replace(/\/+$/, "")}/voice`;
  }
  return config.VOICE_SERVICE_URL;
}

export class VoiceServiceClient {
  private baseUrl: string;

  constructor(baseUrl?: string) {
    this.baseUrl = baseUrl || resolveVoiceBaseUrl();
  }

  async checkHealth(): Promise<boolean> {
    try {
      const res = await fetch(`${this.baseUrl}/health`, { method: "GET", signal: AbortSignal.timeout(5000) });
      return res.ok;
    } catch {
      return false;
    }
  }

  async transcribe(pcm16kBuffer: Buffer, language: string = "th", signal?: AbortSignal): Promise<STTResponse> {
    const res = await fetch(`${this.baseUrl}/stt?lang=${encodeURIComponent(language)}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/octet-stream",
      },
      body: pcm16kBuffer,
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(120_000)]) : AbortSignal.timeout(120_000),
    });

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`Voice-service STT failed (${res.status}): ${errText}`);
    }

    return (await res.json()) as STTResponse;
  }

  async synthesize(
    text: string,
    options: { engine?: string; voice?: string; signal?: AbortSignal } = {}
  ): Promise<Readable> {
    const res = await fetch(`${this.baseUrl}/tts`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        text,
        engine: options.engine || config.TTS_ENGINE,
        voice: options.voice || config.TTS_VOICE,
      }),
      signal: options.signal,
    });

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`Voice-service TTS failed (${res.status}): ${errText}`);
    }

    if (!res.body) {
      throw new Error("No response body received from voice-service TTS");
    }

    // Convert Web ReadableStream to Node.js Readable
    // @ts-ignore
    return Readable.fromWeb(res.body);
  }

  async listVoices(): Promise<VoiceListResponse> {
    try {
      const res = await fetch(`${this.baseUrl}/voices`, { method: "GET" });
      if (!res.ok) return { voxcpm2: [], piper: [] };
      const data = (await res.json()) as Partial<VoiceListResponse>;
      return {
        voxcpm2: Array.isArray(data.voxcpm2) ? data.voxcpm2 : [],
        piper: Array.isArray(data.piper) ? data.piper : [],
      };
    } catch {
      return { voxcpm2: [], piper: [] };
    }
  }
}

export const voiceServiceClient = new VoiceServiceClient();

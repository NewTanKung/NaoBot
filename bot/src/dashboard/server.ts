import Fastify from "fastify";
import cookie from "@fastify/cookie";
import staticFiles from "@fastify/static";
import rateLimit from "@fastify/rate-limit";
import { z, ZodError } from "zod";
import { existsSync } from "node:fs";
import path from "node:path";
import { timingSafeEqual, createHash } from "node:crypto";
import type { Client } from "discord.js";
import { ChannelType, PermissionsBitField } from "discord.js";
import { config } from "../config.js";
import { DashboardStore, hash, opaque, type Session } from "./store.js";
import { DashboardAuth, HttpError, snowflake } from "./auth.js";
import { DashboardFiles, projectRoot, RevisionConflict } from "./files.js";
import { listActivity } from "./activity.js";
import { globalToolRegistry } from "../llm/tools/registry.js";
import { globalMCPManager } from "../llm/mcp/client-manager.js";
import {
  getModelCapabilities,
  listInstalledModels,
  ollamaClient,
} from "../llm/ollama.js";
import { voiceServiceClient } from "../voice-client.js";
import { activeVoiceSessions } from "../voice/session.js";
import {
  selectGuildModel,
  setGuildVoice,
  setChatChannel,
  setMusicChannel,
  joinMemberVoice,
  leaveGuildVoice,
  stopGuildVoice,
  speakTextInGuild,
  playMp3InGuild,
  playYoutubeInGuild,
  skipGuildMusic,
  pauseGuildMusic,
  resumeGuildMusic,
  setGuildMusicRepeat,
} from "../services/bot-control.js";
import { musicStore, MAX_MP3_FILE_BYTES, MAX_UPLOAD_CHUNK_BYTES } from "../music/store.js";
import { getGuildSettings, setGuildSettings, clearChannelMessages } from "../memory/history.js";
import type { SystemControls } from "../services/system-control.js";
import { memoryContext } from "../memory/context.js";
import {
  getThinkPreference,
  setThinkPreference,
} from "../memory/turn-preferences.js";
import {
  listMemories,
  legacyMemories,
  getProfile,
  saveMemory,
  noteCandidate,
  editMemory,
  removeMemory,
  clearMemories,
  setAutoMemory,
  importLegacyMemory,
} from "../memory/store.js";

declare module "fastify" {
  interface FastifyRequest {
    dashboardSession?: Session;
  }
}
const bodyText = z.string().trim().min(1).max(500);
const identifier = z.coerce.number().int().positive();
const confirmation = z.object({ confirm: z.literal(true) }).strict();
const sessionCookie = "naobot_session",
  bindingCookie = "naobot_oauth";

export async function createDashboard(options: {
  client: () => Client | undefined;
  controls?: Pick<SystemControls, "getStatus" | "controlBot" | "controlVoice">;
  fetcher?: typeof fetch;
  root?: string;
  eventIntervalMs?: number;
}) {
  if (config.DASHBOARD_SESSION_SECRET.length < 32)
    throw new Error(
      "DASHBOARD_SESSION_SECRET must contain at least 32 characters",
    );
  const app = Fastify({
    logger: false,
    bodyLimit: 100_000,
    trustProxy: ["127.0.0.1", "::1"],
    requestTimeout: 30_000,
  });
  const store = new DashboardStore(config.DASHBOARD_SESSION_SECRET);
  const auth = new DashboardAuth(store, options.client, options.fetcher);
  const files = new DashboardFiles(options.root);
  const base = new URL(config.DASHBOARD_PUBLIC_URL).origin;
  const cookieOptions = {
    httpOnly: true,
    secure: base.startsWith("https:"),
    sameSite: "lax" as const,
    path: "/",
  };
  await app.register(cookie);
  await app.register(rateLimit, { max: 120, timeWindow: "1 minute" });
  app.addHook("onRequest", async (request) => {
    if (!config.DASHBOARD_BRIDGE_KEY) return;
    const supplied = request.headers["x-nao-bridge-key"];
    const digest = (text: string) => createHash("sha256").update(text).digest();
    if (
      typeof supplied !== "string" ||
      !timingSafeEqual(digest(supplied), digest(config.DASHBOARD_BRIDGE_KEY))
    ) {
      throw new HttpError(401, "คำขอไม่ได้มาจาก Dashboard Gateway");
    }
  });
  const botInvitePermissions = new PermissionsBitField([
    PermissionsBitField.Flags.ViewChannel,
    PermissionsBitField.Flags.SendMessages,
    PermissionsBitField.Flags.SendMessagesInThreads,
    PermissionsBitField.Flags.EmbedLinks,
    PermissionsBitField.Flags.AttachFiles,
    PermissionsBitField.Flags.ReadMessageHistory,
    PermissionsBitField.Flags.AddReactions,
    PermissionsBitField.Flags.Connect,
    PermissionsBitField.Flags.Speak,
  ]).bitfield.toString();
  const inviteUrl = config.DISCORD_CLIENT_ID
    ? `https://discord.com/oauth2/authorize?${new URLSearchParams({
        client_id: config.DISCORD_CLIENT_ID,
        permissions: botInvitePermissions,
        scope: "bot applications.commands",
      }).toString()}`
    : null;
  const publicConfig = () => ({
    loginReady: Boolean(config.DISCORD_CLIENT_SECRET),
    name: config.BOT_NAME,
    inviteUrl,
  });
  app.addHook("onSend", async (request, reply) => {
    reply
      .header("x-content-type-options", "nosniff")
      .header("referrer-policy", "no-referrer")
      .header(
        "content-security-policy",
        "default-src 'self'; img-src 'self' https://cdn.discordapp.com data:; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
      );
    if (request.url.startsWith("/api/") || request.url.startsWith("/auth/"))
      reply.header("cache-control", "no-store");
  });
  app.setErrorHandler((error: any, request, reply) => {
    const status =
      error instanceof ZodError
        ? 400
        : error instanceof RevisionConflict
          ? 409
          : (error.statusCode ?? 500);
    if (
      request.url.startsWith("/auth/discord/callback") &&
      request.headers.accept?.includes("text/html")
    ) {
      return reply.redirect("/?login=failed");
    }
    // Upstream errors can contain tokens, local paths, or tool output. Never reflect those.
    reply
      .code(status)
      .send({
        error:
          status === 400
            ? "ข้อมูลไม่ถูกต้อง"
            : error instanceof HttpError || error instanceof RevisionConflict
              ? error.message
              : status === 429
                ? "ส่งคำขอบ่อยเกินไป กรุณารอสักครู่"
                : "ไม่สามารถดำเนินการได้ กรุณาตรวจสถานะบริการแล้วลองใหม่",
      });
  });
  app.addHook("preHandler", async (request, reply) => {
    if (request.url === "/api/public") return;
    if (request.url.startsWith("/api/") || request.url === "/auth/logout") {
      const session = store.session(request.cookies[sessionCookie]);
      if (!session) throw new HttpError(401, "กรุณาเข้าสู่ระบบด้วย Discord");
      request.dashboardSession = session;
      if (request.method !== "GET") {
        if (
          request.headers.origin !== base ||
          request.headers["x-csrf-token"] !== session.csrf
        )
          throw new HttpError(403, "คำขอไม่ผ่านการตรวจสอบ CSRF");
      }
      // Admission is evaluated afresh; possession of an old cookie grants no guild permission.
      if (
        request.url !== "/auth/logout" &&
        !auth.owner(session) &&
        !(await auth.guilds(session)).length
      )
        throw new HttpError(
          403,
          "ต้องเป็นแอดมินเซิร์ฟเวอร์ที่บอทอยู่จึงเข้าใช้ได้",
        );
    }
  });
  app.get("/api/public", async () => publicConfig());
  app.get(
    "/auth/discord",
    { config: { rateLimit: { max: 15, timeWindow: "1 minute" } } },
    async (_request, reply) => {
      if (!config.DISCORD_CLIENT_SECRET)
        throw new HttpError(
          503,
          "ยังไม่ได้ตั้งค่า Discord OAuth กรุณาติดต่อเจ้าของบอท",
        );
      const binding = opaque(),
        state = store.createState(binding);
      reply.setCookie(bindingCookie, binding, {
        ...cookieOptions,
        maxAge: 600,
      });
      const url = new URL("https://discord.com/oauth2/authorize");
      url.search = new URLSearchParams({
        client_id: config.DISCORD_CLIENT_ID,
        redirect_uri: `${base}/auth/discord/callback`,
        response_type: "code",
        scope: "identify guilds",
        state: state.state,
        code_challenge: Buffer.from(hash(state.verifier), "hex").toString(
          "base64url",
        ),
        code_challenge_method: "S256",
      }).toString();
      return reply.redirect(url.toString());
    },
  );
  app.get("/auth/discord/callback", async (request, reply) => {
    const query = z
      .object({
        state: z.string().max(200),
        code: z.string().max(2000).optional(),
        error: z.string().optional(),
        iss: z.string().optional(),
      })
      .parse(request.query);
    const state = store.consumeState(
      query.state,
      request.cookies[bindingCookie] ?? "",
    );
    reply.clearCookie(bindingCookie, cookieOptions);
    if (!state || (query.iss && query.iss !== "https://discord.com"))
      throw new HttpError(
        400,
        "OAuth state ไม่ถูกต้องหรือหมดอายุ กรุณาเข้าสู่ระบบใหม่",
      );
    if (query.error || !query.code)
      throw new HttpError(401, "ยกเลิกการเข้าสู่ระบบแล้ว");
    const tokens = await auth.token({
      grant_type: "authorization_code",
      code: query.code,
      code_verifier: state.verifier,
      redirect_uri: `${base}/auth/discord/callback`,
    });
    // A temporary, non-persisted session allows fetching the verified Discord profile.
    const temporary = {
      id: "",
      user: { id: "", name: "", avatar: null },
      tokens,
      csrf: "",
      expires: Date.now() + 60_000,
    } as Session;
    const profile = z
      .object({
        id: snowflake,
        username: z.string().max(100),
        global_name: z.string().nullable().optional(),
        avatar: z
          .string()
          .regex(/^[a-zA-Z0-9_]+$/)
          .nullable(),
      })
      .parse(await auth.api(temporary, "/users/@me"));
    temporary.user = {
      id: profile.id,
      name: profile.global_name || profile.username,
      avatar: profile.avatar,
    };
    if (!auth.owner(temporary) && !(await auth.guilds(temporary)).length)
      throw new HttpError(403, "บัญชีนี้ไม่มีสิทธิ์จัดการบอท");
    const previous = request.cookies[sessionCookie];
    if (previous) store.logout(previous);
    const session = store.createSession(temporary.user, tokens);
    reply.setCookie(sessionCookie, session.id, {
      ...cookieOptions,
      maxAge: 8 * 3600,
    });
    return reply.redirect("/");
  });
  app.post("/auth/logout", async (request, reply) => {
    store.logout(request.dashboardSession!.id);
    reply.clearCookie(sessionCookie, cookieOptions);
    return { ok: true };
  });
  app.get("/api/me", async (request) => ({
    user: request.dashboardSession!.user,
    owner: auth.owner(request.dashboardSession!),
    csrf: request.dashboardSession!.csrf,
  }));
  app.get("/api/guilds", async (request) =>
    auth.guilds(request.dashboardSession!),
  );
  const voiceState = (id: string) => {
    const session = activeVoiceSessions.get(id);
    return session
      ? {
          channelId: session.voiceChannel.id,
          channelName: session.voiceChannel.name,
          active: session.active,
          mode: session.mode ?? "ai",
          queueLength:
            session.mode === "music"
              ? (session.musicPlayer?.getSnapshot().queue.length ?? 0)
              : (session.speaker?.pendingCount ?? 0),
          music: session.musicPlayer?.getSnapshot() ?? null,
        }
      : null;
  };
  app.get<{ Params: { id: string } }>("/api/guilds/:id", async (request) => {
    const guild = await auth.guild(
      request.dashboardSession!,
      request.params.id,
    );
    const channels = await guild.channels.fetch(),
      me = guild.members.me ?? (await guild.members.fetchMe());
    const saved = getGuildSettings(guild.id);
    return {
      settings: {
        model: config.OLLAMA_MODEL,
        ttsEngine: config.TTS_ENGINE,
        ttsVoice: config.TTS_VOICE,
        chatChannelId: null,
        musicChannelId: null,
        enabled: true,
        ...(saved ?? {}),
        ...(saved
          ? { ttsEngine: saved.ttsEngine === "f5" ? "voxcpm2" : saved.ttsEngine }
          : {}),
      },
      voice: voiceState(guild.id),
      channels: [...channels.values()]
        .filter(
          (channel) =>
            channel &&
            channel.type === ChannelType.GuildText &&
            channel
              .permissionsFor(me)
              ?.has([
                PermissionsBitField.Flags.ViewChannel,
                PermissionsBitField.Flags.SendMessages,
              ]),
        )
        .map((channel) => ({ id: channel!.id, name: channel!.name })),
    };
  });
  app.patch<{ Params: { id: string } }>(
    "/api/guilds/:id/settings",
    async (request) => {
      const guild = await auth.guild(
        request.dashboardSession!,
        request.params.id,
      );
      const body = z
        .object({
          model: z.string().min(1).max(200).optional(),
          chatChannelId: snowflake.nullable().optional(),
          musicChannelId: snowflake.nullable().optional(),
          enabled: z.boolean().optional(),
        })
        .strict()
        .parse(request.body);
      if (body.model) {
        if (!(await listInstalledModels()).includes(body.model))
          throw new HttpError(400, "เลือกได้เฉพาะโมเดลที่ติดตั้งแล้ว");
        await selectGuildModel(guild.id, body.model);
      }
      if (body.chatChannelId !== undefined)
        await setChatChannel(guild, body.chatChannelId);
      if (body.musicChannelId !== undefined)
        await setMusicChannel(guild, body.musicChannelId);
      if (body.enabled !== undefined) {
        setGuildSettings(guild.id, { enabled: body.enabled });
        if (!body.enabled) {
          try {
            leaveGuildVoice(guild.id);
          } catch {}
        }
      }
      const onlyToggle =
        body.enabled !== undefined &&
        body.model === undefined &&
        body.chatChannelId === undefined &&
        body.musicChannelId === undefined;
      store.audit(
        request.dashboardSession!.user.id,
        onlyToggle ? "guild.toggle" : "guild.settings",
        guild.id,
      );
      return { ok: true };
    },
  );
  app.post<{ Params: { id: string } }>(
    "/api/guilds/:id/reset",
    async (request) => {
      const guild = await auth.guild(
        request.dashboardSession!,
        request.params.id,
      );
      const body = confirmation
        .extend({ channelId: snowflake })
        .parse(request.body);
      if (!(await guild.channels.fetch(body.channelId)))
        throw new HttpError(404, "ไม่พบห้องนี้");
      clearChannelMessages(`${guild.id}:${body.channelId}`);
      store.audit(
        request.dashboardSession!.user.id,
        "conversation.reset",
        guild.id,
      );
      return { ok: true };
    },
  );
  app.get("/api/models", async () => ({ models: await listInstalledModels() }));
  app.get<{ Querystring: { name: string } }>(
    "/api/models/capabilities",
    async (request) => {
      const name = z.string().min(1).max(200).parse(request.query.name);
      if (!(await listInstalledModels()).includes(name))
        throw new HttpError(404, "ไม่พบโมเดลที่ติดตั้ง");
      return { capabilities: await getModelCapabilities(name) };
    },
  );
  app.get("/api/voices", async () => voiceServiceClient.listVoices());
  app.patch<{ Params: { id: string } }>(
    "/api/guilds/:id/voice",
    async (request) => {
      const guild = await auth.guild(
        request.dashboardSession!,
        request.params.id,
      );
      const body = z
        .object({
          engine: z.enum(["voxcpm2", "piper"]),
          voice: z.string().min(1).max(200),
        })
        .strict()
        .parse(request.body);
      const available = await voiceServiceClient.listVoices();
      if (!available[body.engine].includes(body.voice))
        throw new HttpError(400, "ไม่พบเสียงที่เลือก");
      setGuildVoice(guild.id, body.engine, body.voice);
      store.audit(
        request.dashboardSession!.user.id,
        "voice.settings",
        guild.id,
      );
      return { ok: true };
    },
  );
  app.post<{ Params: { id: string } }>(
    "/api/guilds/:id/voice/say",
    async (request) => {
      const guild = await auth.guild(
        request.dashboardSession!,
        request.params.id,
      );
      const body = z
        .object({ text: bodyText })
        .strict()
        .parse(request.body);
      try {
        const result = await speakTextInGuild(
          guild,
          request.dashboardSession!.user.id,
          body.text,
          { allowExistingChannelWithoutUser: true },
        );
        store.audit(request.dashboardSession!.user.id, "voice.say", guild.id);
        return {
          ok: true,
          voice: voiceState(guild.id),
          channelName: result.channelName,
          autoJoined: result.autoJoined,
          queuedSentences: result.queuedSentences,
        };
      } catch (err: any) {
        const message =
          typeof err?.message === "string" && /[\u0E00-\u0E7F]/.test(err.message)
            ? err.message
            : "ไม่สามารถสั่งให้บอทพูดได้";
        throw new HttpError(422, message);
      }
    },
  );
  app.post<{ Params: { id: string; action: string } }>(
    "/api/guilds/:id/voice/:action",
    async (request) => {
      const guild = await auth.guild(
        request.dashboardSession!,
        request.params.id,
      );
      const action = z
        .enum(["join", "leave", "stop"])
        .parse(request.params.action);
      const body = z
        .object({ transcriptChannelId: snowflake.optional() })
        .strict()
        .parse(request.body ?? {});
      if (action === "join") {
        const id =
          body.transcriptChannelId ?? getGuildSettings(guild.id)?.chatChannelId;
        const channel = id ? await guild.channels.fetch(id) : undefined;
        if (
          channel &&
          (!channel.isTextBased() ||
            !channel
              .permissionsFor(guild.members.me!)
              ?.has([
                PermissionsBitField.Flags.ViewChannel,
                PermissionsBitField.Flags.SendMessages,
              ]))
        )
          throw new HttpError(400, "ห้องบันทึกเสียงไม่ถูกต้อง");
        await joinMemberVoice(
          guild,
          request.dashboardSession!.user.id,
          channel?.isTextBased() ? channel : undefined,
        );
      } else if (action === "leave") leaveGuildVoice(guild.id);
      else stopGuildVoice(guild.id);
      store.audit(
        request.dashboardSession!.user.id,
        `voice.${action}`,
        guild.id,
      );
      return { ok: true, voice: voiceState(guild.id) };
    },
  );
  const toPublicTrack = (track: ReturnType<typeof musicStore.listTracks>[number]) => ({
    id: track.id,
    title: track.title,
    originalFilename: track.originalFilename,
    sizeBytes: track.sizeBytes,
    durationSec: track.durationSec,
    uploadedBy: track.uploadedBy,
    createdAt: track.createdAt,
  });
  const listSendableChannels = async (guild: Awaited<ReturnType<typeof auth.guild>>) => {
    const channels = await guild.channels.fetch();
    const me = guild.members.me ?? (await guild.members.fetchMe());
    return [...channels.values()]
      .filter(
        (channel) =>
          channel &&
          channel.type === ChannelType.GuildText &&
          channel
            .permissionsFor(me)
            ?.has([
              PermissionsBitField.Flags.ViewChannel,
              PermissionsBitField.Flags.SendMessages,
            ]),
      )
      .map((channel) => ({ id: channel!.id, name: channel!.name }));
  };
  app.get<{ Params: { id: string } }>(
    "/api/guilds/:id/music",
    async (request) => {
      const guild = await auth.guild(
        request.dashboardSession!,
        request.params.id,
      );
      return {
        tracks: musicStore.listTracks(guild.id).map(toPublicTrack),
        voice: voiceState(guild.id),
        musicChannelId: getGuildSettings(guild.id)?.musicChannelId ?? null,
        channels: await listSendableChannels(guild),
      };
    },
  );
  app.patch<{ Params: { id: string } }>(
    "/api/guilds/:id/music/channel",
    async (request) => {
      const guild = await auth.guild(
        request.dashboardSession!,
        request.params.id,
      );
      const body = z
        .object({ musicChannelId: snowflake.nullable() })
        .strict()
        .parse(request.body);
      try {
        await setMusicChannel(guild, body.musicChannelId);
        store.audit(
          request.dashboardSession!.user.id,
          "music.channel",
          guild.id,
        );
        return { ok: true, musicChannelId: body.musicChannelId };
      } catch (err: any) {
        throw new HttpError(400, err?.message || "ตั้งค่าห้องแจ้งเตือนเพลงไม่สำเร็จ");
      }
    },
  );
  app.post<{ Params: { id: string } }>(
    "/api/guilds/:id/music/uploads/init",
    async (request) => {
      const guild = await auth.guild(
        request.dashboardSession!,
        request.params.id,
      );
      const body = z
        .object({
          filename: z.string().trim().min(1).max(180),
          title: z.string().trim().max(120).optional().default(""),
          totalSize: z.number().int().positive().max(MAX_MP3_FILE_BYTES),
          totalChunks: z.number().int().positive().max(2000),
        })
        .strict()
        .parse(request.body);
      try {
        return musicStore.initUpload({
          guildId: guild.id,
          userId: request.dashboardSession!.user.id,
          filename: body.filename,
          title: body.title,
          totalSize: body.totalSize,
          totalChunks: body.totalChunks,
        });
      } catch (err: any) {
        throw new HttpError(400, err?.message || "เริ่มอัปโหลดไม่สำเร็จ");
      }
    },
  );
  app.post<{ Params: { id: string; uploadId: string } }>(
    "/api/guilds/:id/music/uploads/:uploadId/chunk",
    { config: { rateLimit: { max: 1200, timeWindow: "1 minute" } } },
    async (request) => {
      const guild = await auth.guild(
        request.dashboardSession!,
        request.params.id,
      );
      const uploadId = z.string().uuid().parse(request.params.uploadId);
      const body = z
        .object({
          index: z.number().int().min(0).max(2000),
          data: z.string().min(1).max(95_000),
        })
        .strict()
        .parse(request.body);
      const buffer = Buffer.from(body.data, "base64");
      if (buffer.length === 0 || buffer.length > MAX_UPLOAD_CHUNK_BYTES) {
        throw new HttpError(400, "ขนาด chunk ไม่ถูกต้อง");
      }
      try {
        return musicStore.appendChunk({
          uploadId,
          guildId: guild.id,
          userId: request.dashboardSession!.user.id,
          index: body.index,
          data: buffer,
        });
      } catch (err: any) {
        throw new HttpError(400, err?.message || "อัปโหลด chunk ไม่สำเร็จ");
      }
    },
  );
  app.post<{ Params: { id: string; uploadId: string } }>(
    "/api/guilds/:id/music/uploads/:uploadId/complete",
    async (request) => {
      const guild = await auth.guild(
        request.dashboardSession!,
        request.params.id,
      );
      const uploadId = z.string().uuid().parse(request.params.uploadId);
      try {
        const track = await musicStore.finalizeUpload({
          uploadId,
          guildId: guild.id,
          userId: request.dashboardSession!.user.id,
        });
        store.audit(
          request.dashboardSession!.user.id,
          "music.upload",
          guild.id,
        );
        return { track: toPublicTrack(track) };
      } catch (err: any) {
        throw new HttpError(400, err?.message || "บันทึกไฟล์ MP3 ไม่สำเร็จ");
      }
    },
  );
  app.delete<{ Params: { id: string; trackId: string } }>(
    "/api/guilds/:id/music/tracks/:trackId",
    async (request) => {
      const guild = await auth.guild(
        request.dashboardSession!,
        request.params.id,
      );
      const trackId = z.string().uuid().parse(request.params.trackId);
      const deleted = musicStore.deleteTrack(guild.id, trackId);
      if (!deleted) throw new HttpError(404, "ไม่พบไฟล์เพลงนี้");
      store.audit(
        request.dashboardSession!.user.id,
        "music.delete",
        guild.id,
      );
      return { ok: true };
    },
  );
  app.post<{ Params: { id: string } }>(
    "/api/guilds/:id/music/play/mp3",
    async (request) => {
      const guild = await auth.guild(
        request.dashboardSession!,
        request.params.id,
      );
      const body = z.object({ trackId: z.string().uuid() }).strict().parse(request.body);
      try {
        await playMp3InGuild(
          guild,
          request.dashboardSession!.user.id,
          request.dashboardSession!.user.name,
          body.trackId,
          undefined,
          { requireConfiguredChannel: true },
        );
        store.audit(request.dashboardSession!.user.id, "music.play", guild.id);
        return { ok: true, voice: voiceState(guild.id) };
      } catch (err: any) {
        throw new HttpError(400, err?.message || "ไม่สามารถเล่นเพลง MP3 ได้");
      }
    },
  );
  app.post<{ Params: { id: string } }>(
    "/api/guilds/:id/music/play/youtube",
    async (request) => {
      const guild = await auth.guild(
        request.dashboardSession!,
        request.params.id,
      );
      const body = z.object({ query: bodyText }).strict().parse(request.body);
      try {
        const result = await playYoutubeInGuild(
          guild,
          request.dashboardSession!.user.id,
          request.dashboardSession!.user.name,
          body.query,
          undefined,
          { requireConfiguredChannel: true },
        );
        store.audit(request.dashboardSession!.user.id, "music.play", guild.id);
        return { ok: true, added: result.tracks.length, voice: voiceState(guild.id) };
      } catch (err: any) {
        throw new HttpError(400, err?.message || "ไม่สามารถเล่นเพลง YouTube ได้");
      }
    },
  );
  app.post<{ Params: { id: string } }>(
    "/api/guilds/:id/music/repeat",
    async (request) => {
      const guild = await auth.guild(
        request.dashboardSession!,
        request.params.id,
      );
      const body = z
        .object({ mode: z.enum(["off", "track", "queue"]) })
        .strict()
        .parse(request.body);
      const session = activeVoiceSessions.get(guild.id);
      if (!session || session.mode !== "music") {
        throw new HttpError(400, "บอทไม่ได้อยู่ในโหมดเล่นเพลง");
      }
      setGuildMusicRepeat(guild.id, body.mode);
      store.audit(request.dashboardSession!.user.id, "music.control", guild.id);
      return { ok: true, voice: voiceState(guild.id) };
    },
  );
  app.post<{ Params: { id: string; action: string } }>(
    "/api/guilds/:id/music/:action",
    async (request) => {
      const guild = await auth.guild(
        request.dashboardSession!,
        request.params.id,
      );
      const action = z.enum(["skip", "pause", "resume", "stop"]).parse(request.params.action);
      const session = activeVoiceSessions.get(guild.id);
      if (!session || session.mode !== "music") {
        throw new HttpError(400, "บอทไม่ได้อยู่ในโหมดเล่นเพลง");
      }
      if (action === "skip") skipGuildMusic(guild.id);
      else if (action === "pause") pauseGuildMusic(guild.id);
      else if (action === "resume") resumeGuildMusic(guild.id);
      else stopGuildVoice(guild.id);
      store.audit(request.dashboardSession!.user.id, "music.control", guild.id);
      return { ok: true, voice: voiceState(guild.id) };
    },
  );
  const context = async (session: Session, scope: string, text = "") => {
    if (scope !== "dm" && !scope.startsWith("guild:"))
      throw new HttpError(400, "พื้นที่ไม่ถูกต้อง");
    const guildId = scope === "dm" ? undefined : scope.slice(6);
    if (guildId) await auth.guild(session, guildId);
    return memoryContext(
      {
        guildId,
        channelId: "dashboard",
        userId: session.user.id,
        userName: session.user.name,
        text,
      },
      guildId
        ? (getGuildSettings(guildId)?.model ?? config.OLLAMA_MODEL)
        : config.OLLAMA_MODEL,
      `dashboard:${opaque()}`,
    );
  };
  app.get<{ Querystring: { scope?: string; page?: string; legacy?: string } }>(
    "/api/me/memory",
    async (request) => {
      const query = z
        .object({
          scope: z.string().default("dm"),
          page: z.coerce.number().int().min(1).default(1),
          legacy: z.enum(["true", "false"]).default("false"),
        })
        .strict()
        .parse(request.query);
      const ctx = await context(request.dashboardSession!, query.scope);
      const entries =
        query.legacy === "true" ? legacyMemories(ctx) : listMemories(ctx);
      return {
        entries: entries.slice((query.page - 1) * 10, query.page * 10),
        total: entries.length,
        page: query.page,
        auto: Boolean(getProfile(ctx).autoEnabled),
        think: getThinkPreference(ctx),
      };
    },
  );
  app.post("/api/me/memory", async (request) => {
    const body = z
      .object({ scope: z.string(), text: bodyText })
      .strict()
      .parse(request.body);
    const ctx = await context(request.dashboardSession!, body.scope, body.text);
    const result = saveMemory(ctx, noteCandidate(body.text));
    if (result === "pending")
      throw new HttpError(
        409,
        "ข้อมูลขัดกับรายการเดิม ใช้แก้ไขรายการเดิมเพื่อยืนยันการเปลี่ยน",
      );
    store.audit(ctx.userId, "memory.add");
    return { ok: true, result };
  });
  app.patch<{ Params: { id: string } }>(
    "/api/me/memory/:id",
    async (request) => {
      const body = z
        .object({ scope: z.string(), text: bodyText })
        .strict()
        .parse(request.body);
      const ctx = await context(
        request.dashboardSession!,
        body.scope,
        body.text,
      );
      if (!editMemory(ctx, identifier.parse(request.params.id), body.text))
        throw new HttpError(404, "ไม่พบความจำนี้");
      store.audit(ctx.userId, "memory.edit");
      return { ok: true };
    },
  );
  app.delete<{ Params: { id: string } }>(
    "/api/me/memory/:id",
    async (request) => {
      const body = z.object({ scope: z.string() }).strict().parse(request.body);
      const ctx = await context(request.dashboardSession!, body.scope);
      if (!removeMemory(ctx, identifier.parse(request.params.id)))
        throw new HttpError(404, "ไม่พบความจำนี้");
      store.audit(ctx.userId, "memory.forget");
      return { ok: true };
    },
  );
  app.post("/api/me/memory/clear", async (request) => {
    const body = confirmation.extend({ scope: z.string() }).parse(request.body),
      ctx = await context(request.dashboardSession!, body.scope);
    clearMemories(ctx);
    store.audit(ctx.userId, "memory.clear");
    return { ok: true };
  });
  app.post("/api/me/memory/import", async (request) => {
    const body = z
      .object({ scope: z.string(), id: identifier })
      .strict()
      .parse(request.body);
    const ctx = await context(request.dashboardSession!, body.scope);
    if (!importLegacyMemory(ctx, body.id))
      throw new HttpError(404, "ไม่พบความจำเดิมของคุณ");
    store.audit(ctx.userId, "memory.import");
    return { ok: true };
  });
  app.patch("/api/me/preferences", async (request) => {
    const body = z
      .object({
        scope: z.string(),
        think: z.boolean().optional(),
        auto: z.boolean().optional(),
      })
      .strict()
      .parse(request.body);
    const ctx = await context(request.dashboardSession!, body.scope);
    if (body.think !== undefined) setThinkPreference(ctx, body.think);
    if (body.auto !== undefined) setAutoMemory(ctx, body.auto);
    store.audit(ctx.userId, "preferences.update");
    return { ok: true };
  });
  app.get<{ Params: { kind: string } }>(
    "/api/owner/prompts/:kind",
    async (request) => {
      if (!auth.owner(request.dashboardSession!))
        throw new HttpError(403, "เฉพาะเจ้าของบอท");
      return files.read(
        z.enum(["persona", "voice"]).parse(request.params.kind),
      );
    },
  );
  app.put<{ Params: { kind: string } }>(
    "/api/owner/prompts/:kind",
    async (request) => {
      if (!auth.owner(request.dashboardSession!))
        throw new HttpError(403, "เฉพาะเจ้าของบอท");
      const kind = z.enum(["persona", "voice"]).parse(request.params.kind);
      const body = z
        .object({
          content: z.string().trim().min(1).max(64_000),
          revision: z.string().regex(/^[a-f0-9]{64}$/),
        })
        .strict()
        .parse(request.body);
      const result = await files.save(kind, body.content, body.revision);
      store.audit(request.dashboardSession!.user.id, `prompt.${kind}`);
      return result;
    },
  );
  app.get("/api/owner/mcp", async (request) => {
    if (!auth.owner(request.dashboardSession!))
      throw new HttpError(403, "เฉพาะเจ้าของบอท");
    const localTools = globalToolRegistry
      .list({
        userId: request.dashboardSession!.user.id,
        userName: request.dashboardSession!.user.name,
        channelId: "dashboard",
        isAdmin: true,
        mode: "text",
      })
      .filter((tool) => !tool.function.name.includes("__"))
      .map((tool) => ({ name: tool.function.name }));
    return {
      localTools,
      servers: globalMCPManager
        .listServers()
        .map(({ name, status, tools }) => ({
          name,
          status,
          tools: tools.map((tool) => ({ name: tool.name })),
        })),
    };
  });
  app.post("/api/owner/mcp/reload", async (request) => {
    if (!auth.owner(request.dashboardSession!))
      throw new HttpError(403, "เฉพาะเจ้าของบอท");
    await globalMCPManager.reload();
    store.audit(request.dashboardSession!.user.id, "mcp.reload");
    return { ok: true };
  });
  app.patch<{ Params: { name: string } }>(
    "/api/owner/mcp/:name",
    async (request) => {
      if (!auth.owner(request.dashboardSession!))
        throw new HttpError(403, "เฉพาะเจ้าของบอท");
      const name = z.string().min(1).max(100).parse(request.params.name);
      const body = z
        .object({ enabled: z.boolean() })
        .strict()
        .parse(request.body);
      await files.toggleMcp(name, body.enabled);
      store.audit(request.dashboardSession!.user.id, "mcp.toggle");
      return { ok: true };
    },
  );
  app.post("/api/owner/system/bot", async (request) => {
    if (!auth.owner(request.dashboardSession!))
      throw new HttpError(403, "เฉพาะเจ้าของบอท");
    if (!options.controls)
      throw new HttpError(503, "ไม่รองรับการควบคุมระบบในโหมดนี้");
    const body = z
      .object({ action: z.enum(["start", "stop", "restart"]) })
      .strict()
      .parse(request.body);
    const status = await options.controls.controlBot(body.action);
    store.audit(request.dashboardSession!.user.id, `system.bot.${body.action}`);
    return { ok: true, system: status };
  });
  app.post("/api/owner/system/voice", async (request) => {
    if (!auth.owner(request.dashboardSession!))
      throw new HttpError(403, "เฉพาะเจ้าของบอท");
    if (!options.controls)
      throw new HttpError(503, "ไม่รองรับการควบคุมระบบในโหมดนี้");
    const body = z
      .object({ action: z.enum(["start", "stop", "restart"]) })
      .strict()
      .parse(request.body);
    const status = await options.controls.controlVoice(body.action);
    store.audit(request.dashboardSession!.user.id, `system.voice.${body.action}`);
    return { ok: true, system: status };
  });
  const healthReads = new SharedRead<string, [boolean, boolean]>(3000, 1);
  const snapshot = async (session: Session) => {
    const guilds = await auth.guildsForStatus(session),
      owner = auth.owner(session),
      ids = guilds.map((guild) => guild.id);
    const [ollama, voice] = await healthReads.get("services", () => Promise.all([
      fetch(new URL("/api/version", config.OLLAMA_HOST), {
        signal: AbortSignal.timeout(3000),
      })
        .then((response) => response.ok)
        .catch(() => false),
      voiceServiceClient.checkHealth(),
    ]));
    const ctrlStatus = options.controls?.getStatus();
    const discordReady = Boolean(options.client()?.isReady());
    return {
      at: Date.now(),
      discord: discordReady,
      ollama,
      voice,
      system: owner
        ? {
            bot:
              ctrlStatus?.bot === "starting" || ctrlStatus?.bot === "stopping"
                ? ctrlStatus.bot
                : discordReady
                  ? "online"
                  : "offline",
            voice: voice
              ? "online"
              : ctrlStatus?.voice === "starting" || ctrlStatus?.voice === "stopping"
                ? ctrlStatus.voice
                : "offline",
            voiceManaged: Boolean(ctrlStatus?.voiceManaged),
          }
        : undefined,
      mcp: owner
        ? globalMCPManager
            .listServers()
            .map(({ name, status }) => ({ name, status }))
        : [],
      activity: listActivity(ids, owner),
      audit: store.audits(ids, owner, session.user.id),
      guilds,
    };
  };
  app.get("/api/status", (request) => snapshot(request.dashboardSession!));
  const streams = new Set<() => void>();
  const streamCounts = new Map<string, number>();
  app.get("/api/events", async (request, reply) => {
    const sessionId = request.dashboardSession!.id;
    if ((streamCounts.get(sessionId) ?? 0) >= 4 || streams.size >= 200)
      throw new HttpError(429, "เปิดหน้าสถานะพร้อมกันมากเกินไป");
    streamCounts.set(sessionId, (streamCounts.get(sessionId) ?? 0) + 1);
    // Hijacked streams need their headers set explicitly (onSend does not run).
    reply.hijack();
    reply.raw.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-store",
      "X-Accel-Buffering": "no",
      "X-Content-Type-Options": "nosniff",
    });
    let busy = false,
      closed = false;
    const close = () => {
      if (closed) return;
      closed = true;
      clearInterval(timer);
      streams.delete(close);
      const count = (streamCounts.get(sessionId) ?? 1) - 1;
      if (count) streamCounts.set(sessionId, count);
      else streamCounts.delete(sessionId);
      reply.raw.end();
    };
    const tick = async () => {
      if (busy || closed) return;
      busy = true;
      try {
        const session = store.session(sessionId);
        if (!session) return close();
        const data = await snapshot(session);
        if (!auth.owner(session) && !data.guilds.length) return close();
        if (!closed && reply.raw.writableLength < 64_000)
          reply.raw.write(`event: status\ndata: ${JSON.stringify(data)}\n\n`);
        else close();
      } catch {
        close();
      } finally {
        busy = false;
      }
    };
    const timer = setInterval(() => {
      void tick();
    }, options.eventIntervalMs ?? 5000);
    timer.unref();
    streams.add(close);
    request.raw.on("aborted", close);
    reply.raw.on("close", close);
    void tick();
  });
  app.addHook("onClose", async () => {
    for (const close of streams) close();
  });
  const root = path.join(options.root ?? projectRoot, "web", "dist");
  if (existsSync(root)) {
    await app.register(staticFiles, { root, prefix: "/", index: "index.html" });
    app.setNotFoundHandler((request, reply) =>
      request.url.startsWith("/api/") || request.url.startsWith("/auth/")
        ? reply.code(404).send({ error: "ไม่พบเส้นทางนี้" })
        : reply.sendFile("index.html"),
    );
  }
  return { app, store, auth };
}
import { SharedRead } from "./shared-read.js";

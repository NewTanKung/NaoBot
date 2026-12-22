import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { PermissionsBitField } from "discord.js";
import { config } from "../src/config.js";
import { db } from "../src/memory/db.js";
import { createDashboard } from "../src/dashboard/server.js";
import { memoryContext } from "../src/memory/context.js";
import { isGuildBotEnabled } from "../src/memory/history.js";
import { listMemories, saveMemory, noteCandidate } from "../src/memory/store.js";
import { startActivity, updateActivity } from "../src/dashboard/activity.js";

const mocks = vi.hoisted(() => ({ reload: vi.fn(), members: new Map<string, boolean>(), select: vi.fn(), voice: vi.fn(), join: vi.fn(), leave: vi.fn(), stop: vi.fn(), speak: vi.fn(), controlBot: vi.fn(), controlVoice: vi.fn(), setMusicChannel: vi.fn(), setMusicRepeat: vi.fn(), playMp3: vi.fn(), playYoutube: vi.fn() }));
vi.mock("../src/voice-client.js", () => ({ voiceServiceClient: { checkHealth: async () => true, listVoices: async () => ({ voxcpm2: ["nao-cheerful"], piper: ["test-voice"] }) } }));
vi.mock("../src/llm/ollama.js", () => ({ listInstalledModels: async () => ["test-model"], getModelCapabilities: async () => ["completion", "thinking"] }));
vi.mock("../src/llm/mcp/client-manager.js", () => ({ globalMCPManager: { reload: mocks.reload, listServers: () => [{ name: "docs", status: "connected", error: "FAKE_SECRET", tools: [{ name: "lookup", description: "FAKE_SECRET" }] }] } }));
vi.mock("../src/voice/session.js", () => ({ activeVoiceSessions: new Map() }));
vi.mock("../src/llm/tools/registry.js", () => ({ globalToolRegistry: { list: () => [{ function: { name: "web_search" } }] } }));
vi.mock("../src/services/bot-control.js", () => ({ selectGuildModel: mocks.select, setGuildVoice: mocks.voice, joinMemberVoice: mocks.join, leaveGuildVoice: mocks.leave, stopGuildVoice: mocks.stop, speakTextInGuild: mocks.speak, setChatChannel: vi.fn(), setMusicChannel: mocks.setMusicChannel, setGuildMusicRepeat: mocks.setMusicRepeat, playMp3InGuild: mocks.playMp3, playYoutubeInGuild: mocks.playYoutube, skipGuildMusic: vi.fn(), pauseGuildMusic: vi.fn(), resumeGuildMusic: vi.fn() }));
const owner = "675493044279312384", admin = "111111111111111111", other = "222222222222222222", g1 = "333333333333333333", g2 = "444444444444444444";
let server: Awaited<ReturnType<typeof createDashboard>>, root: string;
const originalConfig = { ...config };
const guild = (id: string) => ({ id, name: `Guild ${id}`, roles: { fetch: async () => {} },
  members: { fetchMe: async () => ({}), fetch: async ({ user }: { user: string }) => {
    if (!mocks.members.has(`${id}:${user}`)) throw new Error("not member");
    return { permissions: new PermissionsBitField(mocks.members.get(`${id}:${user}`) ? ["Administrator"] : []), roles: { cache: new Map() } };
  } }, channels: { fetch: async () => new Map() } });
const client = { isReady: () => true, guilds: { cache: new Map([[g1, guild(g1)], [g2, guild(g2)]]) } } as any;
const oauth = vi.fn(async (url: any) => {
  if (String(url).endsWith("/oauth2/token")) return new Response(JSON.stringify({ access_token: "fake-access-secret", refresh_token: "fake-refresh-secret", expires_in: 3600 }));
  if (String(url).endsWith("/users/@me")) return new Response(JSON.stringify({ id: owner, username: "Owner", avatar: null }));
  return new Response(JSON.stringify([{ id: g1 }, { id: g2 }]));
});
function session(id = owner) { return server.store.createSession({ id, name: "SameName", avatar: null }, { access: "fake-access-secret", refresh: "fake-refresh-secret", expires: Date.now() + 3600_000 }); }
function headers(s: ReturnType<typeof session>) { return { cookie: `naobot_session=${s.id}`, origin: config.DASHBOARD_PUBLIC_URL, "x-csrf-token": s.csrf }; }
beforeEach(async () => {
  Object.assign(config, { DASHBOARD_SESSION_SECRET: "test-dashboard-secret-at-least-32-characters", DASHBOARD_BRIDGE_KEY: "", DISCORD_CLIENT_SECRET: "fake-oauth-secret", DASHBOARD_OWNER_IDS: owner, DASHBOARD_PUBLIC_URL: "https://nao.nisapakul.com" });
  mocks.members.clear(); mocks.members.set(`${g1}:${admin}`, true); mocks.members.set(`${g2}:${admin}`, false);
  mocks.members.set(`${g1}:${other}`, true); mocks.reload.mockReset().mockResolvedValue(undefined);
  mocks.leave.mockReset();
  mocks.speak.mockReset();
  mocks.controlBot.mockReset().mockImplementation(async (action: string) => ({ bot: action === "stop" ? "offline" : "online", voice: "online", voiceManaged: true }));
  mocks.controlVoice.mockReset().mockImplementation(async (action: string) => ({ bot: "online", voice: action === "stop" ? "offline" : "online", voiceManaged: action !== "stop" }));
  root = mkdtempSync(path.join(tmpdir(), "naobot-dashboard-")); mkdirSync(path.join(root, "config"));
  writeFileSync(path.join(root, "config/persona.md"), "old persona"); writeFileSync(path.join(root, "config/voice.md"), "voice rules");
  writeFileSync(path.join(root, "config/mcp-servers.json"), JSON.stringify({ mcpServers: { docs: { command: "kept-command", env: { PRIVATE: "kept-secret" }, publicTools: ["lookup"], enabled: true } } }));
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}")));
  server = await createDashboard({
    client: () => client,
    controls: {
      getStatus: () => ({ bot: "online", voice: "online", voiceManaged: true }),
      controlBot: mocks.controlBot,
      controlVoice: mocks.controlVoice,
    },
    fetcher: oauth as any,
    root,
    eventIntervalMs: 30,
  });
  db.exec("DELETE FROM dashboard_sessions; DELETE FROM dashboard_oauth_states; DELETE FROM dashboard_audit; DELETE FROM memory_entries; DELETE FROM memory_profiles; DELETE FROM guild_settings;");
});
afterEach(async () => { await server.app.close(); vi.unstubAllGlobals(); Object.assign(config, originalConfig); if (!root.startsWith(path.resolve(tmpdir()) + path.sep)) throw new Error("Unsafe test path"); rmSync(root, { recursive: true, force: true }); });

describe("Dashboard authorization and privacy", () => {
  it("shares concurrent status reads while mutations still check permissions freshly", async () => {
    const s = session();
    const guildReads = vi.spyOn(server.auth, "guilds");
    const responses = await Promise.all([server.app.inject({ url: "/api/status", headers: headers(s) }), server.app.inject({ url: "/api/status", headers: headers(s) })]);
    expect(responses.map(row => row.statusCode)).toEqual([200,200]);
    expect(guildReads).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledTimes(1);
    const a = session(admin);
    expect((await server.app.inject({ url: "/api/status", headers: headers(a) })).statusCode).toBe(200);
    mocks.members.set(`${g1}:${admin}`, false);
    const count = mocks.select.mock.calls.length;
    expect((await server.app.inject({ method: "PATCH", url: `/api/guilds/${g1}/settings`, headers: headers(a), payload: { model: "test-model" } })).statusCode).toBe(403);
    expect(mocks.select).toHaveBeenCalledTimes(count);
  });
  it("requires the Worker bridge credential when public gateway mode is enabled", async () => {
    config.DASHBOARD_BRIDGE_KEY = "only-the-worker-knows-this-key-32-characters";
    const s = session();
    expect((await server.app.inject({ url: "/api/me", headers: headers(s) })).statusCode).toBe(401);
    expect((await server.app.inject({ url: "/api/me", headers: { ...headers(s), "x-nao-bridge-key": "wrong" } })).statusCode).toBe(401);
    const response = await server.app.inject({ url: "/api/me", headers: { ...headers(s), "x-nao-bridge-key": config.DASHBOARD_BRIDGE_KEY } });
    expect(response.statusCode).toBe(200); expect(response.body).not.toContain(config.DASHBOARD_BRIDGE_KEY);
  });
  it("requires a session and checks Origin/CSRF before mutations", async () => {
    expect((await server.app.inject({ url: "/api/me" })).statusCode).toBe(401);
    const s = session();
    expect((await server.app.inject({ url: "/api/me", headers: headers(s) })).json()).toMatchObject({ owner: true, user: { id: owner } });
    for (const overrides of [{ origin: "https://evil.example" }, { "x-csrf-token": "wrong" }]) {
      expect((await server.app.inject({ method: "PATCH", url: "/api/me/preferences", headers: { ...headers(s), ...overrides }, payload: { scope: "dm", think: true } })).statusCode).toBe(403);
    }
  });
  it("isolates guilds and revokes an admin session's access immediately when permissions change", async () => {
    const s = session(admin);
    expect((await server.app.inject({ url: "/api/guilds", headers: headers(s) })).json()).toEqual([{ id: g1, name: `Guild ${g1}`, icon: null }]);
    expect((await server.app.inject({ method: "PATCH", url: `/api/guilds/${g2}/settings`, headers: headers(s), payload: { model: "test-model" } })).statusCode).toBe(403);
    mocks.members.set(`${g1}:${admin}`, false);
    expect((await server.app.inject({ url: "/api/me", headers: headers(s) })).statusCode).toBe(403);
  });
  it("rejects ordinary members and prevents non-owners from global prompt/MCP controls", async () => {
    const s = session(admin);
    expect((await server.app.inject({ url: "/api/owner/mcp", headers: headers(s) })).statusCode).toBe(403);
    expect((await server.app.inject({ url: "/api/owner/prompts/persona", headers: headers(s) })).statusCode).toBe(403);
    const nonmember = session("555555555555555555");
    expect((await server.app.inject({ url: "/api/me", headers: headers(nonmember) })).statusCode).toBe(403);
  });
  it("encrypts session tokens at rest and never returns them to the browser", async () => {
    const s = session();
    const stored = JSON.stringify(db.prepare("SELECT * FROM dashboard_sessions").all());
    expect(stored).not.toContain("fake-access-secret"); expect(stored).not.toContain(s.id);
    const response = await server.app.inject({ url: "/api/me", headers: headers(s) });
    expect(response.body).not.toMatch(/fake-access|fake-refresh|fake-oauth/);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.headers["content-security-policy"]).toContain("frame-ancestors 'none'");
    db.prepare("UPDATE dashboard_sessions SET expires=0").run();
    expect((await server.app.inject({ url: "/api/me", headers: headers(s) })).statusCode).toBe(401);
  });
  it("exchanges a bound single-use PKCE code and issues a secure cookie", async () => {
    const start = await server.app.inject({ url: "/auth/discord" });
    const url = new URL(start.headers.location!);
    const binding = start.cookies[0].value;
    expect(url.searchParams.get("scope")).toBe("identify guilds");
    const callback = `/auth/discord/callback?state=${url.searchParams.get("state")}&code=fake-code&iss=https%3A%2F%2Fdiscord.com`;
    const result = await server.app.inject({ url: callback, headers: { cookie: `naobot_oauth=${binding}` } });
    expect(result.statusCode).toBe(302); expect(result.headers.location).toBe("/");
    const issued = result.cookies.find(c => c.name === "naobot_session")!;
    expect(issued).toMatchObject({ secure: true, httpOnly: true, sameSite: "Lax", path: "/" });
    const exchange = oauth.mock.calls.findLast(([url]) => String(url).endsWith("/oauth2/token"))!;
    const form = (exchange as any)[1].body as URLSearchParams;
    expect(createHash("sha256").update(form.get("code_verifier")!).digest("base64url")).toBe(url.searchParams.get("code_challenge"));
    expect((await server.app.inject({ url: callback, headers: { cookie: `naobot_oauth=${binding}` } })).statusCode).toBe(400);
  });
  it("rejects OAuth state bound to another browser and handles cancellation without a session", async () => {
    const start = await server.app.inject({ url: "/auth/discord" }), url = new URL(start.headers.location!);
    expect((await server.app.inject({ url: `/auth/discord/callback?state=${url.searchParams.get("state")}&code=x`, headers: { cookie: "naobot_oauth=other" } })).statusCode).toBe(400);
    const second = await server.app.inject({ url: "/auth/discord" }), state = new URL(second.headers.location!).searchParams.get("state");
    expect((await server.app.inject({ url: `/auth/discord/callback?state=${state}&error=access_denied`, headers: { cookie: `naobot_oauth=${second.cookies[0].value}` } })).statusCode).toBe(401);
    expect(db.prepare("SELECT COUNT(*) AS n FROM dashboard_sessions").get()!.n).toBe(0);
  });
  it("logs out the server session and clears its cookie", async () => {
    const s = session();
    const result = await server.app.inject({ method: "POST", url: "/auth/logout", headers: headers(s), payload: {} });
    expect(result.statusCode).toBe(200); expect(server.store.session(s.id)).toBeUndefined();
    expect(result.cookies[0].value).toBe("");
  });
  it("keeps memory private to the authenticated owner and selected area", async () => {
    const s = session(admin), theirs = session(other);
    const ctx = memoryContext({ userId: other, userName: "SameName", channelId: "dashboard", text: "ผมชอบชา" }, "test-model", "source");
    saveMemory(ctx, noteCandidate(ctx.sourceText)); const foreign = listMemories(ctx)[0].id;
    const own = await server.app.inject({ method: "POST", url: "/api/me/memory", headers: headers(s), payload: { scope: `guild:${g1}`, text: "เรียกผมว่าบอส" } });
    expect(own.statusCode).toBe(200);
    const dm = await server.app.inject({ url: "/api/me/memory?scope=dm", headers: headers(s) });
    expect(dm.json().total).toBe(0);
    const rows = await server.app.inject({ url: `/api/me/memory?scope=guild:${g1}`, headers: headers(s) });
    expect(rows.json().entries[0].value).toBe("บอส");
    expect((await server.app.inject({ method: "DELETE", url: `/api/me/memory/${foreign}`, headers: headers(s), payload: { scope: "dm" } })).statusCode).toBe(404);
    expect((await server.app.inject({ method: "PATCH", url: `/api/me/memory/${foreign}`, headers: headers(s), payload: { scope: "dm", text: "changed" } })).statusCode).toBe(404);
    expect((await server.app.inject({ method: "POST", url: "/api/me/memory", headers: headers(s), payload: { scope: "dm", text: "test", userId: other } })).statusCode).toBe(400);
    expect((await server.app.inject({ url: "/api/me/memory?scope=dm", headers: headers(theirs) })).json().total).toBe(1);
  });
  it("backs up prompt revisions and rejects stale or arbitrary file writes", async () => {
    const s = session(), url = "/api/owner/prompts/persona";
    const previous = (await server.app.inject({ url, headers: headers(s) })).json();
    const request = { method: "PUT" as const, url, headers: headers(s), payload: { revision: previous.revision, content: "new persona" } };
    const responses = await Promise.all([server.app.inject(request), server.app.inject(request)]);
    expect(responses.map(row => row.statusCode).sort()).toEqual([200, 409]);
    expect(readFileSync(path.join(root, "config/persona.md"), "utf8")).toBe("new persona");
    expect(readdirSync(path.join(root, "data/config-revisions"))).toHaveLength(1);
    expect((await server.app.inject({ url: "/api/owner/prompts/env", headers: headers(s) })).statusCode).toBe(400);
  });
  it("toggles MCP without exposing or changing command and secrets", async () => {
    const s = session();
    const result = await server.app.inject({ method: "PATCH", url: "/api/owner/mcp/docs", headers: headers(s), payload: { enabled: false } });
    expect(result.statusCode).toBe(200);
    const file = JSON.parse(readFileSync(path.join(root, "config/mcp-servers.json"), "utf8"));
    expect(file.mcpServers.docs).toMatchObject({ enabled: false, command: "kept-command", env: { PRIVATE: "kept-secret" } });
    const list = await server.app.inject({ url: "/api/owner/mcp", headers: headers(s) });
    expect(list.body).not.toContain("FAKE_SECRET"); expect(list.body).not.toContain("kept-secret");
    expect((await server.app.inject({ method: "PATCH", url: "/api/owner/mcp/docs", headers: headers(s), payload: { enabled: true, command: "evil" } })).statusCode).toBe(400);
  });
  it("streams filtered metadata and closes when a session is revoked", async () => {
    const s = session(admin);
    const allowed = startActivity(g1), blocked = startActivity(g2), dm = startActivity();
    updateActivity(allowed, { phase: "tool", detail: "web_search", notice: "private-notice" });
    updateActivity(blocked, { phase: "thinking" }); updateActivity(dm, { phase: "thinking" });
    const address = await server.app.listen({ host: "127.0.0.1", port: 0 });
    // Use the native transport, separate from the mocked health fetch.
    const { request } = await import("node:http");
    await new Promise<void>((resolve, reject) => {
      const req = request(`${address}/api/events`, { headers: headers(s) }, response => {
        let text = "", received = false;
        response.on("data", chunk => {
          text += chunk;
          if (!received && text.includes("\n\n")) {
            received = true;
            try { expect(text).toContain(allowed); expect(text).not.toContain(blocked); expect(text).not.toContain(dm); expect(text).not.toContain("private-notice"); }
            catch (error) { req.destroy(); reject(error); return; }
            server.store.logout(s.id);
          }
        });
        response.on("end", () => { if (received) resolve(); else reject(new Error("No SSE event")); });
      });
      req.on("error", reject); req.end();
    });
  });
  it("protects music API routes with guild auth/CSRF and supports list/init/delete validation", async () => {
    const a = session(admin);
    expect((await server.app.inject({ url: `/api/guilds/${g1}/music`, headers: headers(a) })).statusCode).toBe(200);
    expect((await server.app.inject({ url: `/api/guilds/${g2}/music`, headers: headers(a) })).statusCode).toBe(403);
    expect((await server.app.inject({
      method: "POST",
      url: `/api/guilds/${g1}/music/uploads/init`,
      headers: { ...headers(a), "x-csrf-token": "bad" },
      payload: { filename: "song.mp3", title: "Song", totalSize: 100, totalChunks: 1 },
    })).statusCode).toBe(403);
    const init = await server.app.inject({
      method: "POST",
      url: `/api/guilds/${g1}/music/uploads/init`,
      headers: headers(a),
      payload: { filename: "song.mp3", title: "Song", totalSize: 10, totalChunks: 1 },
    });
    expect(init.statusCode).toBe(200);
    const { uploadId } = init.json();
    expect(uploadId).toBeTruthy();
    const badChunk = await server.app.inject({
      method: "POST",
      url: `/api/guilds/${g1}/music/uploads/${uploadId}/chunk`,
      headers: headers(a),
      payload: { index: 0, data: Buffer.from("NOT_MP3!!!").toString("base64") },
    });
    expect(badChunk.statusCode).toBe(200);
    const badComplete = await server.app.inject({
      method: "POST",
      url: `/api/guilds/${g1}/music/uploads/${uploadId}/complete`,
      headers: headers(a),
      payload: {},
    });
    expect(badComplete.statusCode).toBe(400);

    mocks.setMusicChannel.mockReset().mockResolvedValue(undefined);
    const chRes = await server.app.inject({
      method: "PATCH",
      url: `/api/guilds/${g1}/music/channel`,
      headers: headers(a),
      payload: { musicChannelId: "999999999999999999" },
    });
    expect(chRes.statusCode).toBe(200);
    expect(mocks.setMusicChannel).toHaveBeenCalledWith(expect.objectContaining({ id: g1 }), "999999999999999999");

    mocks.playYoutube.mockReset().mockResolvedValue({ tracks: [{}] });
    const playRes = await server.app.inject({
      method: "POST",
      url: `/api/guilds/${g1}/music/play/youtube`,
      headers: headers(a),
      payload: { query: "test song" },
    });
    expect(playRes.statusCode).toBe(200);
    expect(mocks.playYoutube).toHaveBeenCalledWith(
      expect.objectContaining({ id: g1 }),
      admin,
      "SameName",
      "test song",
      undefined,
      { requireConfiguredChannel: true },
    );

    mocks.playMp3.mockReset().mockRejectedValue(new Error("กรุณาตั้งค่าห้องแจ้งเตือนเพลงก่อนสั่งเล่นเพลงจากหน้าเว็บ"));
    const mp3Res = await server.app.inject({
      method: "POST",
      url: `/api/guilds/${g1}/music/play/mp3`,
      headers: headers(a),
      payload: { trackId: "00000000-0000-4000-8000-000000000001" },
    });
    expect(mp3Res.statusCode).toBe(400);
    expect(mocks.playMp3).toHaveBeenCalledWith(
      expect.objectContaining({ id: g1 }),
      admin,
      "SameName",
      "00000000-0000-4000-8000-000000000001",
      undefined,
      { requireConfiguredChannel: true },
    );
  });
  it("allows owner to control bot/voice power and admins to toggle bot per guild", async () => {
    const o = session(owner), a = session(admin);
    expect((await server.app.inject({ method: "POST", url: "/api/owner/system/bot", headers: headers(a), payload: { action: "stop" } })).statusCode).toBe(403);
    expect((await server.app.inject({ method: "POST", url: "/api/owner/system/voice", headers: headers(a), payload: { action: "start" } })).statusCode).toBe(403);
    expect(mocks.controlBot).not.toHaveBeenCalled();

    const stopRes = await server.app.inject({ method: "POST", url: "/api/owner/system/bot", headers: headers(o), payload: { action: "stop" } });
    expect(stopRes.statusCode).toBe(200);
    expect(stopRes.json()).toMatchObject({ ok: true, system: { bot: "offline" } });
    expect(mocks.controlBot).toHaveBeenCalledWith("stop");

    const startVoiceRes = await server.app.inject({ method: "POST", url: "/api/owner/system/voice", headers: headers(o), payload: { action: "start" } });
    expect(startVoiceRes.statusCode).toBe(200);
    expect(startVoiceRes.json()).toMatchObject({ ok: true, system: { voice: "online", voiceManaged: true } });
    expect(mocks.controlVoice).toHaveBeenCalledWith("start");

    const disableRes = await server.app.inject({ method: "PATCH", url: `/api/guilds/${g1}/settings`, headers: headers(a), payload: { enabled: false } });
    expect(disableRes.statusCode).toBe(200);
    expect(isGuildBotEnabled(g1)).toBe(false);
    expect(isGuildBotEnabled(g2)).toBe(true);
    expect(mocks.leave).toHaveBeenCalledWith(g1);

    const detail = await server.app.inject({ url: `/api/guilds/${g1}`, headers: headers(a) });
    expect(detail.json().settings.enabled).toBe(false);
    const audits = db.prepare("SELECT action FROM dashboard_audit ORDER BY id ASC").all().map((r: any) => r.action);
    expect(audits).toContain("system.bot.stop");
    expect(audits).toContain("system.voice.start");
    expect(audits).toContain("guild.toggle");
  });
  it("protects voice say endpoint with guild auth/CSRF/validation and records audit", async () => {
    const a = session(admin);
    expect((await server.app.inject({ method: "POST", url: `/api/guilds/${g2}/voice/say`, headers: headers(a), payload: { text: "สวัสดี" } })).statusCode).toBe(403);
    expect((await server.app.inject({ method: "POST", url: `/api/guilds/${g1}/voice/say`, headers: { ...headers(a), "x-csrf-token": "wrong" }, payload: { text: "สวัสดี" } })).statusCode).toBe(403);
    expect((await server.app.inject({ method: "POST", url: `/api/guilds/${g1}/voice/say`, headers: headers(a), payload: { text: "   " } })).statusCode).toBe(400);
    expect((await server.app.inject({ method: "POST", url: `/api/guilds/${g1}/voice/say`, headers: headers(a), payload: { text: "ก".repeat(501) } })).statusCode).toBe(400);
    expect((await server.app.inject({ method: "POST", url: `/api/guilds/${g1}/voice/say`, headers: headers(a), payload: { text: "สวัสดี", extra: true } })).statusCode).toBe(400);
    expect(mocks.speak).not.toHaveBeenCalled();

    mocks.speak.mockResolvedValue({
      text: "สวัสดีครับ",
      channelId: "vc-1",
      channelName: "Chill",
      mode: "tts",
      autoJoined: true,
      queuedSentences: 1,
      queueLength: 1,
    });
    const okRes = await server.app.inject({
      method: "POST",
      url: `/api/guilds/${g1}/voice/say`,
      headers: headers(a),
      payload: { text: "สวัสดีครับ" },
    });
    expect(okRes.statusCode).toBe(200);
    expect(okRes.json()).toMatchObject({ ok: true, channelName: "Chill", autoJoined: true, queuedSentences: 1 });
    expect(mocks.speak).toHaveBeenCalledWith(
      expect.objectContaining({ id: g1 }),
      admin,
      "สวัสดีครับ",
      { allowExistingChannelWithoutUser: true },
    );
    const audits = db.prepare("SELECT action FROM dashboard_audit ORDER BY id ASC").all().map((r: any) => r.action);
    expect(audits).toContain("voice.say");

    mocks.speak.mockRejectedValue(new Error("ตอนนี้นาโอะกำลังอยู่ในโหมดเล่นเพลง กรุณาใช้ /leave ก่อนค่ะ"));
    const failRes = await server.app.inject({
      method: "POST",
      url: `/api/guilds/${g1}/voice/say`,
      headers: headers(a),
      payload: { text: "สวัสดีครับ" },
    });
    expect(failRes.statusCode).toBe(422);
    expect(failRes.json().error).toContain("โหมดเล่นเพลง");

    mocks.speak.mockRejectedValue(new Error("ECONNREFUSED /secret/path"));
    const upstreamRes = await server.app.inject({
      method: "POST",
      url: `/api/guilds/${g1}/voice/say`,
      headers: headers(a),
      payload: { text: "สวัสดีครับ" },
    });
    expect(upstreamRes.statusCode).toBe(422);
    expect(upstreamRes.json().error).toBe("ไม่สามารถสั่งให้บอทพูดได้");
    expect(upstreamRes.body).not.toContain("/secret/path");
  });
});

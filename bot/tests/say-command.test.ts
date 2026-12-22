import { beforeEach, describe, expect, it, vi } from "vitest";
import { ChannelType, PermissionsBitField } from "discord.js";

const mocks = vi.hoisted(() => ({
  checkHealth: vi.fn(),
  activeVoiceSessions: new Map<string, any>(),
  createdSessions: [] as any[],
}));

vi.mock("../src/voice-client.js", () => ({
  voiceServiceClient: { checkHealth: mocks.checkHealth },
}));

vi.mock("../src/voice/session.js", () => {
  class MockVoiceSession {
    public guildId: string;
    public voiceChannel: any;
    public textChannel: any;
    public mode: string;
    public start = vi.fn().mockResolvedValue(undefined);
    public destroy = vi.fn();
    public speakText = vi.fn().mockReturnValue({ queuedSentences: 1, queueLength: 1 });
    public switchToAiMode = vi.fn().mockImplementation((ch?: any) => {
      this.mode = "ai";
      if (ch) this.textChannel = ch;
    });

    constructor(voiceChannel: any, textChannel?: any, mode: string = "ai") {
      this.guildId = voiceChannel.guild.id;
      this.voiceChannel = voiceChannel;
      this.textChannel = textChannel;
      this.mode = mode;
      mocks.createdSessions.push(this);
    }
  }

  return {
    VoiceSession: MockVoiceSession,
    activeVoiceSessions: mocks.activeVoiceSessions,
  };
});

import {
  MAX_SAY_TEXT_LENGTH,
  sanitizeSayText,
  speakTextInGuild,
} from "../src/services/bot-control.js";
import { sayCommand } from "../src/discord/commands/say.js";
import { joinCommand } from "../src/discord/commands/join.js";

function makeGuild(guildId: string, userVoiceChannel: any = null, hasBotMember = true) {
  const guild: any = {
    id: guildId,
    members: {
      me: hasBotMember ? { id: "bot-1" } : null,
      fetchMe: vi.fn().mockResolvedValue({ id: "bot-1" }),
      fetch: vi.fn().mockResolvedValue({
        voice: { channel: userVoiceChannel },
      }),
    },
  };
  return guild;
}

function makeVoiceChannel(id: string, name: string, guild: any, allowed = true) {
  return {
    id,
    name,
    type: ChannelType.GuildVoice,
    guild,
    permissionsFor: vi.fn().mockReturnValue(
      new PermissionsBitField(
        allowed
          ? [
              PermissionsBitField.Flags.ViewChannel,
              PermissionsBitField.Flags.Connect,
              PermissionsBitField.Flags.Speak,
            ]
          : []
      )
    ),
  };
}

function makeInteraction(guild: any, userId: string, text: string, userVoiceChannel: any = null) {
  return {
    guild,
    guildId: guild?.id ?? null,
    user: { id: userId },
    member: { voice: { channel: userVoiceChannel } },
    channel: { id: "text-1" },
    client: { user: { id: "bot-1" } },
    options: {
      getString: vi.fn().mockReturnValue(text),
    },
    reply: vi.fn().mockResolvedValue(undefined),
    deferReply: vi.fn().mockResolvedValue(undefined),
    editReply: vi.fn().mockResolvedValue(undefined),
  } as any;
}

beforeEach(() => {
  mocks.checkHealth.mockReset().mockResolvedValue(true);
  mocks.activeVoiceSessions.clear();
  mocks.createdSessions.length = 0;
});

describe("sanitizeSayText", () => {
  it("strips Discord mentions, custom emojis, URLs, and code blocks while preserving speech text", () => {
    const raw = "สวัสดี <@!123456789012345678> <#999888777666555444> <@&111222333444555666> <:wave:123> <a:dance:456> https://example.com ```const x=1;``` วันนี้ดีมาก 123";
    expect(sanitizeSayText(raw)).toBe("สวัสดี วันนี้ดีมาก 123");
  });
});

describe("speakTextInGuild", () => {
  it("rejects blank, overlong, or non-speakable text", async () => {
    const guild = makeGuild("g-1");
    await expect(speakTextInGuild(guild, "u-1", "   ")).rejects.toThrow(/กรุณาพิมพ์ข้อความ/);
    await expect(
      speakTextInGuild(guild, "u-1", "ก".repeat(MAX_SAY_TEXT_LENGTH + 1))
    ).rejects.toThrow(/ไม่เกิน 500/);
    await expect(
      speakTextInGuild(guild, "u-1", "<@123456789012345678> https://example.com <:hi:123>")
    ).rejects.toThrow(/ไม่พบข้อความที่สามารถอ่านออกเสียงได้/);
  });

  it("checks voice-service health before auto-joining voice", async () => {
    mocks.checkHealth.mockResolvedValue(false);
    const guild = makeGuild("g-health");
    const vc = makeVoiceChannel("vc-1", "Lounge", guild);
    guild.members.fetch.mockResolvedValue({ voice: { channel: vc } });

    await expect(speakTextInGuild(guild, "u-health", "สวัสดี")).rejects.toThrow(/Voice Service/);
    expect(mocks.createdSessions).toHaveLength(0);
    expect(mocks.activeVoiceSessions.size).toBe(0);
  });

  it("auto-joins caller voice channel in tts mode and speaks verbatim", async () => {
    const guild = makeGuild("g-auto");
    const vc = makeVoiceChannel("vc-1", "Chill Room", guild);
    guild.members.fetch.mockResolvedValue({ voice: { channel: vc } });

    const result = await speakTextInGuild(guild, "u-auto", "สวัสดีครับ");
    expect(mocks.createdSessions).toHaveLength(1);
    expect(mocks.createdSessions[0].mode).toBe("tts");
    expect(mocks.createdSessions[0].start).toHaveBeenCalledOnce();
    expect(mocks.createdSessions[0].speakText).toHaveBeenCalledWith("สวัสดีครับ");
    expect(result).toMatchObject({
      text: "สวัสดีครับ",
      channelId: "vc-1",
      channelName: "Chill Room",
      mode: "tts",
      autoJoined: true,
      queuedSentences: 1,
      queueLength: 1,
    });
  });

  it("enforces same channel for Discord callers but allows web admin override", async () => {
    const guild = makeGuild("g-existing");
    const vc1 = makeVoiceChannel("vc-1", "Room A", guild);
    const vc2 = makeVoiceChannel("vc-2", "Room B", guild);
    const existing = {
      guildId: "g-existing",
      voiceChannel: vc1,
      mode: "ai",
      speakText: vi.fn().mockReturnValue({ queuedSentences: 1, queueLength: 2 }),
    };
    mocks.activeVoiceSessions.set("g-existing", existing);

    guild.members.fetch.mockResolvedValue({ voice: { channel: vc2 } });
    await expect(
      speakTextInGuild(guild, "u-discord", "สวัสดี", { allowExistingChannelWithoutUser: false })
    ).rejects.toThrow(/ห้องเสียงเดียวกับนาโอะ/);

    const webResult = await speakTextInGuild(guild, "u-admin", "ประกาศด่วน", {
      allowExistingChannelWithoutUser: true,
    });
    expect(webResult.autoJoined).toBe(false);
    expect(webResult.mode).toBe("ai");
    expect(existing.speakText).toHaveBeenCalledWith("ประกาศด่วน");
  });

  it("rejects speaking when active session is in music mode", async () => {
    const guild = makeGuild("g-music");
    const vc = makeVoiceChannel("vc-1", "Music Room", guild);
    mocks.activeVoiceSessions.set("g-music", {
      guildId: "g-music",
      voiceChannel: vc,
      mode: "music",
      speakText: vi.fn(),
    });

    await expect(speakTextInGuild(guild, "u-1", "สวัสดี")).rejects.toThrow(/โหมดเล่นเพลง/);
  });
});

describe("/say and /join commands", () => {
  it("replies ephemerally for DM, missing bot member, valid speak, and cooldown", async () => {
    const dmInteraction = makeInteraction(null, "u-say-dm", "hi");
    await sayCommand.execute(dmInteraction);
    expect(dmInteraction.reply).toHaveBeenCalledWith(
      expect.objectContaining({ ephemeral: true })
    );

    const noBotGuild = makeGuild("g-nobot", null, false);
    const noBotInteraction = makeInteraction(noBotGuild, "u-say-nobot", "hi");
    await sayCommand.execute(noBotInteraction);
    expect(noBotInteraction.reply).toHaveBeenCalledWith(
      expect.objectContaining({ ephemeral: true })
    );

    const guild = makeGuild("g-say");
    const vc = makeVoiceChannel("vc-1", "Study", guild);
    guild.members.fetch.mockResolvedValue({ voice: { channel: vc } });
    const okInteraction = makeInteraction(guild, "u-say-ok", "ทดสอบพูด", vc);
    await sayCommand.execute(okInteraction);
    expect(okInteraction.deferReply).toHaveBeenCalledWith({ ephemeral: true });
    expect(okInteraction.editReply).toHaveBeenCalledWith({
      content: expect.stringContaining('เข้าห้อง **Study** (โหมด TTS)'),
    });

    const cooldownInteraction = makeInteraction(guild, "u-say-ok", "ซ้ำทันที", vc);
    await sayCommand.execute(cooldownInteraction);
    expect(cooldownInteraction.reply).toHaveBeenCalledWith(
      expect.objectContaining({
        ephemeral: true,
        content: expect.stringContaining("รอสักครู่"),
      })
    );
  });

  it("upgrades an existing tts session in the same channel to ai mode via /join", async () => {
    const guild = makeGuild("g-upgrade");
    const vc = makeVoiceChannel("vc-1", "Lounge", guild);
    guild.members.fetch.mockResolvedValue({ voice: { channel: vc } });
    const switchToAiMode = vi.fn();
    mocks.activeVoiceSessions.set("g-upgrade", {
      guildId: "g-upgrade",
      voiceChannel: vc,
      mode: "tts",
      switchToAiMode,
    });

    const interaction = makeInteraction(guild, "u-join", "", vc);
    await joinCommand.execute(interaction);

    expect(interaction.deferReply).toHaveBeenCalledOnce();
    expect(switchToAiMode).toHaveBeenCalledWith(interaction.channel);
    expect(interaction.editReply).toHaveBeenCalledWith({
      content: expect.stringContaining("สลับจากโหมด TTS เป็นโหมดคุยเสียง AI"),
    });
  });
});

import { SlashCommandBuilder, ChatInputCommandInteraction, GuildMember, PermissionsBitField } from "discord.js";
import { VoiceSession, activeVoiceSessions } from "../../voice/session.js";
import { joinMemberVoice } from "../../services/bot-control.js";

export const joinCommand = {
  data: new SlashCommandBuilder()
    .setName("join")
    .setDescription("ให้นาโอะเข้าห้องสนทนาเสียงที่คุณอยู่"),

  async execute(interaction: ChatInputCommandInteraction) {
    const member = interaction.member as GuildMember;
    const voiceChannel = member?.voice?.channel;

    if (!voiceChannel) {
      await interaction.reply({
        content: "⚠️ คุณต้องอยู่ในห้องสนทนาเสียง (Voice Channel) ก่อนเรียกใช้นาโอะค่ะ",
        ephemeral: true,
      });
      return;
    }

    // Check bot presence and permissions in this voice channel
    const botMember = voiceChannel.guild.members.me;
    if (!botMember) {
      await interaction.reply({
        content: `⚠️ บอทยังไม่ได้อยู่ในเซิร์ฟเวอร์นี้ในฐานะสมาชิก (Bot Member) ค่ะ\n(ที่อนุมัติไปเป็นเพียงคำสั่งภายนอก App Integration ทำให้บอทไม่มีตัวตนเข้าห้องเสียง)\n\n👉 กรุณาคลิกลิงก์นี้เพื่อเชิญตัวบอทเข้าสู่เซิร์ฟเวอร์:\nhttps://discord.com/oauth2/authorize?client_id=${interaction.client.user?.id}&permissions=8&scope=bot%20applications.commands`,
        ephemeral: true,
      });
      return;
    }

    const perms = voiceChannel.permissionsFor(botMember);
    if (perms) {
      if (!perms.has(PermissionsBitField.Flags.Connect)) {
        await interaction.reply({
          content: `⚠️ นาโอะไม่มีสิทธิ์เชื่อมต่อห้อง **${voiceChannel.name}** ค่ะ (กรุณาให้สิทธิ์ Connect)`,
          ephemeral: true,
        });
        return;
      }
      if (!perms.has(PermissionsBitField.Flags.Speak)) {
        await interaction.reply({
          content: `⚠️ นาโอะไม่มีสิทธิ์พูดในห้อง **${voiceChannel.name}** ค่ะ (กรุณาให้สิทธิ์ Speak)`,
          ephemeral: true,
        });
        return;
      }
    }

    const guildId = interaction.guildId!;
    const existingSession = activeVoiceSessions.get(guildId);
    const switchingFromTts = Boolean(
      existingSession &&
      existingSession.mode === "tts" &&
      existingSession.voiceChannel.id === voiceChannel.id
    );
    if (existingSession && !switchingFromTts) {
      if (existingSession.mode === "music") {
        await interaction.reply({
          content: `⚠️ ตอนนี้นาโอะกำลังอยู่ในโหมดเล่นเพลงที่ห้อง **${existingSession.voiceChannel.name}** ค่ะ กรุณาพิมพ์ \`/leave\` ก่อนเพื่อกลับสู่โหมดคุยเสียง`,
          ephemeral: true,
        });
        return;
      }
      if (existingSession.voiceChannel.id === voiceChannel.id) {
        await interaction.reply({
          content: `นาโอะอยู่ในห้อง **${voiceChannel.name}** อยู่แล้วค่ะ พูดคุยด้วยได้เลย!`,
          ephemeral: true,
        });
        return;
      } else {
        await interaction.reply({
          content: `⚠️ ตอนนี้นาโอะกำลังอยู่ในห้อง **${existingSession.voiceChannel.name}** ค่ะ กรุณาพิมพ์ \`/leave\` ก่อน`,
          ephemeral: true,
        });
        return;
      }
    }

    await interaction.deferReply();

    try {
      await joinMemberVoice(interaction.guild!, interaction.user.id, interaction.channel ?? undefined);

      await interaction.editReply({
        content: switchingFromTts
          ? `🎧 สลับจากโหมด TTS เป็นโหมดคุยเสียง AI ในห้อง **${voiceChannel.name}** เรียบร้อยแล้วค่ะ!\n- เรียกชื่อ **"นาโอะ"** เพื่อคุยได้เลย (ยังใช้ \`/say\` ต่อได้ตามปกติ)\n- พิมพ์ \`/stop\` เพื่อให้นาโอะหยุดพูด หรือ \`/leave\` เพื่อให้ออกจากห้อง`
          : `🎧 นาโอะเข้าร่วมห้อง **${voiceChannel.name}** เรียบร้อยแล้วค่ะ!\n- เรียกชื่อ **"นาโอะ"** เพื่อคุยได้เลย\n- บันทึกข้อความและคำตอบลงในช่องแชทนี้\n- พิมพ์ \`/stop\` เพื่อให้นาโอะหยุดพูด หรือ \`/leave\` เพื่อให้ออกจากห้อง`,
      });
    } catch (err: any) {
      console.error("[JoinCommand] Error joining voice:", err);
      await interaction.editReply({
        content: `❌ ไม่สามารถเข้าร่วมห้องเสียงได้: ${err.message}`,
      });
    }
  },
};

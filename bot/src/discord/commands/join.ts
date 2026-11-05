import { SlashCommandBuilder, ChatInputCommandInteraction, GuildMember } from "discord.js";
import { VoiceSession, activeVoiceSessions } from "../../voice/session.js";

export const joinCommand = {
  data: new SlashCommandBuilder()
    .setName("join")
    .setDescription("ให้นาโอเข้าห้องสนทนาเสียงที่คุณอยู่"),

  async execute(interaction: ChatInputCommandInteraction) {
    const member = interaction.member as GuildMember;
    const voiceChannel = member?.voice?.channel;

    if (!voiceChannel) {
      await interaction.reply({
        content: "⚠️ คุณต้องอยู่ในห้องสนทนาเสียง (Voice Channel) ก่อนเรียกใช้นาโอค่ะ",
        ephemeral: true,
      });
      return;
    }

    const guildId = interaction.guildId!;
    const existingSession = activeVoiceSessions.get(guildId);
    if (existingSession) {
      if (existingSession.voiceChannel.id === voiceChannel.id) {
        await interaction.reply({
          content: `นาโออยู่ในห้อง **${voiceChannel.name}** อยู่แล้วค่ะ พูดคุยด้วยได้เลย!`,
          ephemeral: true,
        });
        return;
      } else {
        await interaction.reply({
          content: `⚠️ ตอนนี้นาโอกำลังอยู่ในห้อง **${existingSession.voiceChannel.name}** ค่ะ กรุณาพิมพ์ \`/leave\` ก่อน`,
          ephemeral: true,
        });
        return;
      }
    }

    await interaction.deferReply();

    try {
      const session = new VoiceSession(voiceChannel, interaction.channel ?? undefined);
      await session.start();
      activeVoiceSessions.set(guildId, session);

      await interaction.editReply({
        content: `🎧 นาโอเข้าร่วมห้อง **${voiceChannel.name}** เรียบร้อยแล้วค่ะ!\n- เรียกชื่อ **"นาโอ"** เพื่อคุยได้เลย\n- บันทึกข้อความและคำตอบลงในช่องแชทนี้\n- พิมพ์ \`/stop\` เพื่อให้นาโอหยุดพูด หรือ \`/leave\` เพื่อให้ออกจากห้อง`,
      });
    } catch (err: any) {
      console.error("[JoinCommand] Error joining voice:", err);
      await interaction.editReply({
        content: `❌ ไม่สามารถเข้าร่วมห้องเสียงได้: ${err.message}`,
      });
    }
  },
};

import { SlashCommandBuilder, ChatInputCommandInteraction } from "discord.js";
import { config } from "../../config.js";
import { getGuildSettings } from "../../memory/history.js";
import { discordDisplayName, memoryContext } from "../../memory/context.js";
import { clearMemories, editMemory, getProfile, importLegacyMemory, legacyMemories, listMemories, noteCandidate,
  pendingQuestion, removeMemory, saveMemory, setAutoMemory, touchProfile } from "../../memory/store.js";

export const memoryCommand = {
  data: new SlashCommandBuilder().setName("memory").setDescription("จัดการความจำของคุณเฉพาะเซิร์ฟเวอร์นี้หรือ DM นี้")
    .addSubcommand((s) => s.setName("view").setDescription("ดูความจำแบบส่วนตัว")
      .addIntegerOption((o) => o.setName("page").setDescription("หน้า").setMinValue(1))
      .addIntegerOption((o) => o.setName("id").setDescription("ดูรายละเอียด ID").setMinValue(1))
      .addBooleanOption((o) => o.setName("legacy").setDescription("ดูข้อมูลเก่าที่ยังไม่ได้กำหนดพื้นที่")))
    .addSubcommand((s) => s.setName("add").setDescription("สั่งให้จำข้อมูล")
      .addStringOption((o) => o.setName("text").setDescription("เรื่องที่ให้จำ").setMaxLength(500).setRequired(true)))
    .addSubcommand((s) => s.setName("edit").setDescription("แก้รายการเดิม")
      .addIntegerOption((o) => o.setName("id").setDescription("ID").setMinValue(1).setRequired(true))
      .addStringOption((o) => o.setName("text").setDescription("ข้อมูลใหม่").setMaxLength(500).setRequired(true)))
    .addSubcommand((s) => s.setName("forget").setDescription("ลืมรายการตาม ID")
      .addIntegerOption((o) => o.setName("id").setDescription("ID").setMinValue(1).setRequired(true)))
    .addSubcommand((s) => s.setName("clear").setDescription("ล้างความจำของคุณในพื้นที่ปัจจุบัน"))
    .addSubcommand((s) => s.setName("auto").setDescription("เปิดหรือปิดการจำอัตโนมัติในพื้นที่นี้")
      .addStringOption((o) => o.setName("state").setDescription("สถานะ").setRequired(true).addChoices({ name: "เปิด", value: "on" }, { name: "ปิด", value: "off" })))
    .addSubcommand((s) => s.setName("import").setDescription("ยืนยันนำข้อมูลเก่าของคุณเข้าพื้นที่นี้")
      .addIntegerOption((o) => o.setName("id").setDescription("ID ข้อมูลเก่าจาก view legacy:true").setMinValue(1).setRequired(true))),
  async execute(interaction: ChatInputCommandInteraction) {
    const sub = interaction.options.getSubcommand();
    const text = interaction.options.getString("text") ?? "";
    const id = interaction.options.getInteger("id");
    const ctx = memoryContext({ guildId: interaction.guildId, channelId: interaction.channelId,
      userId: interaction.user.id, userName: discordDisplayName(interaction.user, interaction.member), text },
      (interaction.guildId ? getGuildSettings(interaction.guildId)?.model : undefined) || config.OLLAMA_MODEL, `command:${interaction.id}`);
    touchProfile(ctx);
    let content: string;
    try {
      if (sub === "view") {
        const legacy = interaction.options.getBoolean("legacy") ?? false;
        const entries = legacy ? legacyMemories(ctx).map((m) => ({ id: m.id, value: m.fact, category: "legacy" })) : listMemories(ctx);
        if (id !== null) {
          const entry = entries.find((m) => m.id === id);
          const details = !legacy ? listMemories(ctx).find((m) => m.id === id) : undefined;
          content = entry ? `ID ${entry.id} [${entry.category}]\n${entry.value}\n${details ? `ที่มา: ${details.sourceId}\nหลักฐาน: ${details.sourceText}\nแก้ไข: ${new Date(details.updatedAt).toISOString()}` : "ข้อมูลเก่า: ยังไม่นำไปใช้จนกว่าจะ import"}` : "ไม่พบรายการของคุณในพื้นที่นี้ค่ะ";
        } else {
          const pages = Math.max(1, Math.ceil(entries.length / 5));
          const page = Math.min(interaction.options.getInteger("page") || 1, pages);
          content = `ความจำ${legacy ? "เก่าที่ยังไม่ใช้งาน" : "ของคุณในพื้นที่นี้"} หน้า ${page}/${pages}\nจำอัตโนมัติ: ${getProfile(ctx).autoEnabled ? "เปิด" : "ปิด"}\n`
            + (entries.slice((page - 1) * 5, page * 5).map((m) => `[${m.id}] (${m.category}) ${m.value.slice(0, 230)}`).join("\n") || "ยังไม่มีข้อมูลค่ะ")
            + (legacy ? "\nนำเข้าเฉพาะรายการที่ถูกต้องด้วย /memory import id:" : "\nดูข้อมูลเก่าด้วย /memory view legacy:true");
        }
      } else if (sub === "add") {
        const result = saveMemory(ctx, noteCandidate(text));
        content = result === "pending" ? pendingQuestion(ctx)! : result === "unchanged" ? "จำเรื่องนี้ไว้อยู่แล้วค่ะ" : "บันทึกความจำแล้วค่ะ";
      } else if (sub === "edit") {
        content = editMemory(ctx, id!, text) ? "แก้ความจำแล้วค่ะ" : "ไม่พบรายการของคุณในพื้นที่นี้ค่ะ";
      } else if (sub === "forget") {
        content = removeMemory(ctx, id!) ? "ลืมรายการนี้แล้วค่ะ" : "ไม่พบรายการของคุณในพื้นที่นี้ค่ะ";
      } else if (sub === "clear") {
        clearMemories(ctx); content = "ล้างความจำของคุณในพื้นที่นี้แล้วค่ะ";
      } else if (sub === "auto") {
        const enabled = interaction.options.getString("state", true) === "on";
        setAutoMemory(ctx, enabled); content = `${enabled ? "เปิด" : "ปิด"}การจำอัตโนมัติในพื้นที่นี้แล้วค่ะ`;
      } else if (sub === "import") {
        content = importLegacyMemory(ctx, id!) ? pendingQuestion(ctx) ?? "นำเข้ารายการเก่าในพื้นที่นี้แล้วค่ะ" : "ไม่พบข้อมูลเก่าที่เป็นของคุณค่ะ";
      } else content = "ไม่รู้จักคำสั่งนี้ค่ะ";
    } catch (err: any) { content = err.message || "จัดการความจำไม่สำเร็จค่ะ"; }
    await interaction.reply({ content: content.slice(0, 1950), ephemeral: true, allowedMentions: { parse: [] } });
  },
};

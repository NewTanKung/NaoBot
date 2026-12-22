import {
  SlashCommandBuilder,
  ChatInputCommandInteraction,
  GuildMember,
  EmbedBuilder,
} from "discord.js";
import { isAdmin } from "../guards.js";
import { globalMCPManager } from "../../llm/mcp/client-manager.js";
import { globalToolRegistry } from "../../llm/tools/registry.js";

export const mcpCommand = {
  data: new SlashCommandBuilder()
    .setName("mcp")
    .setDescription("จัดการและตรวจสอบสถานะ Model Context Protocol (MCP) Servers")
    .setDMPermission(false)
    .addSubcommand((sub) =>
      sub.setName("list").setDescription("ดูรายชื่อเซิร์ฟเวอร์ MCP และเครื่องมือทั้งหมดที่พร้อมใช้งาน")
    )
    .addSubcommand((sub) =>
      sub.setName("reload").setDescription("โหลด config/mcp-servers.json ใหม่ทันที (Hot Reload)")
    ),

  async execute(interaction: ChatInputCommandInteraction) {
    if (!interaction.guild || !isAdmin(interaction.member as GuildMember)) {
      await interaction.reply({
        content: "⚠️ คำสั่งนี้สงวนไว้สำหรับผู้ดูแลระบบ (Admin) เท่านั้นค่ะ",
        ephemeral: true,
      });
      return;
    }

    const subcommand = interaction.options.getSubcommand();

    if (subcommand === "list") {
      await interaction.deferReply({ ephemeral: true });

      const servers = globalMCPManager.listServers();
      const localTools = globalToolRegistry.list({
        channelId: interaction.channelId,
        userId: interaction.user.id,
        userName: interaction.user.username,
        isAdmin: true,
        mode: "text",
      });

      const embed = new EmbedBuilder()
        .setColor(0x3498db)
        .setTitle("🔌 สถานะระบบ MCP และ Tool Registry")
        .setDescription("รายการเครื่องมือที่ NaoBot สามารถเรียกใช้งานได้ในปัจจุบัน:")
        .setTimestamp();

      // 1. External MCP Servers
      if (servers.length === 0) {
        embed.addFields({
          name: "🌐 External MCP Servers (0)",
          value: "ไม่มีเซิร์ฟเวอร์เชื่อมต่อ (ตั้งค่าได้ที่ `config/mcp-servers.json`)",
        });
      } else {
        for (const srv of servers) {
          const statusIcon = srv.status === "connected" ? "🟢 Online" : srv.status === "disabled" ? "⚪ Disabled" : "🔴 Error";
          const toolList = srv.tools.length > 0
            ? srv.tools.map((t) => `• \`${t.name}\`: ${t.description || "No description"}`).join("\n")
            : "ไม่มีเครื่องมือ";

          embed.addFields({
            name: `${statusIcon} Server: ${srv.name}`,
            value: `${srv.error ? `⚠️ Error: ${srv.error}\n` : ""}${toolList}`,
          });
        }
      }

      // 2. Local Tools
      const localToolNames = localTools
        .filter((t) => !t.function.name.includes("__"))
        .map((t) => `• \`${t.function.name}\`: ${t.function.description}`)
        .join("\n");

      embed.addFields({
        name: `⚙️ Local Tools (${localTools.length})`,
        value: localToolNames || "ไม่มีเครื่องมือ",
      });

      await interaction.editReply({ embeds: [embed] });
      return;
    }

    if (subcommand === "reload") {
      await interaction.deferReply({ ephemeral: true });

      try {
        await globalMCPManager.reload();
        const servers = globalMCPManager.listServers();
        const connectedCount = servers.filter((s) => s.status === "connected").length;

        await interaction.editReply({
          content:
            `🔄 **โหลดคอนฟิก MCP ใหม่เรียบร้อยแล้วค่ะ!**\n` +
            `- เซิร์ฟเวอร์ที่พบ: ${servers.length} เซิร์ฟเวอร์\n` +
            `- เชื่อมต่อสำเร็จ: ${connectedCount} เซิร์ฟเวอร์\n` +
            `*(พิมพ์ \`/mcp list\` เพื่อดูเครื่องมือทั้งหมด)*`,
        });
      } catch (err: any) {
        await interaction.editReply({
          content: `❌ เกิดข้อผิดพลาดในการโหลด MCP: ${err.message}`,
        });
      }
      return;
    }
  },
};

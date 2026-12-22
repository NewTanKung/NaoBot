import type { ToolContext } from "./tools/types.js";
import { globalToolRegistry } from "./tools/registry.js";
import type { WorkspaceInfo } from "./tools/workspace-info.js";

export type WorkspaceIntent = "workspace" | "git_status" | "git_log" | "github_connection";

export function getWorkspaceIntent(text: string): WorkspaceIntent | undefined {
  // Requests that also mutate a repository must remain in the authorized tool flow.
  if (/\b(push|pull|fetch|clone|checkout|merge)\b|(?:สร้าง|ลบ|แก้ไข|ย้าย|เปลี่ยน).*(?:repo|ไฟล์|โฟลเดอร์)/i.test(text)) return;
  if (/(?:github|กิตฮับ|กิทฮับ)/i.test(text)
    && /เข้า|เชื่อม|ต่อกับ|ผ่านอะไร|access|connect/i.test(text)) return "github_connection";
  if (/(?:repo|repository|โปรเจกต์|โฟลเดอร์).*(?:เข้าถึง|มีอะไร|อะไรบ้าง|ที่ไหน|ไหนบ้าง)|(?:เข้าถึง|มองเห็น).*(?:repo|โปรเจกต์|โฟลเดอร์)|(?:git|repo).*(?:ทั้งเครื่อง|ทั้งหมดบนเครื่อง|บนเครื่อง)/i.test(text)) return "workspace";
  if (/(?:ประวัติ|commit|git log)/i.test(text) && /ดู|เช็ค|เช็ก|ตรวจ|ล่าสุด|show|log/i.test(text)) return "git_log";
  if (/(?:git|กิต).*(?:status|สถานะ)|(?:ดู|เช็ค|เช็ก|ตรวจ|check|show).*(?:git|กิต)/i.test(text)) return "git_status";
}

interface WorkspaceQueryOptions {
  onToolStart?: (name: string, args: Record<string, unknown>) => Promise<void>;
  onToolFinish?: (name: string, args: Record<string, unknown>, output: string, isError: boolean) => Promise<void>;
}

async function notify(callback: (() => Promise<void>) | undefined): Promise<void> {
  try { await callback?.(); } catch (err) { console.warn("[WorkspaceQuery] Tool status update failed:", err); }
}

export async function runWorkspaceQuery(intent: WorkspaceIntent, ctx: ToolContext, options: WorkspaceQueryOptions): Promise<string> {
  const name = intent === "workspace" || intent === "github_connection" ? "workspace_info" : intent;
  const args = intent === "git_log" ? { limit: 5 } : {};
  await notify(options.onToolStart && (() => options.onToolStart!(name, args)));
  let output: string;
  try {
    ctx.signal?.throwIfAborted();
    output = await globalToolRegistry.call(name, args, ctx);
    ctx.signal?.throwIfAborted();
  } catch (err: any) {
    ctx.signal?.throwIfAborted();
    await notify(options.onToolFinish && (() => options.onToolFinish!(name, args, err.message || String(err), true)));
    return "การตรวจครั้งนี้ไม่สำเร็จค่ะ จึงยังยืนยันข้อมูลโปรเจกต์หรือสถานะ Git ให้ไม่ได้";
  }
  await notify(options.onToolFinish && (() => options.onToolFinish!(name, args, output, false)));
  ctx.signal?.throwIfAborted();
  if (name !== "workspace_info") return `ผลตรวจ Git ของโปรเจกต์นี้:\n${output}`;
  const info = JSON.parse(output) as WorkspaceInfo;
  const scope = info.repositoryRoot
    ? `จากการตรวจครั้งนี้ ยืนยัน Git repo ได้ที่ ${info.repositoryRoot} (${info.projectName}) ค่ะ`
    : `โฟลเดอร์โปรเจกต์ที่ตั้งไว้คือ ${info.projectRoot} แต่ยังตรวจยืนยันว่าเป็น Git repo ไม่ได้ค่ะ`;
  if (intent === "github_connection") {
    const servers = info.mcpServers.filter((server) => server.status === "connected").map((server) => server.name);
    return `${scope}\nMCP ที่เชื่อมอยู่: ${servers.join(", ") || "ไม่มี"}\nการตรวจ Git ในเครื่องยังไม่ยืนยันการเชื่อมต่อหรือสิทธิ์ใช้งานบัญชี GitHub ค่ะ`;
  }
  return `${scope}\nการตรวจนี้ครอบคลุมเฉพาะโปรเจกต์ของบอท ยังไม่ได้สแกน Git repo ทั้งเครื่องค่ะ`;
}

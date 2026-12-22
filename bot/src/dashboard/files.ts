import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { hash } from "./store.js";
import { globalMCPManager } from "../llm/mcp/client-manager.js";

export const projectRoot = fileURLToPath(new URL("../../../", import.meta.url));
let writes: Promise<unknown> = Promise.resolve();
function serial<T>(operation: () => Promise<T>): Promise<T> {
  const pending = writes.then(operation);
  writes = pending.catch(() => {});
  return pending;
}
async function atomic(filename: string, text: string) {
  const temp = `${filename}.${randomUUID()}.tmp`;
  try {
    await fs.writeFile(temp, text, { mode: 0o600 });
    await fs.rename(temp, filename);
  } finally {
    await fs.rm(temp, { force: true }).catch(() => {});
  }
}
export class RevisionConflict extends Error {}
export class DashboardFiles {
  constructor(private root = projectRoot) {}
  private filename(kind: "persona" | "voice") {
    return path.join(this.root, "config", `${kind}.md`);
  }
  async read(kind: "persona" | "voice") {
    const content = await fs.readFile(this.filename(kind), "utf8");
    return { content, revision: hash(content) };
  }
  save(kind: "persona" | "voice", content: string, revision: string) {
    return serial(async () => {
      const previous = await this.read(kind);
      if (previous.revision !== revision)
        throw new RevisionConflict("ไฟล์เปลี่ยนแล้ว กรุณาโหลดใหม่ก่อนบันทึก");
      const backupDir = path.join(this.root, "data", "config-revisions");
      await fs.mkdir(backupDir, { recursive: true });
      await fs.writeFile(
        path.join(backupDir, `${kind}-${Date.now()}-${randomUUID()}.md`),
        previous.content,
        { mode: 0o600 },
      );
      await atomic(this.filename(kind), content);
      return this.read(kind);
    });
  }
  toggleMcp(name: string, enabled: boolean) {
    return serial(async () => {
      const filename = path.join(this.root, "config", "mcp-servers.json");
      const parsed = JSON.parse(await fs.readFile(filename, "utf8"));
      if (!Object.hasOwn(parsed.mcpServers ?? {}, name))
        throw new Error("ไม่พบ MCP server นี้");
      parsed.mcpServers[name].enabled = enabled;
      await atomic(filename, JSON.stringify(parsed, null, 2) + "\n");
      await globalMCPManager.reload();
    });
  }
}

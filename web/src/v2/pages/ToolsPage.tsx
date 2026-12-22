import { Plug, RefreshCw } from "lucide-react";
import type { McpServer } from "../types";
import {
  EmptyState,
  GlassButton,
  GlassToggle,
  StatusBadge,
} from "../components/GlassPrimitives";
import { GlassSurface } from "../components/GlassSurface";

export function ToolsPage({
  loading,
  localTools,
  servers,
  busy,
  onReload,
  onToggle,
}: {
  loading: boolean;
  localTools: { name: string }[];
  servers: McpServer[];
  busy: boolean;
  onReload: () => void;
  onToggle: (name: string, enabled: boolean) => void;
}) {
  return (
    <div className="lg-stack">
      <GlassSurface variant="card" as="section" className="lg-card-pad lg-form-stack">
        <div className="lg-card-head" style={{ marginBottom: 0 }}>
          <div>
            <h2>เครื่องมือภายในบอท</h2>
            <p>เครื่องมือที่ลงทะเบียนพร้อมใช้งานในระบบขณะนี้</p>
          </div>
          <span className="lg-updated numeric">
            {loading ? "กำลังโหลด…" : `${localTools.length} เครื่องมือ`}
          </span>
        </div>
        {loading ? (
          <EmptyState icon={Plug} title="กำลังโหลดเครื่องมือ" />
        ) : (
          <div className="lg-chip-list">
            {localTools.map((tool) => (
              <span className="lg-chip" key={tool.name}>
                {tool.name}
              </span>
            ))}
          </div>
        )}
      </GlassSurface>

      <GlassSurface variant="card" as="section" className="lg-card-pad lg-form-stack">
        <div className="lg-card-head" style={{ marginBottom: 0 }}>
          <div>
            <h2>การเชื่อมต่อ MCP</h2>
            <p>เปิด–ปิดเฉพาะเซิร์ฟเวอร์ที่ตั้งค่าไว้ ค่าลับยังเก็บบนเครื่อง</p>
          </div>
          <GlassButton
            type="button"
            variant="secondary"
            disabled={busy}
            onClick={onReload}
          >
            <RefreshCw size={15} /> โหลดใหม่
          </GlassButton>
        </div>

        {loading ? (
          <EmptyState icon={Plug} title="กำลังโหลด MCP" />
        ) : servers.length ? (
          <div style={{ display: "grid", gap: 12 }}>
            {servers.map((server) => (
              <article className="lg-mcp-card" key={server.name}>
                <div className="lg-mcp-head">
                  <div>
                    <h3>{server.name}</h3>
                    <StatusBadge
                      tone={
                        server.status === "connected"
                          ? "good"
                          : server.status === "error"
                            ? "bad"
                            : "muted"
                      }
                      pulse={server.status === "connected"}
                    >
                      {server.status === "connected"
                        ? "เชื่อมต่อแล้ว"
                        : server.status === "error"
                          ? "เชื่อมต่อไม่สำเร็จ"
                          : "ปิดใช้งาน"}
                    </StatusBadge>
                  </div>
                  <GlassToggle
                    checked={server.status !== "disabled"}
                    disabled={busy}
                    label={`เปิด MCP ${server.name}`}
                    onChange={(enabled) => onToggle(server.name, enabled)}
                  />
                </div>
                {server.tools.length > 0 && (
                  <div className="lg-chip-list">
                    {server.tools.map((tool) => (
                      <span className="lg-chip" key={tool.name}>
                        {tool.name}
                      </span>
                    ))}
                  </div>
                )}
              </article>
            ))}
          </div>
        ) : (
          <EmptyState icon={Plug} title="ยังไม่มี MCP server">
            ตั้งค่าเซิร์ฟเวอร์บนเครื่องแล้วกดโหลดใหม่
          </EmptyState>
        )}
      </GlassSurface>
    </div>
  );
}

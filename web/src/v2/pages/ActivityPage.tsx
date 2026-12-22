import { Activity } from "lucide-react";
import { AUDIT_ACTIONS, formatBangkokTime, PHASES } from "../constants";
import type { Snapshot } from "../types";
import { EmptyState } from "../components/GlassPrimitives";
import { GlassSurface } from "../components/GlassSurface";

export function ActivityPage({
  guildId,
  owner,
  snapshot,
}: {
  guildId: string;
  owner: boolean;
  snapshot: Snapshot | null;
}) {
  const activities =
    snapshot?.activity.filter((row) => row.guildId === guildId) ?? [];
  const audits =
    snapshot?.audit.filter((row) => owner || row.guildId === guildId) ?? [];

  return (
    <div className="lg-stack">
      <GlassSurface variant="card" as="section" className="lg-card-pad">
        <div className="lg-card-head">
          <div>
            <h2>งานล่าสุดในเซิร์ฟเวอร์นี้</h2>
            <p>เฉพาะสถานะการทำงาน ไม่แสดงข้อความสนทนา</p>
          </div>
          <span className="lg-tag">LIVE STATUS</span>
        </div>
        {activities.length ? (
          <div className="lg-activity-list">
            {activities.map((item) => (
              <div className="lg-activity-row" key={item.id}>
                <span className="lg-activity-icon" aria-hidden="true">
                  <Activity size={16} />
                </span>
                <div>
                  <strong>{PHASES[item.phase] ?? item.phase}</strong>
                  <small>{item.tool ?? "ข้อความหรือเสียง"}</small>
                </div>
                <span
                  className="numeric"
                  style={{ color: "var(--muted)", fontSize: "0.78rem" }}
                >
                  {formatBangkokTime(item.startedAt)}
                </span>
              </div>
            ))}
          </div>
        ) : (
          <EmptyState title="ยังไม่มีกิจกรรมในช่วงนี้" />
        )}
      </GlassSurface>

      <GlassSurface variant="card" as="section" className="lg-card-pad">
        <div className="lg-card-head">
          <div>
            <h2>บันทึกการเปลี่ยนค่า</h2>
            <p>ประวัติการตั้งค่าและการจัดการล่าสุด</p>
          </div>
          <span className="lg-tag">AUDIT LOG</span>
        </div>
        {audits.length ? (
          <div className="lg-table-wrap">
            <table className="lg-table">
              <thead>
                <tr>
                  <th>การเปลี่ยนแปลง</th>
                  <th>ผู้ดำเนินการ</th>
                  <th>เวลา</th>
                </tr>
              </thead>
              <tbody>
                {audits.map((row) => (
                  <tr key={row.id}>
                    <td>{AUDIT_ACTIONS[row.action] ?? row.action}</td>
                    <td className="numeric">{row.actor}</td>
                    <td className="numeric">{formatBangkokTime(row.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState title="ยังไม่มีรายการเปลี่ยนค่า" />
        )}
      </GlassSurface>
    </div>
  );
}

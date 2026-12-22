import { useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { SlidersHorizontal, X } from "lucide-react";
import type { PreviewScenario } from "./mockClient";
import { MORPH_SPRING } from "../v2/motion";

const SCENARIOS: { id: PreviewScenario; label: string }[] = [
  { id: "music", label: "Music Playing" },
  { id: "voice", label: "Voice AI" },
  { id: "idle", label: "Idle" },
  { id: "stale", label: "Stale Stream" },
  { id: "error", label: "Error Mode" },
  { id: "empty", label: "Empty Guilds" },
  { id: "login", label: "Login Screen" },
];

export function PreviewDock({
  scenario,
  owner,
  onScenario,
  onOwnerChange,
}: {
  scenario: PreviewScenario;
  owner: boolean;
  onScenario: (next: PreviewScenario) => void;
  onOwnerChange: (next: boolean) => void;
}) {
  const [open, setOpen] = useState(false);

  return (
    <div
      className={`lg-preview-dock ${
        scenario === "music" || scenario === "voice" ? "with-minibar" : ""
      }`}
    >
      <AnimatePresence>
        {open && (
          <motion.div
            className="lg-chrome lg-preview-panel"
            initial={{ opacity: 0, y: 12, scale: 0.94 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 10, scale: 0.95 }}
            transition={MORPH_SPRING}
            role="region"
            aria-label="ตัวควบคุม Preview Sandbox"
          >
            <div className="lg-preview-panel-head">
              <strong>Preview Sandbox</strong>
              <button
                type="button"
                className="lg-icon-btn"
                style={{ minWidth: 28, minHeight: 28 }}
                aria-label="พับแผง Preview"
                onClick={() => setOpen(false)}
              >
                <X size={15} />
              </button>
            </div>
            <div>
              <small style={{ color: "var(--muted)", display: "block", marginBottom: 6 }}>
                จำลองสถานการณ์
              </small>
              <div className="lg-preview-chips">
                {SCENARIOS.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className={`lg-preview-chip ${scenario === item.id ? "active" : ""}`}
                    onClick={() => onScenario(item.id)}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <small style={{ color: "var(--muted)", display: "block", marginBottom: 6 }}>
                สิทธิ์ผู้ใช้งาน
              </small>
              <div className="lg-preview-chips">
                <button
                  type="button"
                  className={`lg-preview-chip ${owner ? "active" : ""}`}
                  onClick={() => onOwnerChange(true)}
                >
                  Owner (เจ้าของบอท)
                </button>
                <button
                  type="button"
                  className={`lg-preview-chip ${!owner ? "active" : ""}`}
                  onClick={() => onOwnerChange(false)}
                >
                  Server Admin
                </button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <button
        type="button"
        className="lg-chrome lg-preview-toggle"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
      >
        <span className="lg-preview-dot" aria-hidden="true" />
        <SlidersHorizontal size={13} aria-hidden="true" />
        <span>Preview</span>
      </button>
    </div>
  );
}

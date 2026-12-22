import { motion } from "motion/react";
import { Save } from "lucide-react";
import type { PromptDocument, PromptKind } from "../types";
import { GLASS_SPRING } from "../motion";
import { computeLineDiff, summarizeDiff } from "../utils/diff";
import { GlassButton, StatusBadge } from "../components/GlassPrimitives";
import { GlassSurface } from "../components/GlassSurface";

export function PersonaPage({
  kind,
  prompt,
  draft,
  dirty,
  busy,
  onSelectKind,
  onDraftChange,
  onRequestSave,
}: {
  kind: PromptKind;
  prompt: PromptDocument | null;
  draft: string;
  dirty: boolean;
  busy: boolean;
  onSelectKind: (next: PromptKind) => void;
  onDraftChange: (value: string) => void;
  onRequestSave: (diffBody: React.ReactNode) => void;
}) {
  const handlePreviewSave = () => {
    if (!prompt) return;
    const lines = computeLineDiff(prompt.content, draft);
    const { added, removed } = summarizeDiff(lines);

    onRequestSave(
      <div>
        <div className="lg-diff-summary">
          <StatusBadge tone="bad">ก่อนแก้ (−{removed} บรรทัด)</StatusBadge>
          <StatusBadge tone="good">หลังแก้ (+{added} บรรทัด)</StatusBadge>
        </div>
        <div className="lg-diff-box" aria-label="เปรียบเทียบความแตกต่างรายบรรทัด">
          {lines.map((line, index) => (
            <div className={`lg-diff-line ${line.type}`} key={index}>
              <span className="ln numeric">{line.oldLine ?? ""}</span>
              <span className="ln numeric">{line.newLine ?? ""}</span>
              <span className="sig">
                {line.type === "add" ? "+" : line.type === "remove" ? "−" : " "}
              </span>
              <span>{line.text || " "}</span>
            </div>
          ))}
        </div>
      </div>,
    );
  };

  return (
    <div className="lg-stack">
      <GlassSurface variant="card" as="section" className="lg-card-pad lg-form-stack">
        <div className="lg-segmented" role="group" aria-label="เลือกไฟล์บุคลิก">
          {(
            [
              { id: "persona", label: "Persona หลัก" },
              { id: "voice", label: "กฎ Voice" },
            ] as const
          ).map((item) => {
            const active = kind === item.id;
            return (
              <button
                key={item.id}
                type="button"
                className={`lg-seg-btn ${active ? "active" : ""}`}
                aria-pressed={active}
                onClick={() => onSelectKind(item.id)}
              >
                {active && (
                  <motion.span
                    layoutId="prompt-kind-pill"
                    transition={GLASS_SPRING}
                    className="lg-seg-pill"
                    aria-hidden="true"
                  />
                )}
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>

        <div className="lg-card-head" style={{ marginBottom: 0 }}>
          <div>
            <h2>{kind === "voice" ? "กฎการคุยผ่านเสียง" : "บุคลิกของนาโอะ"}</h2>
            <p>
              {kind === "voice"
                ? "โหลดเฉพาะ Voice Session ไม่กระทบกฎของแชทข้อความ"
                : "บุคลิกที่ใช้ร่วมกันทั้งข้อความและเสียง"}
            </p>
          </div>
          <span className="lg-tag">OWNER ONLY</span>
        </div>

        <label className="lg-field-group">
          เนื้อหากฎ
          <textarea
            className="lg-field lg-prompt-editor"
            value={draft}
            disabled={!prompt || busy}
            onChange={(event) => onDraftChange(event.target.value)}
            maxLength={64000}
            spellCheck={false}
          />
        </label>

        <div className="lg-form-footer">
          <span>
            {!prompt
              ? "กำลังโหลดไฟล์…"
              : dirty
                ? "มีการแก้ไขที่ยังไม่ได้บันทึก"
                : "ตรงกับไฟล์ที่บันทึกไว้"}
          </span>
          <GlassButton
            type="button"
            variant="primary"
            disabled={busy || !prompt || !draft.trim() || !dirty}
            onClick={handlePreviewSave}
          >
            <Save size={16} />
            ตรวจและบันทึก
          </GlassButton>
        </div>
      </GlassSurface>
    </div>
  );
}

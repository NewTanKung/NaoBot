import { useMemo, useState } from "react";
import {
  ArrowDownToLine,
  ArrowRight,
  Save,
  Search,
  ShieldCheck,
  Trash2,
  X,
} from "lucide-react";
import { formatBangkokDateTime, MEMORY_CATEGORIES } from "../constants";
import type {
  Guild,
  MemoryCategory,
  MemoryEntry,
  MemoryResponse,
} from "../types";
import {
  EmptyState,
  GlassButton,
  GlassToggle,
} from "../components/GlassPrimitives";
import { GlassSurface } from "../components/GlassSurface";

const CATEGORY_FILTERS: { id: "all" | MemoryCategory; label: string }[] = [
  { id: "all", label: "ทั้งหมด" },
  { id: "profile", label: MEMORY_CATEGORIES.profile },
  { id: "preference", label: MEMORY_CATEGORIES.preference },
  { id: "response", label: MEMORY_CATEGORIES.response },
  { id: "project", label: MEMORY_CATEGORIES.project },
];

export function MemoryPage({
  guilds,
  scope,
  memory,
  memoryPage,
  legacy,
  busy,
  onScopeChange,
  onToggleLegacy,
  onPageChange,
  onUpdatePrefs,
  onSaveMemory,
  onConfirmImport,
  onConfirmForget,
  onConfirmClear,
}: {
  guilds: Guild[];
  scope: string;
  memory: MemoryResponse | null;
  memoryPage: number;
  legacy: boolean;
  busy: boolean;
  onScopeChange: (scope: string) => void;
  onToggleLegacy: () => void;
  onPageChange: (page: number) => void;
  onUpdatePrefs: (patch: { think?: boolean; auto?: boolean }) => void;
  onSaveMemory: (text: string, editId: number | null) => Promise<void>;
  onConfirmImport: (entry: MemoryEntry) => void;
  onConfirmForget: (entry: MemoryEntry) => void;
  onConfirmClear: () => void;
}) {
  const [note, setNote] = useState("");
  const [editId, setEditId] = useState<number | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [catFilter, setCatFilter] = useState<"all" | MemoryCategory>("all");

  const visibleEntries = useMemo(() => {
    const rows = memory?.entries ?? [];
    const q = searchQuery.trim().toLowerCase();
    return rows.filter((entry) => {
      if (!legacy && catFilter !== "all" && entry.category !== catFilter) {
        return false;
      }
      if (!q) return true;
      const text = `${entry.value ?? ""} ${entry.fact ?? ""} ${entry.sourceText ?? ""}`.toLowerCase();
      return text.includes(q);
    });
  }, [memory?.entries, legacy, catFilter, searchQuery]);

  return (
    <div className="lg-stack">
      <GlassSurface variant="card" as="section" className="lg-card-pad lg-form-stack">
        <div className="lg-card-head" style={{ marginBottom: 0 }}>
          <div>
            <h2>พื้นที่ของฉัน</h2>
            <p>ความจำส่วนตัวแยกอิสระตาม DM และแต่ละเซิร์ฟเวอร์</p>
          </div>
          <ShieldCheck
            size={20}
            style={{ color: "var(--accent-text)" }}
            aria-hidden="true"
          />
        </div>

        <label className="lg-field-group">
          แยกความจำตามพื้นที่
          <select
            className="lg-field"
            value={scope}
            onChange={(event) => {
              onScopeChange(event.target.value);
              setEditId(null);
              setNote("");
              setSearchQuery("");
              setCatFilter("all");
            }}
          >
            <option value="dm">DM ส่วนตัว</option>
            {guilds.map((row) => (
              <option key={row.id} value={`guild:${row.id}`}>
                {row.name}
              </option>
            ))}
          </select>
        </label>

        <div>
          <div className="lg-pref-row">
            <div>
              <strong>Think Mode</strong>
              <p>ใช้กับคำถามถัดไปเมื่อโมเดลรองรับการคิดเป็นขั้นตอน</p>
            </div>
            <GlassToggle
              checked={memory?.think ?? false}
              label="Think Mode"
              disabled={busy || !memory}
              onChange={(think) => onUpdatePrefs({ think })}
            />
          </div>
          <div className="lg-pref-row">
            <div>
              <strong>จำเรื่องที่เกี่ยวข้องอัตโนมัติ</strong>
              <p>บันทึกข้อเท็จจริงระยะยาวของคุณในพื้นที่นี้</p>
            </div>
            <GlassToggle
              checked={memory?.auto ?? false}
              label="จำอัตโนมัติ"
              disabled={busy || !memory}
              onChange={(auto) => onUpdatePrefs({ auto })}
            />
          </div>
        </div>
      </GlassSurface>

      <GlassSurface variant="card" as="section" className="lg-card-pad lg-form-stack">
        <div className="lg-card-head" style={{ marginBottom: 0 }}>
          <div>
            <h2>
              {legacy ? "ความจำเดิมที่ยังไม่ได้นำเข้า" : "เรื่องที่อยากให้หนูจำ"}
            </h2>
            <p>
              {legacy
                ? "เลือกนำเข้ารายการเก่าเข้ามายังพื้นที่ปัจจุบัน"
                : "เพิ่ม แก้ไข หรือค้นหาความจำของคุณได้ทันที"}
            </p>
          </div>
          <button
            type="button"
            className="lg-text-btn"
            onClick={() => {
              onToggleLegacy();
              setSearchQuery("");
              setCatFilter("all");
            }}
          >
            {legacy ? "ดูความจำปัจจุบัน" : "ดูรายการเดิม"}
            <ArrowRight size={15} />
          </button>
        </div>

        {!legacy && (
          <form
            className="lg-form-stack"
            onSubmit={(event) => {
              event.preventDefault();
              if (!note.trim() || busy) return;
              void onSaveMemory(note.trim(), editId).then(() => {
                setNote("");
                setEditId(null);
              });
            }}
          >
            <label className="lg-field-group">
              {editId ? `แก้ความจำ #${editId}` : "เพิ่มเรื่องที่อยากจำ"}
              <textarea
                className="lg-field"
                maxLength={500}
                rows={3}
                value={note}
                onChange={(event) => setNote(event.target.value)}
                placeholder="เช่น เรียกผมว่าบอส หรือ ผมชอบคำตอบแบบกระชับ"
              />
            </label>
            <div className="lg-button-row">
              <GlassButton
                type="submit"
                variant="primary"
                disabled={busy || !note.trim()}
              >
                <Save size={16} />
                {editId ? "บันทึกการแก้ไข" : "บันทึกความจำ"}
              </GlassButton>
              {editId && (
                <GlassButton
                  type="button"
                  variant="secondary"
                  onClick={() => {
                    setEditId(null);
                    setNote("");
                  }}
                >
                  ยกเลิก
                </GlassButton>
              )}
            </div>
          </form>
        )}

        {(memory?.entries.length ?? 0) > 0 && (
          <div style={{ display: "grid", gap: 10 }}>
            <div className="lg-filter-bar" style={{ marginBottom: 0 }}>
              <div className="lg-search-box">
                <Search size={15} aria-hidden="true" />
                <input
                  type="text"
                  className="lg-field"
                  placeholder="ค้นหาในความจำ..."
                  value={searchQuery}
                  onChange={(event) => setSearchQuery(event.target.value)}
                />
                {searchQuery && (
                  <button
                    type="button"
                    className="lg-icon-btn lg-search-clear"
                    aria-label="ล้างคำค้นหา"
                    onClick={() => setSearchQuery("")}
                  >
                    <X size={14} />
                  </button>
                )}
              </div>
            </div>
            {!legacy && (
              <div className="lg-cat-pills" role="group" aria-label="กรองตามหมวดหมู่">
                {CATEGORY_FILTERS.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className={`lg-cat-pill ${catFilter === item.id ? "active" : ""}`}
                    aria-pressed={catFilter === item.id}
                    onClick={() => setCatFilter(item.id)}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        <div className="lg-memory-list">
          {!memory ? (
            <EmptyState title="กำลังโหลดความจำ">
              โปรดรอสักครู่ขณะดึงรายการของคุณ
            </EmptyState>
          ) : visibleEntries.length ? (
            visibleEntries.map((entry) => (
              <article className="lg-memory-item" key={entry.id}>
                <div>
                  <span className="lg-tag">
                    {legacy
                      ? "รายการเดิม"
                      : entry.category
                        ? MEMORY_CATEGORIES[entry.category]
                        : "ความจำ"}
                  </span>
                  <p>{entry.value ?? entry.fact}</p>
                  {!legacy && entry.updatedAt && (
                    <details>
                      <summary>แหล่งที่มาและเวลา</summary>
                      <small>
                        {entry.sourceId} ·{" "}
                        {formatBangkokDateTime(entry.updatedAt)}
                      </small>
                      {entry.sourceText && <blockquote>{entry.sourceText}</blockquote>}
                    </details>
                  )}
                </div>
                <div className="lg-memory-actions">
                  {legacy ? (
                    <GlassButton
                      type="button"
                      size="sm"
                      variant="secondary"
                      disabled={busy}
                      onClick={() => onConfirmImport(entry)}
                    >
                      <ArrowDownToLine size={14} /> นำเข้า
                    </GlassButton>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="lg-text-btn"
                        onClick={() => {
                          setEditId(entry.id);
                          setNote(entry.value ?? "");
                        }}
                      >
                        แก้ไข
                      </button>
                      <button
                        type="button"
                        className="lg-icon-btn danger"
                        aria-label={`ลืมความจำ ${entry.id}`}
                        disabled={busy}
                        onClick={() => onConfirmForget(entry)}
                      >
                        <Trash2 size={16} />
                      </button>
                    </>
                  )}
                </div>
              </article>
            ))
          ) : memory.entries.length ? (
            <EmptyState icon={Search} title="ไม่พบความจำที่ตรงกับตัวกรอง">
              ลองล้างคำค้นหาหรือเปลี่ยนหมวดหมู่เป็น &ldquo;ทั้งหมด&rdquo;
            </EmptyState>
          ) : (
            <EmptyState title="ยังไม่มีความจำในพื้นที่นี้">
              ความจำของคุณจะไม่ปะปนกับบัญชีหรือเซิร์ฟเวอร์อื่น
            </EmptyState>
          )}
        </div>

        <div className="lg-pagination">
          <span className="numeric">
            {memory?.total ?? 0} รายการ · หน้า {memoryPage}
          </span>
          <div className="lg-button-row">
            <GlassButton
              type="button"
              size="sm"
              variant="secondary"
              disabled={busy || memoryPage === 1}
              onClick={() => onPageChange(memoryPage - 1)}
            >
              ก่อนหน้า
            </GlassButton>
            <GlassButton
              type="button"
              size="sm"
              variant="secondary"
              disabled={busy || !memory || memoryPage * 10 >= memory.total}
              onClick={() => onPageChange(memoryPage + 1)}
            >
              ถัดไป
            </GlassButton>
          </div>
        </div>

        {!legacy && (
          <div>
            <button
              type="button"
              className="lg-text-btn danger"
              disabled={busy || !memory?.total}
              onClick={onConfirmClear}
            >
              ล้างความจำในพื้นที่นี้
            </button>
          </div>
        )}
      </GlassSurface>
    </div>
  );
}

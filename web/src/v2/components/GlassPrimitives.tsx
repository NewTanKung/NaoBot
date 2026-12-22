import React, { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import {
  Activity,
  AlertCircle,
  Bot,
  Check,
  ChevronDown,
  ExternalLink,
  Info,
  PlusCircle,
  Search,
  X,
} from "lucide-react";
import type { DialogConfig, Guild, Me, ToastItem } from "../types";
import { GLASS_SPRING, MORPH_SPRING, TAP_SPRING } from "../motion";

export function Brand() {
  return (
    <div className="lg-brand">
      <span className="lg-brand-mark" aria-hidden="true">
        <Bot size={21} strokeWidth={1.85} />
      </span>
      <span>
        nao<span className="lg-brand-dot">.</span>
        <small>Control Center</small>
      </span>
    </div>
  );
}

export function StatusBadge({
  tone,
  pulse = false,
  children,
}: {
  tone: "good" | "warn" | "bad" | "muted";
  pulse?: boolean;
  children: React.ReactNode;
}) {
  return (
    <span className={`lg-badge ${tone} ${pulse ? "pulse" : ""}`}>
      <span className="lg-badge-dot" aria-hidden="true" />
      {children}
    </span>
  );
}

export function GlassToggle({
  checked,
  onChange,
  label,
  disabled = false,
}: {
  checked: boolean;
  onChange: (value: boolean) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      className={`lg-toggle ${checked ? "on" : ""}`}
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
    >
      <motion.span
        layout
        transition={GLASS_SPRING}
        whileTap={disabled ? undefined : { scale: 1.12 }}
        className="lg-toggle-thumb"
      />
    </button>
  );
}

export function GlassButton({
  variant = "secondary",
  size = "md",
  className = "",
  children,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "danger" | "danger-outline";
  size?: "md" | "sm";
}) {
  return (
    <motion.button
      whileTap={props.disabled ? undefined : { scale: 0.965 }}
      transition={TAP_SPRING}
      className={`lg-btn lg-btn-${variant} ${size === "sm" ? "lg-btn-sm" : ""} ${className}`.trim()}
      {...(props as React.ComponentProps<typeof motion.button>)}
    >
      {children}
    </motion.button>
  );
}

export function GuildAvatar({ guild }: { guild: Guild | undefined }) {
  const [failed, setFailed] = useState(false);
  const source = guild?.icon
    ? `https://cdn.discordapp.com/icons/${encodeURIComponent(guild.id)}/${encodeURIComponent(guild.icon)}.png?size=80`
    : null;
  useEffect(() => setFailed(false), [source]);

  return (
    <span className="lg-avatar" aria-hidden="true">
      {source && !failed ? (
        <img
          src={source}
          alt=""
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
        />
      ) : (
        Array.from(guild?.name ?? "?")[0]
      )}
    </span>
  );
}

export function UserAvatar({ user }: { user: Me["user"] }) {
  const [failed, setFailed] = useState(false);
  const fallbackIndex = (() => {
    try {
      return Number((BigInt(user.id || "0") >> 22n) % 6n);
    } catch {
      return 0;
    }
  })();
  const source = user.avatar
    ? `https://cdn.discordapp.com/avatars/${encodeURIComponent(user.id)}/${encodeURIComponent(user.avatar)}.png?size=80`
    : `https://cdn.discordapp.com/embed/avatars/${fallbackIndex}.png`;
  useEffect(() => setFailed(false), [source]);

  return (
    <span className="lg-avatar round" aria-hidden="true">
      {failed ? (
        Array.from(user.name)[0]
      ) : (
        <img
          src={source}
          alt=""
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
        />
      )}
    </span>
  );
}

export function EmptyState({
  icon: Icon = Activity,
  title,
  children,
}: {
  icon?: typeof Activity;
  title: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="lg-empty">
      <Icon size={24} strokeWidth={1.6} aria-hidden="true" />
      <strong>{title}</strong>
      {children ? <p>{children}</p> : null}
    </div>
  );
}

export function Equalizer({ playing }: { playing: boolean }) {
  return (
    <span className={`lg-eq ${playing ? "playing" : ""}`} aria-hidden="true">
      <span />
      <span />
      <span />
    </span>
  );
}

export function GuildPicker({
  guilds,
  value,
  inviteUrl,
  onChange,
}: {
  guilds: Guild[];
  value: string;
  inviteUrl?: string | null;
  onChange: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const selected = guilds.find((row) => row.id === value);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return guilds;
    return guilds.filter((row) => row.name.toLowerCase().includes(q));
  }, [guilds, query]);

  useEffect(() => {
    if (!open) {
      setQuery("");
      return;
    }
    const timer = requestAnimationFrame(() => {
      rootRef.current
        ?.querySelector<HTMLButtonElement>(
          '[role="menuitemradio"][aria-checked="true"]',
        )
        ?.focus();
    });
    const onPointer = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onPointer);
    return () => {
      cancelAnimationFrame(timer);
      document.removeEventListener("pointerdown", onPointer);
    };
  }, [open]);

  return (
    <div
      className="lg-guild-picker"
      ref={rootRef}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          setOpen(false);
        }
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          setOpen(false);
          triggerRef.current?.focus();
          event.preventDefault();
        }
        if (
          event.key === "ArrowDown" ||
          event.key === "ArrowUp" ||
          event.key === "Home" ||
          event.key === "End"
        ) {
          if (
            document.activeElement?.tagName === "INPUT" &&
            (event.key === "Home" || event.key === "End")
          ) {
            return;
          }
          event.preventDefault();
          if (!open) {
            setOpen(true);
            return;
          }
          const items = Array.from(
            rootRef.current?.querySelectorAll<HTMLButtonElement>(
              '[role="menuitemradio"]',
            ) ?? [],
          );
          if (!items.length) return;
          const index = items.indexOf(
            document.activeElement as HTMLButtonElement,
          );
          const next =
            event.key === "Home"
              ? 0
              : event.key === "End"
                ? items.length - 1
                : (index + (event.key === "ArrowDown" ? 1 : -1) + items.length) %
                  items.length;
          items[next]?.focus();
        }
      }}
    >
      <button
        ref={triggerRef}
        type="button"
        className="lg-guild-trigger"
        aria-label="เลือกเซิร์ฟเวอร์"
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={!guilds.length && !inviteUrl}
        onClick={() => setOpen((prev) => !prev)}
      >
        <GuildAvatar guild={selected} />
        <span className="lg-guild-trigger-text">
          <small>เซิร์ฟเวอร์</small>
          <strong>{selected?.name ?? "ยังไม่มีเซิร์ฟเวอร์"}</strong>
        </span>
        <ChevronDown
          size={15}
          style={{
            transform: open ? "rotate(180deg)" : "rotate(0deg)",
            transition: "transform 180ms cubic-bezier(0.22,1,0.36,1)",
          }}
        />
      </button>
      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: -6, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -4, scale: 0.97 }}
            transition={MORPH_SPRING}
            className="lg-guild-menu"
            role="menu"
            aria-label="เซิร์ฟเวอร์ที่จัดการได้"
          >
            <div className="lg-guild-menu-label">เลือกเซิร์ฟเวอร์</div>
            {guilds.length > 2 && (
              <div className="lg-search-box" style={{ marginBottom: 4 }}>
                <Search size={14} aria-hidden="true" />
                <input
                  type="text"
                  className="lg-field"
                  style={{ minHeight: 34, paddingBlock: 4, fontSize: "0.8rem" }}
                  placeholder="กรองชื่อเซิร์ฟเวอร์..."
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                />
              </div>
            )}
            {filtered.map((row) => (
              <button
                key={row.id}
                type="button"
                className="lg-guild-option"
                role="menuitemradio"
                aria-checked={row.id === value}
                onClick={() => {
                  onChange(row.id);
                  setOpen(false);
                  triggerRef.current?.focus();
                }}
              >
                <GuildAvatar guild={row} />
                <span>{row.name}</span>
                {row.id === value && <Check size={15} aria-hidden="true" />}
              </button>
            ))}
            {!filtered.length && guilds.length > 0 && (
              <div
                style={{
                  padding: "12px 8px",
                  fontSize: "0.78rem",
                  color: "var(--muted)",
                  textAlign: "center",
                }}
              >
                ไม่พบเซิร์ฟเวอร์ที่ค้นหา
              </div>
            )}
            {!guilds.length && (
              <div
                style={{
                  padding: "10px 8px",
                  fontSize: "0.78rem",
                  color: "var(--muted)",
                  textAlign: "center",
                }}
              >
                ยังไม่มีเซิร์ฟเวอร์ที่บอทเข้าร่วม
              </div>
            )}
            {inviteUrl && (
              <div className="lg-guild-menu-footer">
                <a
                  href={inviteUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="lg-guild-add-btn"
                  onClick={() => setOpen(false)}
                >
                  <PlusCircle size={16} aria-hidden="true" />
                  <span>เพิ่มบอทเข้าเซิร์ฟเวอร์</span>
                  <ExternalLink size={13} aria-hidden="true" />
                </a>
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export function GlassDialog({
  config,
  busy,
  onClose,
  onConfirm,
}: {
  config: DialogConfig | null;
  busy: boolean;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const prefersReduced = useReducedMotion();
  useEffect(() => {
    if (!config) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [config, busy, onClose]);

  return (
    <AnimatePresence>
      {config && (
        <motion.div
          className="lg-overlay"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: prefersReduced ? 0.1 : 0.16 }}
          onClick={(event) => {
            if (event.target === event.currentTarget && !busy) onClose();
          }}
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-labelledby="lg-dialog-title"
            className={`lg-dialog ${config.wide ? "wide" : ""}`}
            initial={prefersReduced ? { opacity: 0 } : { opacity: 0, scale: 0.94, y: 12 }}
            animate={prefersReduced ? { opacity: 1 } : { opacity: 1, scale: 1, y: 0 }}
            exit={prefersReduced ? { opacity: 0 } : { opacity: 0, scale: 0.95, y: 8 }}
            transition={prefersReduced ? { duration: 0.1 } : MORPH_SPRING}
          >
            <div className="lg-dialog-head">
              <h2 id="lg-dialog-title">{config.title}</h2>
              <button
                type="button"
                className="lg-icon-btn"
                aria-label="ปิดหน้าต่าง"
                disabled={busy}
                onClick={onClose}
              >
                <X size={18} />
              </button>
            </div>
            <div className="lg-dialog-body">{config.body}</div>
            <div className="lg-dialog-actions">
              <GlassButton
                type="button"
                variant="secondary"
                disabled={busy}
                onClick={onClose}
              >
                {config.cancelLabel ?? "ยกเลิก"}
              </GlassButton>
              <GlassButton
                type="button"
                variant={config.danger ? "danger" : "primary"}
                disabled={busy}
                onClick={onConfirm}
              >
                {config.confirmLabel ?? "ยืนยัน"}
              </GlassButton>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export function ToastStack({
  toasts,
  onDismiss,
}: {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
}) {
  return (
    <div className="lg-toasts" aria-live="polite">
      <AnimatePresence initial={false}>
        {toasts.map((toast) => (
          <motion.div
            key={toast.id}
            layout
            initial={{ opacity: 0, y: -12, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, x: 24, scale: 0.94 }}
            transition={MORPH_SPRING}
            role={toast.tone === "error" ? "alert" : "status"}
            className={`lg-chrome lg-toast ${toast.tone}`}
          >
            {toast.tone === "error" ? (
              <AlertCircle size={18} aria-hidden="true" />
            ) : toast.tone === "info" ? (
              <Info size={18} aria-hidden="true" />
            ) : (
              <Check size={18} aria-hidden="true" />
            )}
            <span>{toast.message}</span>
            <button
              type="button"
              className="lg-icon-btn"
              style={{ minWidth: 30, minHeight: 30 }}
              aria-label="ปิดการแจ้งเตือน"
              onClick={() => onDismiss(toast.id)}
            >
              <X size={15} />
            </button>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}

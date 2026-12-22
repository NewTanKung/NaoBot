import { motion } from "motion/react";
import { Menu, Monitor, Moon, Search, Sun } from "lucide-react";
import { getPageMeta } from "../constants";
import type { PageId, Snapshot, ThemeMode } from "../types";
import { GLASS_SPRING } from "../motion";
import { StatusBadge } from "./GlassPrimitives";

const THEME_OPTIONS: { id: ThemeMode; label: string; icon: typeof Sun }[] = [
  { id: "light", label: "โหมดสว่าง", icon: Sun },
  { id: "auto", label: "ตามระบบ", icon: Monitor },
  { id: "dark", label: "โหมดมืด", icon: Moon },
];

export function Topbar({
  page,
  snapshot,
  stale,
  theme,
  onThemeChange,
  onOpenCommand,
  onOpenMobileMenu,
}: {
  page: PageId;
  snapshot: Snapshot | null;
  stale: boolean;
  theme: ThemeMode;
  onThemeChange: (mode: ThemeMode) => void;
  onOpenCommand: () => void;
  onOpenMobileMenu: () => void;
}) {
  const meta = getPageMeta(page);
  const isOnline = Boolean(snapshot?.discord && !stale);

  return (
    <header className="lg-chrome lg-topbar">
      <div className="lg-breadcrumb">
        <button
          type="button"
          className="lg-icon-btn lg-mobile-menu-btn"
          aria-label="เปิดเมนู"
          onClick={onOpenMobileMenu}
        >
          <Menu size={20} />
        </button>
        <span className="lg-crumb-parent">{meta.groupLabel}</span>
        <span className="lg-crumb-slash" aria-hidden="true" style={{ opacity: 0.45 }}>
          /
        </span>
        <strong>{meta.label}</strong>
      </div>

      <div className="lg-topbar-actions">
        <button
          type="button"
          className="lg-cmd-trigger"
          aria-label="ค้นหาด่วน (Ctrl+K)"
          onClick={onOpenCommand}
        >
          <Search size={14} aria-hidden="true" />
          <span className="lg-cmd-label">ค้นหาด่วน</span>
          <span className="lg-kbd" aria-hidden="true">
            Ctrl K
          </span>
        </button>

        <div className="lg-theme-group" role="group" aria-label="เลือกธีมหน้าจอ">
          {THEME_OPTIONS.map((item) => {
            const Icon = item.icon;
            const active = theme === item.id;
            return (
              <button
                key={item.id}
                type="button"
                className={`lg-theme-btn ${active ? "active" : ""}`}
                aria-label={item.label}
                aria-pressed={active}
                title={item.label}
                onClick={() => onThemeChange(item.id)}
              >
                {active && (
                  <motion.span
                    layoutId="theme-glass-pill"
                    transition={GLASS_SPRING}
                    className="lg-theme-pill"
                    aria-hidden="true"
                  />
                )}
                <Icon size={14} />
              </button>
            );
          })}
        </div>

        <StatusBadge
          tone={!snapshot ? "muted" : stale ? "warn" : isOnline ? "good" : "bad"}
          pulse={isOnline}
        >
          {!snapshot
            ? "กำลังเชื่อมต่อ"
            : stale
              ? "กำลังเชื่อมต่อใหม่"
              : snapshot.discord
                ? "บอทออนไลน์"
                : "บอทออฟไลน์"}
        </StatusBadge>
      </div>
    </header>
  );
}

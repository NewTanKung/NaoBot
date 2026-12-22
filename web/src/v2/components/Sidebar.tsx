import React from "react";
import { AnimatePresence, motion } from "motion/react";
import { LogOut, Menu, ShieldCheck, X } from "lucide-react";
import { PAGES } from "../constants";
import type { Guild, Me, PageId } from "../types";
import { GLASS_SPRING, MORPH_SPRING } from "../motion";
import { Brand, GuildPicker, UserAvatar } from "./GlassPrimitives";

const MOBILE_DOCK_IDS: PageId[] = ["overview", "music", "voice", "memory"];

export function Sidebar({
  me,
  guilds,
  guildId,
  inviteUrl,
  page,
  mobileOpen,
  onSelectGuild,
  onNavigate,
  onToggleMobile,
  onLogout,
}: {
  me: Me;
  guilds: Guild[];
  guildId: string;
  inviteUrl?: string | null;
  page: PageId;
  mobileOpen: boolean;
  onSelectGuild: (id: string) => void;
  onNavigate: (next: PageId) => void;
  onToggleMobile: (open: boolean) => void;
  onLogout: () => void;
}) {
  const allowedPages = PAGES.filter((item) => !item.ownerOnly || me.owner);

  const renderNavItems = (pillLayoutId: string) => {
    let lastGroup = "";
    return allowedPages.map((item) => {
      const showGroup = item.group !== lastGroup;
      lastGroup = item.group;
      const active = page === item.id;
      const Icon = item.icon;
      return (
        <React.Fragment key={item.id}>
          {showGroup && (
            <div className="lg-nav-group-label">{item.groupLabel}</div>
          )}
          <button
            type="button"
            aria-current={active ? "page" : undefined}
            className={`lg-nav-item ${active ? "selected" : ""}`}
            onClick={() => onNavigate(item.id)}
          >
            {active && (
              <motion.span
                layoutId={pillLayoutId}
                transition={GLASS_SPRING}
                className="lg-nav-pill"
                aria-hidden="true"
              />
            )}
            <Icon size={18} strokeWidth={active ? 2.1 : 1.75} />
            <span>{item.label}</span>
            {active && <span className="lg-nav-active-dot" aria-hidden="true" />}
          </button>
        </React.Fragment>
      );
    });
  };

  return (
    <>
      <aside className="lg-chrome lg-sidebar" aria-label="แถบนำทางหลัก">
        <div className="lg-sidebar-brand">
          <Brand />
        </div>
        <GuildPicker
          guilds={guilds}
          value={guildId}
          inviteUrl={inviteUrl}
          onChange={onSelectGuild}
        />
        <nav aria-label="เมนูหลัก">{renderNavItems("desktop-nav-pill")}</nav>
        <div className="lg-sidebar-footer">
          <div className="lg-privacy-pill">
            <ShieldCheck size={16} style={{ marginTop: 2 }} aria-hidden="true" />
            <span>
              <strong>สิทธิ์แยกตามเซิร์ฟเวอร์</strong>
              ความจำส่วนตัวเป็นของคุณเสมอ
            </span>
          </div>
          <div className="lg-user-row">
            <UserAvatar user={me.user} />
            <div className="lg-user-meta">
              <strong>{me.user.name}</strong>
              <small>{me.owner ? "เจ้าของบอท" : "แอดมินเซิร์ฟเวอร์"}</small>
            </div>
            <button
              type="button"
              className="lg-icon-btn"
              aria-label="ออกจากระบบ"
              onClick={onLogout}
            >
              <LogOut size={17} />
            </button>
          </div>
        </div>
      </aside>

      {/* Mobile Floating Bottom Glass Dock */}
      <nav
        className="lg-chrome lg-mobile-dock"
        aria-label="ทางลัดมือถือ"
      >
        {MOBILE_DOCK_IDS.map((id) => {
          const item = PAGES.find((p) => p.id === id)!;
          const Icon = item.icon;
          const active = page === id && !mobileOpen;
          return (
            <button
              key={id}
              type="button"
              className={`lg-dock-item ${active ? "active" : ""}`}
              aria-current={active ? "page" : undefined}
              onClick={() => {
                onToggleMobile(false);
                onNavigate(id);
              }}
            >
              {active && (
                <motion.span
                  layoutId="mobile-dock-pill"
                  transition={GLASS_SPRING}
                  className="lg-dock-pill"
                  aria-hidden="true"
                />
              )}
              <Icon size={19} strokeWidth={active ? 2.15 : 1.75} />
              <span>{item.shortLabel}</span>
            </button>
          );
        })}
        <button
          type="button"
          className={`lg-dock-item ${mobileOpen ? "active" : ""}`}
          aria-expanded={mobileOpen}
          aria-label="เมนูทั้งหมด"
          onClick={() => onToggleMobile(!mobileOpen)}
        >
          {mobileOpen && (
            <motion.span
              layoutId="mobile-dock-pill"
              transition={GLASS_SPRING}
              className="lg-dock-pill"
              aria-hidden="true"
            />
          )}
          <Menu size={19} />
          <span>เมนู</span>
        </button>
      </nav>

      {/* Mobile Slide-Over Glass Drawer */}
      <AnimatePresence>
        {mobileOpen && (
          <>
            <motion.button
              type="button"
              className="lg-drawer-scrim"
              aria-label="ปิดเมนู"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => onToggleMobile(false)}
            />
            <motion.aside
              className="lg-chrome lg-mobile-drawer"
              aria-label="เมนูนำทางมือถือ"
              initial={{ x: "-108%", opacity: 0.6 }}
              animate={{ x: 0, opacity: 1 }}
              exit={{ x: "-108%", opacity: 0.6 }}
              transition={MORPH_SPRING}
            >
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  padding: "0 4px 16px",
                }}
              >
                <Brand />
                <button
                  type="button"
                  className="lg-icon-btn"
                  aria-label="ปิดเมนู"
                  onClick={() => onToggleMobile(false)}
                >
                  <X size={19} />
                </button>
              </div>
              <GuildPicker
                guilds={guilds}
                value={guildId}
                inviteUrl={inviteUrl}
                onChange={(id) => {
                  onSelectGuild(id);
                  onToggleMobile(false);
                }}
              />
              <nav aria-label="เมนูหลักมือถือ">
                {renderNavItems("drawer-nav-pill")}
              </nav>
              <div className="lg-sidebar-footer">
                <div className="lg-user-row">
                  <UserAvatar user={me.user} />
                  <div className="lg-user-meta">
                    <strong>{me.user.name}</strong>
                    <small>{me.owner ? "เจ้าของบอท" : "แอดมินเซิร์ฟเวอร์"}</small>
                  </div>
                  <button
                    type="button"
                    className="lg-icon-btn"
                    aria-label="ออกจากระบบ"
                    onClick={onLogout}
                  >
                    <LogOut size={17} />
                  </button>
                </div>
              </div>
            </motion.aside>
          </>
        )}
      </AnimatePresence>
    </>
  );
}

import {
  ArrowRight,
  Bot,
  FolderHeart,
  MessageSquare,
  Settings2,
  ShieldCheck,
} from "lucide-react";
import { motion } from "motion/react";
import { MORPH_SPRING } from "../motion";
import { Brand } from "../components/GlassPrimitives";
import { GlassSurface } from "../components/GlassSurface";
import { SiteFooter } from "../components/SiteFooter";

export function LoginPage({
  loginReady,
  error,
  onPreviewLogin,
}: {
  loginReady: boolean;
  error: string;
  onPreviewLogin?: () => void;
}) {
  return (
    <main className="lg-login-page">
      <header className="lg-login-header">
        <Brand />
        <span className="lg-tag">DISCORD DASHBOARD</span>
      </header>
      <div className="lg-login-main">
        <motion.div
          className="lg-login-grid"
          initial={{ opacity: 0, y: 14, scale: 0.985 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={MORPH_SPRING}
        >
          <GlassSurface variant="chrome" className="lg-login-card" as="section">
            <span className="lg-login-symbol" aria-hidden="true">
              <Bot size={28} strokeWidth={1.7} />
            </span>
            <div>
              <h1>
                ดูแลนาโอะ
                <br />
                <span>จากที่เดียว</span>
              </h1>
              <p style={{ marginTop: 10, fontSize: "0.9rem" }}>
                เลือกโมเดล จัดการเสียง ควบคุมคิวเพลง และดูแลความจำของคุณ
                ด้วยบัญชี Discord ที่ใช้อยู่
              </p>
            </div>
            {onPreviewLogin ? (
              <button
                type="button"
                className="lg-btn lg-btn-primary lg-login-btn"
                onClick={onPreviewLogin}
              >
                <MessageSquare size={19} />
                เข้าสู่ระบบด้วย Discord (จำลอง)
                <ArrowRight size={17} />
              </button>
            ) : (
              <a
                className={`lg-btn lg-btn-primary lg-login-btn ${!loginReady ? "disabled" : ""}`}
                href={loginReady ? "/auth/discord" : undefined}
                aria-disabled={!loginReady}
              >
                <MessageSquare size={19} />
                เข้าสู่ระบบด้วย Discord
                <ArrowRight size={17} />
              </a>
            )}
            {!loginReady && (
              <div className="lg-banner warning" style={{ marginBottom: 0 }}>
                <span>ระบบเข้าสู่ระบบยังไม่พร้อม กรุณารอสักครู่แล้วโหลดหน้าเว็บใหม่</span>
              </div>
            )}
            {error && (
              <div role="alert" className="lg-banner error" style={{ marginBottom: 0 }}>
                <span>{error}</span>
              </div>
            )}
            <div className="lg-login-note">
              <ShieldCheck size={15} />
              สำหรับแอดมินเซิร์ฟเวอร์และเจ้าของบอทเท่านั้น
            </div>
          </GlassSurface>

          <GlassSurface variant="card" className="lg-login-features" as="section">
            <div className="lg-login-feature">
              <span className="lg-login-feature-icon" aria-hidden="true">
                <Settings2 size={18} />
              </span>
              <div>
                <strong>ค่าของเซิร์ฟเวอร์</strong>
                <small>โมเดล Ollama ห้องแชท เสียงพูด และคลังเพลง MP3 ที่ใช้ร่วมกัน</small>
              </div>
            </div>
            <div className="lg-login-feature">
              <span className="lg-login-feature-icon" aria-hidden="true">
                <FolderHeart size={18} />
              </span>
              <div>
                <strong>ความจำของคุณ</strong>
                <small>แยกตามบัญชี เซิร์ฟเวอร์ และ DM ปิดการจำอัตโนมัติได้ตลอดเวลา</small>
              </div>
            </div>
            <div className="lg-login-feature">
              <span className="lg-login-feature-icon" aria-hidden="true">
                <ShieldCheck size={18} />
              </span>
              <div>
                <strong>สิทธิ์จาก Discord</strong>
                <small>แสดงเฉพาะเซิร์ฟเวอร์ที่คุณมีสิทธิ์จัดการ</small>
              </div>
            </div>
          </GlassSurface>
        </motion.div>
      </div>
      <SiteFooter />
    </main>
  );
}

import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ExternalLink, X } from "lucide-react";
import { MORPH_SPRING } from "../motion";
import { GlassButton } from "./GlassPrimitives";

export function SiteFooter() {
  const [privacyOpen, setPrivacyOpen] = useState(false);

  useEffect(() => {
    if (!privacyOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setPrivacyOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [privacyOpen]);

  return (
    <>
      <footer className="lg-footer">
        <span>
          ©{" "}
          {new Intl.DateTimeFormat("en", {
            timeZone: "Asia/Bangkok",
            year: "numeric",
          }).format(Date.now())}{" "}
          NaoBot. All rights reserved.
        </span>
        <nav aria-label="ลิงก์ท้ายเว็บไซต์">
          <button type="button" onClick={() => setPrivacyOpen(true)}>
            Privacy Policy
          </button>
          <a
            href="https://discord.com/users/675493044279312384"
            target="_blank"
            rel="noopener noreferrer"
          >
            Report Issue <ExternalLink size={12} />
          </a>
        </nav>
      </footer>

      <AnimatePresence>
        {privacyOpen && (
          <motion.div
            className="lg-overlay"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={(event) => {
              if (event.target === event.currentTarget) setPrivacyOpen(false);
            }}
          >
            <motion.div
              role="dialog"
              aria-modal="true"
              aria-label="Privacy Policy"
              className="lg-dialog"
              initial={{ opacity: 0, scale: 0.94, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 8 }}
              transition={MORPH_SPRING}
            >
              <div className="lg-dialog-head">
                <h2>Privacy Policy</h2>
                <button
                  type="button"
                  className="lg-icon-btn"
                  aria-label="ปิดนโยบายความเป็นส่วนตัว"
                  onClick={() => setPrivacyOpen(false)}
                >
                  <X size={18} />
                </button>
              </div>
              <div className="lg-dialog-body lg-privacy-content">
                <p>ข้อมูลความเป็นส่วนตัวสำหรับ NaoBot และ Dashboard นี้</p>
                <h3>ข้อมูลที่ใช้</h3>
                <p>
                  เราใช้ Discord User ID ชื่อ รูปโปรไฟล์ และรายชื่อเซิร์ฟเวอร์เพื่อตรวจสิทธิ์และแสดงบัญชีของคุณ
                  การเข้าสู่ระบบขอสิทธิ์ identify และ guilds ผ่าน Discord OAuth
                </p>
                <h3>การเข้าสู่ระบบ</h3>
                <p>
                  เว็บใช้คุกกี้สำหรับเซสชันและตรวจสอบการเข้าสู่ระบบ เซสชันมีอายุสูงสุด 8 ชั่วโมง
                  OAuth tokens เก็บเข้ารหัสฝั่งเซิร์ฟเวอร์และไม่ส่งให้หน้าเว็บ
                </p>
                <h3>บทสนทนาและความจำ</h3>
                <p>
                  บอทจัดเก็บบริบทสนทนาและความจำในฐานข้อมูลของบอท ความจำแยกตามบัญชี เซิร์ฟเวอร์ และ DM
                  คุณดู แก้ ลบ และปิดการจำอัตโนมัติได้ในเมนูความจำของฉัน การล้างบทสนทนาไม่ได้ล้างความจำระยะยาว
                </p>
                <h3>บริการที่เกี่ยวข้อง</h3>
                <p>
                  เว็บไซต์ให้บริการผ่าน Cloudflare และใช้ Discord สำหรับยืนยันตัวตน
                  การประมวลผลคำถามอาจใช้โมเดลและเครื่องมือที่เจ้าของบอทตั้งค่าไว้ Dashboard
                  แสดงสถานะงานโดยไม่แสดงบทสนทนาหรือผลเครื่องมือดิบ
                </p>
                <h3>ติดต่อเจ้าของ</h3>
                <p>
                  หากต้องการสอบถามเรื่องข้อมูลหรือแจ้งปัญหา ให้ติดต่อเจ้าของบอทผ่าน{" "}
                  <a
                    href="https://discord.com/users/675493044279312384"
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Discord
                  </a>{" "}
                  โปรดไม่ส่งรหัสผ่านหรือโทเคนในรายงานปัญหา
                </p>
              </div>
              <div className="lg-dialog-actions">
                <GlassButton
                  type="button"
                  variant="secondary"
                  onClick={() => setPrivacyOpen(false)}
                >
                  ปิด
                </GlassButton>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}

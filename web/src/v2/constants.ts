import {
  Activity,
  AudioLines,
  FileText,
  FolderHeart,
  LayoutDashboard,
  Music,
  Plug,
  Settings2,
} from "lucide-react";
import type { MemoryCategory, PageId } from "./types";

export type PageMeta = {
  id: PageId;
  label: string;
  shortLabel: string;
  group: "server" | "personal" | "owner";
  groupLabel: string;
  eyebrow: string;
  description: string;
  icon: typeof LayoutDashboard;
  ownerOnly?: boolean;
};

export const PAGES: PageMeta[] = [
  {
    id: "overview",
    label: "ภาพรวม",
    shortLabel: "ภาพรวม",
    group: "server",
    groupLabel: "เซิร์ฟเวอร์",
    eyebrow: "",
    description: "สถานะบริการ ค่าที่กำลังใช้ และทางลัดควบคุมด่วน",
    icon: LayoutDashboard,
  },
  {
    id: "settings",
    label: "ตั้งค่าเซิร์ฟเวอร์",
    shortLabel: "ตั้งค่า",
    group: "server",
    groupLabel: "เซิร์ฟเวอร์",
    eyebrow: "",
    description: "เลือกโมเดลและห้องที่นาโอะจะตอบอัตโนมัติ",
    icon: Settings2,
  },
  {
    id: "voice",
    label: "ห้องเสียง",
    shortLabel: "เสียง",
    group: "server",
    groupLabel: "เซิร์ฟเวอร์",
    eyebrow: "",
    description: "เลือกเสียงพูดและจัดการห้องสนทนาเสียง",
    icon: AudioLines,
  },
  {
    id: "music",
    label: "เพลง",
    shortLabel: "เพลง",
    group: "server",
    groupLabel: "เซิร์ฟเวอร์",
    eyebrow: "",
    description: "ควบคุมคิว YouTube และคลังเพลง MP3 ของเซิร์ฟเวอร์",
    icon: Music,
  },
  {
    id: "activity",
    label: "กิจกรรม",
    shortLabel: "กิจกรรม",
    group: "server",
    groupLabel: "เซิร์ฟเวอร์",
    eyebrow: "",
    description: "สถานะงานล่าสุดและประวัติการเปลี่ยนค่า",
    icon: Activity,
  },
  {
    id: "memory",
    label: "ความจำของฉัน",
    shortLabel: "ความจำ",
    group: "personal",
    groupLabel: "ข้อมูลของฉัน",
    eyebrow: "เฉพาะบัญชีของคุณ",
    description: "จัดการเฉพาะความจำและการตั้งค่าของคุณในแต่ละพื้นที่",
    icon: FolderHeart,
  },
  {
    id: "persona",
    label: "บุคลิกและกฎเสียง",
    shortLabel: "บุคลิก",
    group: "owner",
    groupLabel: "ระบบของเจ้าของ",
    eyebrow: "ค่าร่วมของบอท",
    description: "บุคลิกที่ใช้ร่วมกัน กับกฎเสียงที่โหลดเฉพาะตอนคุยจริง",
    icon: FileText,
    ownerOnly: true,
  },
  {
    id: "tools",
    label: "เครื่องมือและ MCP",
    shortLabel: "เครื่องมือ",
    group: "owner",
    groupLabel: "ระบบของเจ้าของ",
    eyebrow: "ค่าร่วมของบอท",
    description: "เครื่องมือของบอทและเซิร์ฟเวอร์ MCP ที่เชื่อมต่อ",
    icon: Plug,
    ownerOnly: true,
  },
];

export const PHASES: Record<string, string> = {
  preparing: "เตรียมคำตอบ",
  loading: "รอโมเดล",
  thinking: "กำลังคิด",
  summarizing: "สรุปคำตอบ",
  searching: "ค้นข้อมูล",
  tool: "ใช้เครื่องมือ",
  answering: "กำลังตอบ",
  done: "เสร็จแล้ว",
  error: "ผิดพลาด",
  cancelled: "หยุดแล้ว",
};

export const AUDIT_ACTIONS: Record<string, string> = {
  "guild.settings": "อัปเดตการตั้งค่าเซิร์ฟเวอร์",
  "guild.toggle": "เปิด/ปิดบอทในเซิร์ฟเวอร์",
  "system.bot.start": "เปิดบอท Discord",
  "system.bot.stop": "ปิดบอท Discord",
  "system.bot.restart": "รีสตาร์ทบอท Discord",
  "system.voice.start": "เปิด Voice Service",
  "system.voice.stop": "ปิด Voice Service",
  "system.voice.restart": "รีสตาร์ท Voice Service",
  "voice.settings": "เปลี่ยนเสียง",
  "voice.join": "เข้าห้องเสียง",
  "voice.leave": "ออกจากห้องเสียง",
  "voice.stop": "หยุดพูด",
  "voice.say": "สั่งบอทพูด (TTS)",
  "music.upload": "อัปโหลดเพลง MP3",
  "music.delete": "ลบเพลง MP3",
  "music.play": "สั่งเล่นเพลง",
  "music.control": "ควบคุมการเล่นเพลง",
  "music.channel": "ตั้งค่าห้องแจ้งเตือนเพลง",
  "conversation.reset": "ล้างบริบทสนทนา",
  "mcp.reload": "โหลด MCP ใหม่",
  "mcp.toggle": "เปลี่ยนสถานะ MCP",
  "prompt.persona": "แก้บุคลิก",
  "prompt.voice": "แก้กฎเสียง",
  "memory.add": "เพิ่มความจำ",
  "memory.edit": "แก้ความจำ",
  "memory.forget": "ลืมความจำ",
  "memory.clear": "ล้างความจำ",
  "memory.import": "นำเข้าความจำ",
  "preferences.update": "ตั้งค่าข้อมูลส่วนตัว",
};

export const MEMORY_CATEGORIES: Record<MemoryCategory, string> = {
  profile: "ชื่อและโปรไฟล์",
  preference: "ความชอบ",
  response: "วิธีตอบ",
  project: "งานและโปรเจกต์",
};

export const formatBangkokTime = (value: number) =>
  new Intl.DateTimeFormat("th-TH", {
    timeZone: "Asia/Bangkok",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).format(value);

export const formatBangkokDateTime = (value: number) =>
  new Intl.DateTimeFormat("th-TH", {
    timeZone: "Asia/Bangkok",
    dateStyle: "medium",
    timeStyle: "short",
  }).format(value);

export const formatDuration = (sec?: number | null) => {
  if (!sec || !Number.isFinite(sec) || sec <= 0) return "—";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
};

export const formatBytes = (bytes: number) =>
  bytes >= 1024 * 1024
    ? `${(bytes / (1024 * 1024)).toFixed(1)} MB`
    : `${Math.max(1, Math.round(bytes / 1024))} KB`;

export const getPageMeta = (id: PageId) =>
  PAGES.find((item) => item.id === id) ?? PAGES[0];

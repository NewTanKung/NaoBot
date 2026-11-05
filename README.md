# 🤖 NaoBot (นาโอ) — ระบบ LLM บน Discord พิมพ์สั่งได้ & โทรคุยเสียงได้ (Local 100%)

ระบบ AI ผู้ช่วยภาษาไทยชื่อ **"นาโอ" (Nao)** สำหรับ Discord พัฒนาด้วย **Node.js (TypeScript) + Discord.js** และเชื่อมต่อกับ **Python Voice-Service (FastAPI)** โดยประมวลผลทุกอย่างในเครื่องของคุณเอง:
- **LLM:** `qwen3.5:9b` (Ollama)
- **STT (ฟังเสียง):** `faster-whisper` พร้อมโมเดลภาษาไทย (`biodatlab/whisper-th-large-v3-combined`) เร่งความเร็วด้วย GPU NVIDIA (RTX 5060 Ti)
- **TTS (สังเคราะห์เสียง):** สลับได้ 2 เอนจิน:
  - **Piper TTS:** เสียงไทย MMS หญิง/ชาย เร็วมาก ประหยัดสเปก
  - **F5-TTS Thai:** เสียงเป็นธรรมชาติ โคลนเสียงจากคลิป 5–10 วินาทีได้
- **ความจำระยะยาว (Long-Term Memory):** SQLite + ระบบสกัดข้อเท็จจริงของผู้ใช้อัตโนมัติในเบื้องหลัง
- **Tool Registry:** สถาปัตยกรรมปลั๊กอินพร้อมให้ขยายฟังก์ชัน Tool Calling และค้นเว็บในอนาคต

---

## 🎯 ฟีเจอร์หลัก

| ฟีเจอร์ | รายละเอียด |
|---|---|
| **สนทนาด้วยเสียงใน Voice Channel** | บอทเข้าห้องเสียง ฟังผู้ใช้พูด แปลงเสียงเป็นข้อความ สตรีมตอบทีละประโยคเป็นเสียงไทย |
| **Wake Word & โหมดสนทนาต่อเนื่อง** | ตรวจจับคำเรียกชื่อ **"นาโอ"** และเปิดหน้าต่างสนทนาต่อเนื่อง 15 วินาที พูดคุยต่อได้โดยไม่ต้องเรียกชื่อซ้ำ |
| **Barge-in (พูดแทรกได้)** | หากผู้ใช้พูดแทรกขณะที่บอทกำลังพูด นาโอจะหยุดพูดทันทีและยกเลิกคำตอบเดิมเพื่อฟังประโยคใหม่ |
| **พิมพ์คุยในแชทข้อความ** | @mention บอท หรือ DM เพื่อพิมพ์คุยแบบสตรีมข้อความทีละส่วน |
| **Slash Commands ครบวงจร** | `/join`, `/leave`, `/stop`, `/ask`, `/reset`, `/memory`, `/voice`, `/model` |
| **ความจำส่วนบุคคล** | สกัดข้อมูลสำคัญของผู้ใช้ (เช่น ชื่อเล่น, งาน, สิ่งที่ชอบ) บันทึกลง SQLite และนำมาปรับบริบทคำตอบอัตโนมัติ |

---

## 📋 ความต้องการของระบบ (Prerequisites)

1. **Hardware:** แนะนำการ์ดจอ NVIDIA ที่มี VRAM 12GB–16GB ขึ้นไป (เช่น RTX 3060, 4070, 5060 Ti)
2. **Software บนเครื่อง:**
   - [Node.js](https://nodejs.org/) v22+ หรือ v25+
   - [Python](https://www.python.org/) 3.11
   - [uv](https://docs.astral.sh/uv/) (Python package manager)
   - [ffmpeg](https://ffmpeg.org/) (มีอยู่ใน PATH)
   - [Ollama](https://ollama.ai/) ติดตั้งโมเดล `qwen3.5:9b` (`ollama pull qwen3.5:9b`)

---

## 🔑 ขั้นตอนเตรียม Discord Bot Token

1. ไปที่ [Discord Developer Portal](https://discord.com/developers/applications) แล้วกด **New Application** ตั้งชื่อ เช่น `NaoBot`
2. ไปที่แท็บ **Bot**:
   - กด **Reset Token** เพื่อคัดลอก **Bot Token**
   - เลื่อนลงมาที่หัวข้อ **Privileged Gateway Intents** และเปิดใช้งาน:
     - ✅ **Message Content Intent** (จำเป็นสำหรับอ่านข้อความในแชท)
     - ✅ **Server Members Intent**
3. ไปที่แท็บ **OAuth2** -> **URL Generator**:
   - เลือก Scopes: `bot`, `applications.commands`
   - เลือก Bot Permissions:
     - `Connect`, `Speak`, `Use Voice Activity`, `Priority Speaker`
     - `Send Messages`, `Read Message History`, `View Channels`, `Use Slash Commands`
   - คัดลอก URL ด้านล่างไปเปิดในเบราว์เซอร์เพื่อเชิญบอทเข้าเซิร์ฟเวอร์ของคุณ
4. สร้างไฟล์ `.env` ที่โฟลเดอร์หลัก:
   ```bash
   cp .env.example .env
   ```
   ใส่ `DISCORD_TOKEN` และ `DISCORD_CLIENT_ID` ของคุณ

---

## 🚀 วิธีติดตั้งและเริ่มใช้งาน

### 1. ติดตั้งแบบอัตโนมัติ (ครั้งแรก)
เปิด PowerShell ในโฟลเดอร์โปรเจกต์ แล้วรัน:
```powershell
.\scripts\setup.ps1
```
สคริปต์จะทำการ:
1. ติดตั้ง npm packages ของ bot
2. สร้าง Python Virtual Environment ผ่าน `uv`
3. ตรวจสอบสถานะการเชื่อมต่อ GPU และ CUDA
4. ดาวน์โหลดไฟล์โมเดลเสียงไทยของ Piper

### 2. เริ่มรันระบบสำหรับพัฒนา (Local Native)
```powershell
.\scripts\dev.ps1
```
สคริปต์จะเปิด Ollama (หากยังไม่รัน) + เปิด Voice-Service FastAPI (port 8765) + รัน Discord Bot พร้อมกัน เมื่อต้องการปิดให้กด `Ctrl+C`

### 3. รันด้วย Docker Compose
```bash
docker compose up -d
```

---

## 💬 คำสั่ง Slash Commands

| คำสั่ง | สิทธิ์ | การทำงาน |
|---|---|---|
| `/join` | ทุกคน | ให้นาโอเข้าร่วมห้องสนทนาเสียงที่คุณอยู่ |
| `/leave` | ทุกคน | ให้นาโอออกจากห้องเสียง |
| `/stop` | ทุกคน | สั่งให้นาโอหยุดพูดทันที |
| `/ask <ข้อความ>` | ทุกคน | พิมพ์ถามนาโอผ่านคำสั่ง Slash |
| `/reset` | ทุกคน | ล้างประวัติการสนทนาในช่องแชทปัจจุบัน เพื่อเริ่มหัวข้อใหม่ |
| `/memory view` | เจ้าของข้อมูล | ดูข้อเท็จจริงทั้งหมดที่นาโอจดจำเกี่ยวกับคุณ |
| `/memory forget <id>` | เจ้าของข้อมูล | ลบข้อเท็จจริงตาม ID ที่ระบุ |
| `/memory clear` | เจ้าของข้อมูล | ลบข้อมูลความจำทั้งหมดที่นาโอจำเกี่ยวกับคุณ |
| `/voice engine: voice:` | Admin | เปลี่ยนเอนจินเสียง (`piper` หรือ `f5`) และเลือกเสียงพูด |
| `/model name:` | Admin | เปลี่ยนโมเดล Ollama ในเซิร์ฟเวอร์ |

---

## 🎙️ การเพิ่มเสียงโคลนของตัวเอง (F5-TTS Thai)

หากต้องการให้นาโอพูดด้วยเสียงของคุณเองหรือเสียงตัวละครที่ต้องการ:
1. เตรียมไฟล์เสียงบันทึกชัดเจน ไม่มีเสียงเพลงคลอ ความยาวประมาณ **5 ถึง 10 วินาที** ในรูปแบบ WAV 16-bit
2. นำไฟล์เสียงไปวางที่ `data/voices/<ชื่อเสียง>.wav`
3. สร้างไฟล์ข้อความที่มีชื่อตรงกัน `data/voices/<ชื่อเสียง>.txt` บันทึกข้อความที่พูดในคลิปเสียงนั้น
4. ใน Discord ใช้คำสั่ง:
   ```
   /voice engine:f5 name:<ชื่อเสียง>
   ```

---

## 🧩 การเพิ่ม Tool ในอนาคต (Extensible Tool Registry)

ระบบมีโครงสร้าง `ToolRegistry` รองรับการเพิ่มฟังก์ชันได้ทันที เพียงสร้างไฟล์ใน `bot/src/llm/tools/` และลงทะเบียน:

```typescript
import { globalToolRegistry } from "./registry.js";
import { z } from "zod";

globalToolRegistry.register({
  name: "get_weather",
  description: "รายงานสภาพอากาศปัจจุบัน",
  parameters: z.object({
    city: z.string().describe("ชื่อเมือง เช่น Bangkok"),
  }),
  async execute({ city }, ctx) {
    return `สภาพอากาศที่ ${city} วันนี้แจ่มใส อุณหภูมิ 32 องศาเซลเซียส`;
  },
});
```

---

## 🛠️ โครงสร้างโปรเจกต์

```
NaoBot/
├── bot/                       # Node.js + TypeScript (Discord Client)
│   ├── src/
│   │   ├── config.ts          # Zod schema validation
│   │   ├── discord/           # Slash commands & events
│   │   ├── llm/               # Ollama client, sentence splitter, tool registry
│   │   ├── memory/            # SQLite (node:sqlite) + memory extractor
│   │   └── voice/             # Discord Voice session, DAVE receiver, wake word, speaker
│   └── tests/                 # Vitest test suites (12 tests)
├── voice-service/             # Python 3.11 + FastAPI (STT & TTS)
│   ├── app/
│   │   ├── audio.py           # Soxr resampling & stereo PCM converters
│   │   ├── textnorm.py        # Thai text normalizer (pythainlp)
│   │   ├── stt/               # faster-whisper & transformers engines
│   │   └── tts/               # Piper & F5-TTS engines
│   ├── scripts/               # gpu_check.py, download_models.py, roundtrip_test.py
│   └── tests/                 # Pytest test suites (9 tests)
├── config/
│   └── persona.md             # System Prompt และบุคลิกของนาโอ
├── data/                      # SQLite database, voices, models
├── scripts/                   # setup.ps1, dev.ps1
├── docker-compose.yml
└── .env.example
```

---

## 💡 การแก้ปัญหาที่พบบ่อย (Troubleshooting)

1. **Discord Voice ไม่ได้ยินเสียง หรือหลุดหลังเชื่อมต่อ (Error 4017 / DAVE):**
   - Discord บังคับใช้การเข้ารหัสแบบ E2EE DAVE ในห้องเสียง โปรเจกต์นี้ติดตั้ง `@snazzah/davey` ไว้เรียบร้อยแล้ว หากพบปัญหา ให้ตรวจสอบว่า `npm list @snazzah/davey` อยู่ในเวอร์ชันล่าสุด
2. **การ์ดจอ RTX ซีรีส์ 50 (Blackwell sm_120):**
   - รัน `.venv\Scripts\python.exe scripts\gpu_check.py` เพื่อตรวจสอบ หาก `ctranslate2` ตรวจพบ CUDA จะใช้ `faster-whisper` ทันที หากไม่พบ ระบบจะสลับไปใช้ `transformers` พร้อม PyTorch ให้อัตโนมัติ
3. **บอทไม่ยอมตอบเสียง:**
   - ตรวจสอบว่าในเสียงพูดมีคำเรียกชื่อ **"นาโอ"** หรือไม่
   - ตรวจสอบสถานะการเชื่อมต่อ Voice-service ที่ `http://127.0.0.1:8765/health`

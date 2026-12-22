# 🤖 NaoBot (นาโอะ) — ระบบ LLM บน Discord พิมพ์สั่งได้ & โทรคุยเสียงได้

ระบบ AI ผู้ช่วยภาษาไทยชื่อ **"นาโอะ" (Nao)** สำหรับ Discord พัฒนาด้วย **Node.js (TypeScript) + Discord.js** และเชื่อมต่อกับ **Python Voice-Service (FastAPI)** โดยประมวลผลโมเดลในเครื่องของคุณเอง:
- **LLM:** `qwen3.5:9b` (Ollama)
- **STT (ฟังเสียง):** `faster-whisper` พร้อมโมเดลภาษาไทย (`biodatlab/whisper-th-large-v3-combined`) เร่งความเร็วด้วย GPU NVIDIA (RTX 5060 Ti)
- **TTS (สังเคราะห์เสียง):** สลับได้ 2 เอนจิน:
  - **Piper TTS:** เสียงไทย MMS หญิง/ชาย เร็วมาก ประหยัดสเปก
  - **F5-TTS Thai:** เสียงเป็นธรรมชาติ โคลนเสียงจากคลิป 5–10 วินาทีได้
- **ความจำระยะยาว (Long-Term Memory):** SQLite + ระบบสกัดข้อเท็จจริงของผู้ใช้อัตโนมัติในเบื้องหลัง
- **Tool Registry:** รองรับ Tool Calling, ค้นเว็บ, อ่าน URL และเครื่องมือจาก MCP servers

โมเดล LLM/STT/TTS ประมวลผลในเครื่อง ส่วน Discord และการค้นเว็บต้องเชื่อมต่ออินเทอร์เน็ต

เครื่องมือ MCP ใช้ชื่อ `ชื่อเซิร์ฟเวอร์__ชื่อเครื่องมือ` และต้องใช้สิทธิ์ Admin เป็นค่าเริ่มต้น หากต้องการเปิดเครื่องมือให้ผู้ใช้ทั่วไป ให้ระบุชื่อเดิมของเครื่องมือนั้นใน `publicTools` ของเซิร์ฟเวอร์ใน `config/mcp-servers.json` โดยเปิดเฉพาะเครื่องมือที่ตรวจสอบแล้วว่าปลอดภัย เครื่องมือที่ต้องใช้สิทธิ์ Admin จะไม่ทำงานในเทิร์นที่อ่านเว็บ รูปภาพ หรือผลลัพธ์ MCP; ให้ส่งคำสั่งโดยตรงแยกอีกข้อความ

การอ่าน URL รองรับ HTTP(S) พอร์ตมาตรฐาน ตรวจสอบ DNS และ redirect เพื่อบล็อก IP ภายใน/สงวน พร้อมจำกัดเวลาและขนาดเนื้อหา

Tool Calling จำกัดสี่รอบและแปด calls ต่อเทิร์น โดยไม่รันเครื่องมือและพารามิเตอร์เดิมซ้ำในเทิร์นเดียวกัน หากเครื่องมือล้มเหลวจะแสดงสถานะผิดพลาดและส่งเหตุผลให้โมเดล โหมดเสียงเปิดให้โมเดลเรียก `web_search`, `web_fetch` และ `workspace_info` ส่วน MCP และ terminal ใช้ผ่านโหมดข้อความตามสิทธิ์ MCP มี timeout สามสิบวินาทีและรองรับการยกเลิกคำขอ

ระบบตรวจ capabilities จาก Ollama ก่อนส่ง tools โมเดลที่ไม่รองรับ tools ยังตอบจากข้อมูลเว็บที่แอปดึงให้ได้ หากค้นเว็บไม่สำเร็จหรือไม่พบข้อมูล จะตอบสถานะสั้น ๆ โดยไม่ให้โมเดลแต่งวิธีค้นหาทดแทน ค่าจาก `/model` ของเซิร์ฟเวอร์มีผลเหนือ `OLLAMA_MODEL` ใน `.env`; เปลี่ยน `.env` จึงไม่ล้างค่าที่เคยเลือกไว้ ใช้ `/model` โดยไม่ใส่ชื่อเพื่อตรวจโมเดลที่ใช้อยู่และความสามารถ หลังอัปเดตรูปแบบคำสั่งให้รัน `npm run deploy-commands` ในโฟลเดอร์ `bot`

การเปลี่ยน `/model` มีผลตั้งแต่เทิร์นถัดไปทั้งแชทและห้องเสียงของเซิร์ฟเวอร์นั้น คำตอบที่เริ่มประมวลผลแล้วใช้โมเดลเดิมจนจบ งานสกัดความจำใช้โมเดลเดียวกับเทิร์นต้นทางและแยกคิวเมื่อสลับโมเดล หากโมเดลที่เลือกอ่านภาพได้ ภาพแนบจะใช้โมเดลนั้นด้วย; หากอ่านภาพไม่ได้จึงใช้ `VISION_MODEL` โดยไม่เปลี่ยนค่าที่เลือกไว้ในเซิร์ฟเวอร์

เมื่อ Persona หรือเวอร์ชัน prompt เปลี่ยน ระบบใช้บริบทสนทนาของ revision ปัจจุบันเพื่อไม่ให้คำตอบเก่าดึงบุคลิกกลับไป ประวัติเดิมยังอยู่ในฐานข้อมูลและความจำระยะยาวยังใช้ได้ คำถามตรง ๆ เกี่ยวกับชื่อบอทและโมเดลที่เลือก ตอบจากข้อมูลของแอปโดยไม่ต้องค้นเว็บหรือให้โมเดลเดา

บุคลิกหลักอยู่ใน `config/persona.md` ส่วนกฎการพูดอยู่ใน `config/voice.md` โหลดไฟล์ Voice เฉพาะเทิร์นเสียงที่ส่งจาก Voice Session เท่านั้น แชทข้อความและ Slash Commands ไม่อ่านหรือแนบกฎ Voice แม้บอทจะเข้าห้องเสียงอยู่ กฎเสียงใช้ต่อในรอบ Tool Calling และรอบสรุปหลัง Think Mode ด้วย การแก้กฎเสียงเปลี่ยน revision เฉพาะประวัติเสียง ไม่กระทบประวัติข้อความหรือความจำระยะยาว

## Think Mode และสถานะข้อความ

ใช้ `/think mode:on` หรือ `/think mode:off` ตั้งค่าโหมดคิดก่อนตอบของตัวเองแยกตามเซิร์ฟเวอร์และ DM เริ่มต้นเป็นปิด ค่านี้อยู่ต่อหลังรีสตาร์ตและใช้กับทั้งแชทและเสียง ใช้ `/think` ดูค่า หรือเลือก `think:true/false` ใน `/ask` และ `/search` เพื่อเปลี่ยนเฉพาะครั้งโดยไม่แก้ค่าเดิม

ตรวจการรองรับจาก metadata ของโมเดลที่ใช้จริงในเทิร์นนั้น รวมถึงโมเดลอ่านภาพ Qwen ที่รองรับ thinking จะส่ง `think:true` เมื่อเปิด ส่วนโมเดลที่ไม่รองรับจะตอบปกติพร้อมแจ้งสถานะ โมเดลที่บังคับคิดและใช้ระดับแทน on/off จะใช้ระดับต่ำเมื่อขอปิด พร้อมแจ้งว่าปิดไม่ได้ ใช้ช่อง `thinking` ของ Ollama แยกจากคำตอบ ไม่ส่งข้อความคิดภายในเข้า Discord, TTS หรือความจำ ในรอบ Tool Calling เก็บเฉพาะในบริบทชั่วคราวที่ส่งกลับให้โมเดลตาม API ของ Ollama

แชท, `/ask`, `/search` และข้อความประกอบเสียงแสดงสถานะเตรียมคำตอบ รอโมเดล กำลังคิด ค้นข้อมูล ใช้เครื่องมือ และกำลังตอบ พร้อมเวลาที่ใช้ โดยแก้ไขข้อความเดิมประมาณทุก 1.5 วินาที จบด้วยสถานะสำเร็จ ผิดพลาด หรือหยุดแล้ว คำตอบยาวแบ่งเป็นข้อความต่อเนื่องโดยไม่ตัดเนื้อหา และไม่เปิด mention จากข้อความที่โมเดลสร้าง

หากโมเดลจบช่วงคิดโดยยังไม่มีคำตอบ เช่น ใช้โควตาโทเคนครบ ระบบเปลี่ยนสถานะเป็น “กำลังสรุปคำตอบ” และพยายามตอบเพิ่มหนึ่งรอบ ปิดการคิดถ้าโมเดลอนุญาตหรือใช้ระดับต่ำที่รองรับ โดยใช้บริบทและผลเครื่องมือเดิมโดยไม่เรียกเครื่องมือซ้ำ ไม่เปลี่ยนค่า `/think` ที่บันทึกไว้ รอบสรุปมีโควตาคำตอบแยกต่างหากและไม่วนซ้ำไม่สิ้นสุด

## เว็บ Dashboard บน Cloudflare

Frontend อยู่บน Cloudflare Workers Static Assets ที่ `https://nao.nisapakul.com` ส่วน API, Discord OAuth, SQLite และการควบคุมบอทยังอยู่บนเครื่องบอท เครื่องเปิด WebSocket ออกไปยัง Worker ผ่าน Durable Object โดยใช้ bridge key ที่เก็บเฉพาะฝั่งเซิร์ฟเวอร์ ไม่ต้องเปิดพอร์ตหรือรัน Tunnel คีย์นี้ไม่ถูกส่งเข้าเบราว์เซอร์ และ API บนเครื่องปฏิเสธคำขอที่ไม่มีคีย์เมื่อเปิด gateway mode

- ตั้ง `DISCORD_CLIENT_SECRET` ใน `.env` และเพิ่ม callback `https://nao.nisapakul.com/auth/discord/callback` ใน Discord Developer Portal
- ตั้ง `CLOUDFLARE_API_TOKEN` กับ `CLOUDFLARE_ACCOUNT_ID` ใน `.env` สำหรับ deploy เท่านั้น ใช้ Workers Editor ระดับ Workers product และ Workers Routes Write/Zone Read ของโดเมนนี้ หาก Worker `naobot-dashboard` ยังไม่มีให้สร้างเปล่าใน Dashboard ก่อน (Editor ไม่ให้สร้าง Worker ใหม่) เพิ่ม Pages Write เฉพาะเมื่อ deploy แบบ Pages ไม่ต้อง OAuth offline access หรือสิทธิ์จัดการเครือข่าย
- รัน `node scripts/configure-dashboard.mjs` เพื่อสร้าง session secret และ bridge key พร้อมสำรอง `.env` โดยไม่พิมพ์ค่าลับ สคริปต์ตั้ง owner เป็น `675493044279312384` และเปิด connector
- Build ด้วย `npm --prefix web run build` และ `npm --prefix bot run build` จากนั้น deploy ด้วย `node scripts/deploy-dashboard.mjs` สคริปต์ส่งเฉพาะ bridge key เป็น Cloudflare secret ผ่าน stdin ไม่อัปโหลด Discord Token/Client Secret
- Worker ใช้ชื่อ `naobot-dashboard` และ Durable Object `NaoBridge` หาก `nao.nisapakul.com` ผูกกับ Worker เดิม ต้องปลด hostname จากบริการเดิมก่อนผูกบริการนี้
- บอทยังเริ่มด้วย `npm start` ใน `bot/` และเปิด API เฉพาะ `127.0.0.1:3000` Connector เชื่อมกลับอัตโนมัติเมื่อเครือข่ายกลับมา เว็บยังเปิดได้เมื่อเครื่องบอทปิด แต่การเข้าสู่ระบบ/API ต้องรอเครื่องออนไลน์
- รองรับ Pages เป็นทางเลือกด้วย `npm --prefix web run deploy:pages` โดยต้อง deploy Worker ที่ประกาศ Durable Object ก่อน และตั้ง bridge secret ค่าเดียวกันใน Pages ใช้ custom domain กับบริการใดบริการหนึ่งเท่านั้น

หน้าเว็บมีสถานะบริการและงานสด ตั้งค่าโมเดล/ห้องแชท ควบคุมเสียง และ Memory/Think Mode ของผู้ล็อกอินเอง เจ้าของเท่านั้นที่แก้ Persona/กฎ Voice และเปิด–ปิดหรือ reload MCP ได้ การแก้ไฟล์ตรวจ revision และสำรองก่อนบันทึก หน้าเว็บไม่เพิ่ม terminal หรือการส่งแชทเข้าห้องจริง

ทดสอบด้วย `npm --prefix bot test`, `npm --prefix web run test:gateway` และ `npm --prefix web test` (Playwright ใช้ Edge ใน Windows หรือปรับ channel ใน config สำหรับเครื่องอื่น) ทุกการทดสอบใช้ฐานข้อมูลหรือ API จำลอง ไม่ส่งข้อความเข้าห้อง Discord จริง

## ความจำและการรู้จักผู้พูด

ใช้ Discord User ID ระบุตัวคน แยกความจำตามผู้ใช้และเซิร์ฟเวอร์ ส่วน DM เป็นพื้นที่ส่วนตัวแยกต่างหาก ชื่อ Discord ซ้ำหรือเปลี่ยนชื่อไม่ทำให้ความจำสลับคน แชท คำสั่ง Slash และเสียงใช้ชื่อแสดงผลในเซิร์ฟเวอร์ร่วมกับชื่อที่ผู้ใช้ขอให้เรียก

- พูดว่า `เรียกผมว่าบอส` หรือ `จำไว้ว่าผมชอบมัทฉะ` เพื่อบันทึกทันที ทั้งแชทและเสียง
- ถ้าข้อมูลใหม่ขัดกับข้อมูลเดิมแบบกำกวม บอทถามก่อนเปลี่ยน ตอบ `ยืนยันความจำ` หรือ `ยกเลิกความจำ` ในห้องเดิมภายในสิบนาที หรือใช้ `/memory edit` แก้รายการที่ระบุชัดเจน
- เปิดจำอัตโนมัติเป็นค่าเริ่มต้น สกัดหลังข้อความต่อเนื่องหยุดประมาณสามสิบวินาที เฉพาะสิ่งที่ผู้พูดยืนยันเกี่ยวกับตนเองและงาน เช่น ความชอบ เป้าหมาย ความคืบหน้า และสิ่งที่ตั้งใจทำต่อ ไม่ใช้คำตอบบอทเป็นหลักฐาน และไม่เก็บความลับ สุขภาพ การเงิน หรือข้อมูลอ่อนไหว
- `/memory view` ดูแบบส่วนตัว แบ่งหน้าละห้ารายการ ใช้ `page:` เปลี่ยนหน้า หรือ `id:` ดูแหล่งที่มาและรายละเอียด
- `/memory add text:` สั่งจำ, `/memory edit id: text:` แก้, `/memory forget id:` ลืม, `/memory clear` ล้างเฉพาะพื้นที่ปัจจุบัน และ `/memory auto state:off` ปิดจำอัตโนมัติ โดยยังสั่งจำเองได้
- ความจำเก่าที่ไม่มีพื้นที่ยังเก็บไว้ แต่ไม่ส่งให้โมเดล ใช้ `/memory view legacy:true` ตรวจและ `/memory import id:` ยืนยันนำเข้ารายการของตัวเองเฉพาะพื้นที่ที่กำลังใช้
- `/reset` ล้างประวัติสนทนา ไม่ล้างโปรไฟล์หรือความจำระยะยาว การเปลี่ยนโมเดลหรือ Persona ก็ไม่ล้างความจำ

คำถาม `ฉันชื่ออะไร` ตอบชื่อที่ผู้ใช้เลือก ถ้ายังไม่ตั้งจะบอกชื่อ Discord พร้อมที่มา ต่างจาก `ชื่ออะไร` ที่ถามชื่อบอท ระบบส่งเฉพาะความจำที่เกี่ยวข้องของผู้ถาม ไม่เกินยี่สิบรายการ และไม่เอาประวัติการตอบคนอื่นมาเป็นข้อมูลส่วนตัวของผู้ถาม

คำถามเรื่อง repo ที่เข้าถึง สถานะ Git และประวัติ commit เรียกเครื่องมืออ่านข้อมูลจริงแล้วแสดงผลโดยตรง การตรวจครอบคลุมโปรเจกต์ของบอท ไม่ได้สแกน repo ทั้งเครื่อง และผล Git ในเครื่องไม่ใช่การยืนยันสิทธิ์บัญชี GitHub ระบบสกัดความจำใช้เฉพาะข้อความผู้ใช้เพื่อไม่บันทึกข้ออ้างที่โมเดลแต่งขึ้นเป็นข้อเท็จจริง

---

## 🎯 ฟีเจอร์หลัก

| ฟีเจอร์ | รายละเอียด |
|---|---|
| **สนทนาด้วยเสียงใน Voice Channel** | บอทเข้าห้องเสียง ฟังผู้ใช้พูด แปลงเสียงเป็นข้อความ สตรีมตอบทีละประโยคเป็นเสียงไทย |
| **Wake Word & โหมดสนทนาต่อเนื่อง** | ตรวจจับคำเรียกชื่อ และเปิดหน้าต่างสนทนาต่อเนื่องตาม `FOLLOWUP_WINDOW_SEC` (ค่าเริ่มต้น 20 วินาที) |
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

### 2. ติดตั้งด้วยตัวติดตั้ง Windows (`NaoBotSetup.exe`) หรือ Launcher
สำหรับติดตั้งลงเครื่องใหม่หรือเครื่องที่ 2 (ไม่ต้องลง .NET ล่วงหน้า) สร้างตัวติดตั้งไฟล์เดียวด้วย:
```powershell
.\scripts\build-installer.ps1
```
จะได้ไฟล์ `dist-installer\NaoBotSetup.exe` ซึ่งตรวจและติดตั้ง **Node.js**, **uv/Python 3.11**, **ffmpeg**, **Ollama** ให้อัตโนมัติ พร้อม Wizard ตั้งค่า `.env` หรือกรอก **Pairing Code 6 หลัก** เพื่อเข้าร่วม **Swarm**, จดทะเบียนใน Windows Installed Apps (พร้อมถอนการติดตั้ง), สร้าง Shortcut **`NaoBot`** บน Desktop/Start Menu และเปิดบอทได้ทันทีหลังติดตั้ง

สำหรับเครื่องพัฒนาปัจจุบัน สามารถ build และสร้าง Shortcut Launcher ได้เร็วด้วย:
```powershell
.\scripts\install-launcher.ps1
```
ความสามารถของ **NaoBot Launcher** และ **Multi-Machine Swarm**:
- เปิด/ปิด/รีสตาร์ตทั้ง **Ollama**, **Voice-Service**, และ **Discord Bot** พร้อมกันหรือแยกทีละบริการ, ตรวจจับบริการ `External`, สวิตช์ประหยัด VRAM, auto-build โหมด `Production`, สลับ `Dev`, auto-restart เมื่อแครช และย่อลง System Tray
- **Swarm Cluster (2+ เครื่อง)**: ค้นหาอัตโนมัติบน LAN (UDP `18764`) หรือระบุ IP/Tailscale (`18765`), เข้ารหัสทุกคำขอด้วย HMAC-SHA256 และ Pairing Code 6 หลัก (AES-256-GCM)
- **จัดอันดับเครื่องหลักอัตโนมัติ**: คำนวณคะแนนจาก GPU/VRAM/RAM/CPU จริง, มีเฉพาะเครื่อง **Primary** เท่านั้นที่รัน Discord Bot (กันตอบซ้ำ)
- **ช่วยกันประมวลผล (Distributed Compute Router)**: เครื่อง **Worker** ช่วยรับงานเบื้องหลัง (`memory_extract`, `vision`), **Voice-Service** (เมื่อเครื่องหลักปิดไว้หรือ VRAM เหลือน้อย) และคิว **LLM Overflow** เมื่อเครื่องหลักกำลังตอบอีกคน
- **Failover & Graceful Failback**: ซิงก์ SQLite แบบ WAL-safe (`VACUUM INTO`) + `config/` ทุก ~60 วินาที, หากเครื่องหลักดับเครื่องรองสลับขึ้นมาแทนภายใน ~12 วินาที และเมื่อเครื่องแรงกว่ากลับมา จะรอจนตอบจบ/idle แล้วส่งไม้ต่อคืนอัตโนมัติ
- **ระบบอัปเดตอัตโนมัติ (GitHub Releases)**: รองรับทั้ง Public และ Private Repo (เข้ารหัส GitHub Token ด้วย Windows DPAPI), ตรวจอัตโนมัติทุก 6 ชม. พร้อมตัวเลือก Auto-Update เมื่อบอทว่าง, โหลด Patch ZIP พร้อมตรวจ SHA-256, ข้าม `npm`/`uv` เมื่อ dependencies ไม่เปลี่ยน, คง `.env`/`data/`/`config/` เดิมและเติมคีย์ใหม่ใน `.env` อัตโนมัติ, มี **Auto-Rollback** เมื่อเวอร์ชันใหม่เปิดไม่ขึ้น และรองรับ **Swarm Rolling Update** (อัปเดต Worker → ส่งไม้ต่อ → อัปเดต Primary → สลับคืน)

ออกเวอร์ชันใหม่ขึ้น GitHub Releases ได้ด้วย:
```powershell
$env:GITHUB_TOKEN = "ghp_..." # เฉพาะตอนอัปโหลดขึ้น GitHub (ไม่บันทึกไว้ใน repo)
.\scripts\release.ps1 -Version 2.1.0 -Notes "สรุปการเปลี่ยนแปลง" -Repo "owner/repo" -PublishGitHub
```
(หรือใส่ `-DeployWeb` เพื่อ deploy หน้าเว็บ Dashboard บน Cloudflare ไปพร้อมกัน; และมี `.github/workflows/release.yml` สำหรับออก Release อัตโนมัติเมื่อ `git tag v2.1.0 && git push origin v2.1.0`)

### 3. เริ่มรันระบบสำหรับพัฒนา (Local Native CLI)
```powershell
.\scripts\dev.ps1
```
สคริปต์จะเปิด Ollama (หากยังไม่รัน) + เปิด Voice-Service FastAPI (port 8765) + รัน Discord Bot พร้อมกัน เมื่อต้องการปิดให้กด `Ctrl+C`

### 4. รันด้วย Docker Compose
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
| `/ask prompt: think:true/false` / `/search query: think:true/false` | ทุกคน | เปลี่ยน Think Mode เฉพาะคำถามนี้ |
| `/think [mode:on/off]` | ทุกคน | ดูหรือตั้ง Think Mode ของตัวเองในพื้นที่ปัจจุบัน แบบส่วนตัว |
| `/reset` | ทุกคน | ล้างประวัติการสนทนาในช่องแชทปัจจุบัน เพื่อเริ่มหัวข้อใหม่ |
| `/memory view [page:] [id:] [legacy:]` | เจ้าของข้อมูล | ดูความจำในพื้นที่นี้หรือรายการเก่าที่ยังไม่ใช้งาน แบบส่วนตัว |
| `/memory add text:` / `/memory edit id: text:` | เจ้าของข้อมูล | บันทึกหรือแก้ความจำ |
| `/memory auto state:on/off` | เจ้าของข้อมูล | ตั้งค่าการจำอัตโนมัติในพื้นที่นี้ |
| `/memory import id:` | เจ้าของข้อมูล | ยืนยันนำข้อมูลเก่าของตัวเองเข้าพื้นที่นี้ |
| `/memory forget <id>` | เจ้าของข้อมูล | ลบข้อเท็จจริงตาม ID ที่ระบุ |
| `/memory clear` | เจ้าของข้อมูล | ล้างเฉพาะความจำของคุณในพื้นที่ปัจจุบัน |
| `/voice engine: voice:` | Admin | เปลี่ยนเอนจินเสียง (`piper` หรือ `f5`) และเลือกเสียงพูด |
| `/model [name:]` | Admin | ดูโมเดลที่ใช้อยู่และการรองรับ tools หรือระบุชื่อเพื่อเปลี่ยนโมเดลในเซิร์ฟเวอร์ |

---

## 🎙️ การเพิ่มเสียงโคลนของตัวเอง (F5-TTS Thai)

หากต้องการให้นาโอพูดด้วยเสียงของคุณเองหรือเสียงตัวละครที่ต้องการ:

ต้องติดตั้งไลบรารี `f5_tts` และเตรียม checkpoint ที่เอนจินกำหนดก่อนใช้งาน หากโหลดโมเดลหรือสร้างเสียงไม่สำเร็จ บริการจะตอบ HTTP error แทนการส่งเสียงเงียบ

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
│   └── tests/                 # Vitest: unit tests และ regression tests (SQLite แบบ in-memory)
├── voice-service/             # Python 3.11 + FastAPI (STT & TTS)
│   ├── app/
│   │   ├── audio.py           # Soxr resampling & stereo PCM converters
│   │   ├── textnorm.py        # Thai text normalizer (pythainlp)
│   │   ├── stt/               # faster-whisper & transformers engines
│   │   └── tts/               # Piper & F5-TTS engines
│   ├── scripts/               # gpu_check.py, download_models.py, roundtrip_test.py
│   └── tests/                 # Pytest unit tests; ไม่โหลดโมเดลจริงใน API tests
├── config/
│   └── persona.md             # System Prompt และบุคลิกของนาโอ
├── data/                      # SQLite database, voices, models
├── scripts/                   # setup.ps1, dev.ps1
├── docker-compose.yml
└── .env.example
```

---

## 💡 การแก้ปัญหาที่พบบ่อย (Troubleshooting)

รันทดสอบฝั่ง bot ด้วย `cd bot` แล้ว `npm run typecheck` และ `npm test` ส่วน voice-service ใช้ `python -m pytest` ภายใน virtual environment โดย pytest จะเก็บเฉพาะ `tests/` สคริปต์ `scripts/roundtrip_test.py` ต้องเรียกแยกเมื่อบริการเสียงและโมเดลพร้อมใช้งาน

1. **Discord Voice ไม่ได้ยินเสียง หรือหลุดหลังเชื่อมต่อ (Error 4017 / DAVE):**
   - Discord บังคับใช้การเข้ารหัสแบบ E2EE DAVE ในห้องเสียง โปรเจกต์นี้ติดตั้ง `@snazzah/davey` ไว้เรียบร้อยแล้ว หากพบปัญหา ให้ตรวจสอบว่า `npm list @snazzah/davey` อยู่ในเวอร์ชันล่าสุด
2. **การ์ดจอ RTX ซีรีส์ 50 (Blackwell sm_120):**
   - รัน `.venv\Scripts\python.exe scripts\gpu_check.py` เพื่อตรวจสอบ หาก `ctranslate2` ตรวจพบ CUDA จะใช้ `faster-whisper` ทันที หากไม่พบ ระบบจะสลับไปใช้ `transformers` พร้อม PyTorch ให้อัตโนมัติ
3. **บอทไม่ยอมตอบเสียง:**
   - ตรวจสอบว่าในเสียงพูดมีคำเรียกชื่อ **"นาโอ"** หรือไม่
   - ตรวจสอบสถานะการเชื่อมต่อ Voice-service ที่ `http://127.0.0.1:8765/health`

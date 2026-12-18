# e-Work Permit (Vercel + GitHub + Firebase Firestore + Google Drive)

เวอร์ชันเว็บแอพสแตนด์อโลนของระบบ **ขออนุญาตเข้าทำงานในพื้นที่บริษัท (ผู้รับเหมา) — บริษัท โทโฮกุ โซลูชั่นส์ จำกัด** ที่จำลองฟังก์ชันการทำงานทั้งหมดจากโปรเจค Google Apps Script เดิม 100% เพื่อนำขึ้น **Vercel** ผ่าน **GitHub** โดย:

- **ฐานข้อมูล**: เปลี่ยนจาก Google Sheets เป็น **Firebase Firestore** (เร็วกว่า, รองรับ Transaction ป้องกันเลขคำขอซ้ำ, ไม่ติดขีดจำกัด Google Sheets)
- **คลังเก็บไฟล์อัปโหลด & แบบฟอร์ม**: ยังคงใช้ **Google Drive โฟลเดอร์เดิม** (`18QEZfDavEA81ZLfbwjJMu8SCBKZLs44Z`) และเทมเพลต PDF `F-HSE-075` เดิม (`1h0T5BXA83q7VfFJ8OAiJLuXROXkOQolR`)
- **ข้อมูลตั้งต้น**: มีสคริปต์ดึงข้อมูลทั้งหมดจาก **Google Sheet ปัจจุบัน** (`1q4kNGbC1K9fVIXAOB_CxXfAJhQToNyG_AlMWXi9N9_k`) มาเป็นฐานข้อมูลตั้งต้นใน Firebase
- **รองรับไฟล์ขนาดใหญ่บน Vercel**: `public/gas-bridge.js` + `api/drive-upload.js` จะสลับไปอัปโหลดแบบ Direct Resumable Upload เข้า Google Drive อัตโนมัติเมื่อไฟล์ใหญ่เกินขีดจำกัด 4.5 MB ของ Vercel Serverless
- **แจ้งเตือนอัตโนมัติ**: รองรับ LINE Messaging API, อีเมล (SMTP/Gmail) และ Vercel Cron Jobs รอบ **12:00 น.** (เตือนคำขอค้าง) และ **16:00 น.** (สรุปคำขอวันพรุ่งนี้แจ้ง รปภ.)

---

## โครงสร้างไฟล์

```text
vercel-app/
├── api/
│   ├── rpc.js                     # จุดรับคำสั่ง API หลักทั้งหมด (แทน google.script.run)
│   ├── drive-upload.js            # สร้าง Resumable Upload Session ไป Google Drive (รองรับไฟล์ใหญ่ >4.5MB)
│   ├── health.js                  # หน้าเช็คสถานะการเชื่อมต่อ Firebase และ Google Drive
│   └── cron/
│       ├── pending-reminder.js    # Cron 12:00 น. ICT (05:00 UTC) เตือนคำขอค้าง
│       └── approved-summary.js    # Cron 16:00 น. ICT (09:00 UTC) สรุปคำขอวันพรุ่งนี้แจ้ง รปภ.
├── lib/
│   ├── config.js                  # ค่าคงที่ DOCS, WORK_TYPES, CONFIG
│   ├── firebase.js                # เชื่อมต่อ Firebase Admin SDK (Firestore)
│   ├── drive.js                   # เชื่อมต่อ Google Drive เดิม (อัปโหลด/ดาวน์โหลด/ลบ/โฟลเดอร์)
│   ├── pdf.js                     # สร้างไฟล์ PDF F-HSE-075 จากเทมเพลตเดิม
│   ├── mailer.js                  # ส่งอีเมลผ่าน SMTP (Gmail App Password) + นับโควต้า
│   ├── line.js                    # ส่ง LINE Messaging API + เช็คโควต้า
│   ├── utils.js                   # ฟังก์ชันวันที่ (Asia/Bangkok), เบอร์โทร, ชื่อผู้ปฏิบัติงาน
│   └── services/                  # Business Logic ทั้งหมด (auth, bootstrap, requests, quiz, notifications, admin)
├── public/
│   ├── index.html                 # หน้าเว็บ UI เดิมทั้งหมด (เชื่อมผ่าน /gas-bridge.js)
│   └── gas-bridge.js              # ตัวเชื่อม window.google.script.run -> /api/rpc
├── scripts/
│   ├── get-google-refresh-token.js # สคริปต์สร้าง GOOGLE_REFRESH_TOKEN สำหรับ Google Drive เดิม
│   ├── migrate-from-sheets.js     # นำเข้าข้อมูลตั้งต้นจาก Google Sheet เดิม -> Firebase อัตโนมัติ
│   ├── gas-export-seed.gs         # (ทางเลือก) Export Sheet + ScriptProperties เป็น seed-data.json
│   ├── import-seed-json.js        # นำเข้า seed-data.json -> Firebase
│   ├── local-server.js            # รันทดสอบบนเครื่อง (http://localhost:3000)
│   ├── sync-frontend.js           # ซิงก์ Index.html จาก GAS มายัง public/index.html
│   └── verify-build.js            # ตรวจสอบ Syntax และความครบถ้วนของ API
├── firestore.rules                # Security Rules สำหรับ Firestore
├── vercel.json                    # ตั้งค่า Routing, Timeout และ Cron Jobs
├── .env.example                   # ตัวอย่างตัวแปร Environment Variables
└── package.json
```

---

## โครงสร้างฐานข้อมูลใน Firebase Firestore

| ชีตเดิมใน Google Sheets | Collection ใน Firestore | คำอธิบาย |
|---|---|---|
| `Requests` | `requests` | รายการคำขอเข้าทำงานทั้งหมด (18 ฟิลด์ครบถ้วน) |
| `Account` | `accounts` | บัญชีผู้ใช้ (Admin, Safety, Contractor) |
| `ประวัติการเข้าระบบ` | `login_logs` | ประวัติการล็อกอินและประวัติการลบคำขอ |
| `แบบทดสอบ` | `quiz_questions` | ข้อสอบความปลอดภัยและเฉลย (เฉลยเก็บฝั่ง Server เท่านั้น) |
| `บันทึกการทำแบบทดสอบ` | `quiz_records` | ผลสอบของผู้ปฏิบัติงานและการตรวจสอบหมดอายุ 1 ปี |
| `PropertiesService` | `app_settings` | ค่าตั้งค่าระบบ (ป๊อบอัพหน้าแรก, ข้อมูลติดต่อท้ายเว็บ, อีเมล จป., สวิตช์แจ้งเตือน, ตัวนับเลขที่คำขอ) |

---

## ขั้นตอนการติดตั้งและนำขึ้นระบบ (ทีละขั้นตอน)

### ขั้นตอนที่ 1: เตรียมเครื่องและติดตั้งแพ็กเกจ

```bash
cd vercel-app
npm install
copy .env.example .env
```

---

### ขั้นตอนที่ 2: สร้างฐานข้อมูล Firebase Firestore

1. ไปที่ [Firebase Console](https://console.firebase.google.com/) แล้วกด **Add project** (เช่น ตั้งชื่อ `tohoku-e-permit`)
2. ในเมนูซ้ายเลือก **Build -> Firestore Database** -> กด **Create database**
   - เลือก Location: `asia-southeast1` (สิงคโปร์ — ใกล้ประเทศไทยและเร็วที่สุด)
   - เลือกโหมด **Start in production mode** (ซึ่งตรงกับไฟล์ `firestore.rules` ที่ปิดการเข้าถึงตรงจาก Client เพื่อความปลอดภัย)
3. ไปที่ไอคอนฟันเฟือง **Project Settings -> Service accounts**
4. กด **Generate new private key** เพื่อดาวน์โหลดไฟล์ `.json` (ห้ามอัปโหลดไฟล์นี้ขึ้น GitHub!)
5. นำค่าจากไฟล์ `.json` มาใส่ใน `.env` (แนะนำใช้แบบ Base64 หรือแยก 3 ค่า):
   - **วิธีแยก 3 ค่า** (เปิดไฟล์ `.json` แล้วคัดลอก):
     - `FIREBASE_PROJECT_ID` = ค่า `project_id`
     - `FIREBASE_CLIENT_EMAIL` = ค่า `client_email`
     - `FIREBASE_PRIVATE_KEY` = ค่า `private_key` (คง `\n` ไว้ในเครื่องหมาย `"..."`)
   - **หรือวิธี Base64** (ง่ายที่สุดบน Vercel — ไม่ต้องกังวลเรื่อง `\n`):
     รันใน PowerShell:
     ```powershell
     [Convert]::ToBase64String([IO.File]::ReadAllBytes("path\to\firebase-key.json"))
     ```
     แล้วนำไปใส่ใน `FIREBASE_SERVICE_ACCOUNT_BASE64=...`

---

### ขั้นตอนที่ 3: เชื่อมต่อ Google Drive เดิม (สำคัญมาก!)

> **หมายเหตุสำคัญ**: เนื่องจากบัญชี Google Drive ส่วนตัว (`@gmail.com`) **ไม่อนุญาตให้ Service Account อัปโหลดไฟล์** (Google จำกัด Quota เป็น 0 GB สำหรับ Service Account บน My Drive) ดังนั้นวิธีที่เสถียรและใช้งานกับโฟลเดอร์ Google Drive เดิมได้ 100% คือการใช้ **OAuth2 Refresh Token** ของบัญชีเจ้าของ Drive เดิมครับ

1. ไปที่ [Google Cloud Console](https://console.cloud.google.com/) เลือกโปรเจค (ใช้โปรเจคเดียวกับ Firebase ก็ได้)
2. ไปที่ **APIs & Services -> Library** แล้วกด **Enable** ทั้ง 2 ตัว:
   - **Google Drive API**
   - **Google Sheets API** (ใช้สำหรับดึงข้อมูล Migrate ครั้งแรก + สร้าง PDF `F-HSE-075` จากเทมเพลตเดิม)
3. ไปที่ **APIs & Services -> OAuth consent screen**:
   - เลือก **External** -> กรอกชื่อแอป (เช่น `E-Permit Drive Bridge`) และอีเมลของคุณ
   - ในหน้า **Test users** ให้กด **+ ADD USERS** แล้วเพิ่มอีเมล Google ที่เป็นเจ้าของโฟลเดอร์ Drive / Sheet เดิม
   - *(แนะนำ)* กด **Publish App** ในหน้า Audience/Consent Screen เพื่อไม่ให้ Refresh Token หมดอายุทุก 7 วัน (โหมด Testing ของ Google จะให้ Refresh Token อายุ 7 วัน แต่เมื่อ Publish เป็น Production แม้ยังไม่ Verify ก็จะใช้งานกับบัญชีของคุณได้ยาวนานไม่หมดอายุทุก 7 วัน)
4. ไปที่ **APIs & Services -> Credentials -> + CREATE CREDENTIALS -> OAuth client ID**:
   - Application type: **Web application**
   - Authorized redirect URIs: เพิ่ม `http://localhost:3456/oauth2callback`
   - กด Create แล้วคัดลอก `Client ID` และ `Client Secret` มาใส่ในไฟล์ `.env`:
     ```env
     GOOGLE_CLIENT_ID=...
     GOOGLE_CLIENT_SECRET=...
     ```
5. รันคำสั่งสร้าง Refresh Token:
   ```bash
   npm run get-google-token
   ```
   - เปิดลิงก์ที่ขึ้นใน Terminal -> ล็อกอินด้วยบัญชีเจ้าของ Drive เดิม -> กด Advanced -> Go to ... (unsafe) -> Allow
   - คัดลอกค่า `GOOGLE_REFRESH_TOKEN=...` ที่แสดงใน Terminal ไปใส่ใน `.env`

---

### ขั้นตอนที่ 4: ตั้งค่าอีเมล (Gmail SMTP) และ LINE Messaging API

1. **LINE Messaging API**:
   - คัดลอกค่า `LINE_CHANNEL_ACCESS_TOKEN` และ `LINE_GROUP_ID` จากไฟล์ `รหัส.js` เดิม มาใส่ใน `.env`
2. **Gmail SMTP (สำหรับส่งอีเมลแทน `MailApp`)**:
   - เข้าบัญชี Google ที่ต้องการใช้ส่งอีเมล -> [Google Account Security](https://myaccount.google.com/security)
   - เปิด **2-Step Verification** ให้เรียบร้อย
   - ค้นหาเมนู **App passwords** -> สร้างรหัสผ่านแอปใหม่ (ตั้งชื่อ `E-Permit Vercel`) -> จะได้รหัส 16 ตัวอักษร
   - นำมาใส่ใน `.env`:
     ```env
     SMTP_HOST=smtp.gmail.com
     SMTP_PORT=465
     SMTP_SECURE=true
     SMTP_USER=your-gmail@gmail.com
     SMTP_PASS=xxxxxxxxxxxxxxxx
     SMTP_FROM="e-Work Permit System <your-gmail@gmail.com>"
     ```

---

### ขั้นตอนที่ 5: ย้ายข้อมูลตั้งต้นจาก Google Sheet ปัจจุบันเข้าสู่ Firebase Firestore

เลือกทำได้ **2 วิธี** (แนะนำวิธีที่ 1 หรือวิธีที่ 2 หากต้องการย้ายการตั้งค่า ScriptProperties มาด้วยทั้งหมด):

#### วิธีที่ 1: รันสคริปต์ดึงตรงจาก Google Sheet อัตโนมัติ (เร็วที่สุด)
```bash
npm run migrate:sheets
```
สคริปต์จะอ่านข้อมูลทั้งหมดจาก Google Sheet เดิม (`1q4kNGbC1K9fVIXAOB_CxXfAJhQToNyG_AlMWXi9N9_k`) ทั้ง 5 ชีต (`Requests`, `Account`, `ประวัติการเข้าระบบ`, `แบบทดสอบ`, `บันทึกการทำแบบทดสอบ`) และนำเข้า Firebase Firestore พร้อมตั้งค่าเลขรัน `WPyyMMdd-XXX` ล่าสุดให้อัตโนมัติ

#### วิธีที่ 2: Export ผ่าน GAS เป็น `seed-data.json` (ย้ายได้ครบทั้ง 5 ชีต + การตั้งค่าป๊อบอัพ/อีเมล จป./สวิตช์ LINE)
1. นำโค้ดใน `scripts/gas-export-seed.gs` ไปวางในโปรเจค Google Apps Script เดิมแล้วรัน `exportAllSheetDataToDriveJson()`
2. ดาวน์โหลดไฟล์ `seed-data.json` จาก Google Drive มาวางไว้ในโฟลเดอร์ `vercel-app/`
3. รันคำสั่ง:
   ```bash
   npm run migrate:json
   ```
4. ลบไฟล์ `seed-data.json` ออกหลังนำเข้าเสร็จ (และไฟล์นี้อยู่ใน `.gitignore` อยู่แล้ว)

---

### ขั้นตอนที่ 6: ทดสอบรันบนเครื่องคอมพิวเตอร์ก่อนขึ้น Vercel

```bash
npm run verify
npm start
```
1. เปิดเบราว์เซอร์ไปที่ `http://localhost:3000/api/health`
   - ตรวจสอบว่า `"firebase": { "connected": true }` และ `"googleDrive": { "connected": true }` และจำนวน `requests / accounts / quizQuestions` ตรงกับใน Sheet เดิม
2. เปิด `http://localhost:3000/` ทดสอบล็อกอิน, ดูรายการคำขอ, ดาวน์โหลดแบบฟอร์ม, ทำแบบทดสอบ, และอัปโหลดไฟล์

---

### ขั้นตอนที่ 7: อัปโหลดขึ้น GitHub และ Deploy บน Vercel

1. **สร้าง Repository บน GitHub**:
   - สร้าง Repository ใหม่บน [GitHub](https://github.com/new) (แนะนำเลือก **Private** เพื่อความปลอดภัย)
   - อัปโหลดเฉพาะไฟล์ในโฟลเดอร์ `vercel-app/` ขึ้น GitHub (ตรวจสอบว่า **ไม่มี** ไฟล์ `.env`, `seed-data.json`, หรือ `firebase-key.json` หลุดขึ้นไป)
   ```bash
   cd vercel-app
   git init
   git add .
   git commit -m "Initial E-Permit web app (Vercel + Firebase + Google Drive)"
   git branch -M main
   git remote add origin https://github.com/<username>/<repo-name>.git
   git push -u origin main
   ```
2. **Deploy บน Vercel**:
   - ไปที่ [Vercel Dashboard](https://vercel.com/) -> กด **Add New... -> Project**
   - เลือก **Import** Repository ที่เพิ่งสร้างจาก GitHub
   - Framework Preset: เลือก **Other**
   - Root Directory: `.` (หากอัปโหลดทั้งโปรเจคแม่ที่มีโฟลเดอร์ `vercel-app` ให้ตั้ง Root Directory เป็น `vercel-app`)
   - Output Directory: `public`
   - ในหัวข้อ **Environment Variables** ให้เพิ่มตัวแปรทั้งหมดจากไฟล์ `.env` ของคุณ:
     - `APP_BASE_URL` (ใส่หลังได้โดเมน Vercel เช่น `https://e-permit-xxx.vercel.app`)
     - `SECURITY_SHORT_URL` (เช่น `https://e-permit-xxx.vercel.app/?page=security`)
     - `FIREBASE_SERVICE_ACCOUNT_BASE64` (หรือ `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY`)
     - `GOOGLE_DOC_FOLDER_ID` (`18QEZfDavEA81ZLfbwjJMu8SCBKZLs44Z`)
     - `GOOGLE_SELF_TRAINING_FILE_ID` (`1l14FEQTqyMWGmVg_LA32914GMgRWUP0_`)
     - `GOOGLE_PDF_TEMPLATE_ID` (`1h0T5BXA83q7VfFJ8OAiJLuXROXkOQolR`)
     - `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REFRESH_TOKEN`
     - `LINE_CHANNEL_ACCESS_TOKEN`, `LINE_GROUP_ID`
     - `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`
     - `SAFETY_DEFAULT_EMAIL` (`paetecha@gmail.com`)
     - `CRON_SECRET` (ตั้งข้อความสุ่มยาวๆ สำหรับป้องกัน Cron endpoint)
   - กด **Deploy**!
3. **ตั้งค่าหลัง Deploy สำเร็จ**:
   - เมื่อได้ URL จริงจาก Vercel (เช่น `https://tohoku-epermit.vercel.app`) ให้กลับไปอัปเดต `APP_BASE_URL` และ `SECURITY_SHORT_URL` ใน Vercel -> Settings -> Environment Variables แล้วกด **Redeploy**
   - เปิด `https://your-domain.vercel.app/api/health` เพื่อยืนยันว่าระบบพร้อมใช้งาน 100%
   - ตรวจสอบ **Cron Jobs** ในหน้า Settings -> Cron Jobs ของ Vercel จะพบ 2 งานที่ตั้งค่าอัตโนมัติจาก `vercel.json`:
     - `/api/cron/pending-reminder` — รัน `0 5 * * *` UTC (**12:00 น.** เวลาไทย)
     - `/api/cron/approved-summary` — รัน `0 9 * * *` UTC (**16:00 น.** เวลาไทย)

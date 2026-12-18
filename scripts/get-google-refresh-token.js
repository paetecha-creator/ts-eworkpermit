'use strict';

/**
 * สคริปต์ช่วยสร้าง GOOGLE_REFRESH_TOKEN สำหรับเชื่อมต่อ Google Drive และ Google Sheets เดิม
 * ใช้งาน:
 *   1. ใส่ GOOGLE_CLIENT_ID และ GOOGLE_CLIENT_SECRET ลงในไฟล์ .env
 *   2. ใน Google Cloud Console -> OAuth 2.0 Client ID ให้เพิ่ม Authorized redirect URI:
 *      http://localhost:3456/oauth2callback
 *   3. รันคำสั่ง: npm run get-google-token
 */
require('dotenv').config();
const http = require('http');
const { google } = require('googleapis');

const CLIENT_ID = (process.env.GOOGLE_CLIENT_ID || '').trim();
const CLIENT_SECRET = (process.env.GOOGLE_CLIENT_SECRET || '').trim();
const REDIRECT_URI = 'http://localhost:3456/oauth2callback';

if (!CLIENT_ID || !CLIENT_SECRET) {
  console.error('❌ กรุณาตั้งค่า GOOGLE_CLIENT_ID และ GOOGLE_CLIENT_SECRET ในไฟล์ .env ก่อนรันสคริปต์นี้');
  process.exit(1);
}

const oauth2Client = new google.auth.OAuth2(CLIENT_ID, CLIENT_SECRET, REDIRECT_URI);

const SCOPES = [
  'https://www.googleapis.com/auth/drive',
  'https://www.googleapis.com/auth/spreadsheets'
];

const authUrl = oauth2Client.generateAuthUrl({
  access_type: 'offline',
  prompt: 'consent',
  scope: SCOPES
});

const server = http.createServer(async (req, res) => {
  try {
    const reqUrl = new URL(req.url, 'http://localhost:3456');
    if (reqUrl.pathname !== '/oauth2callback') {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }

    const code = reqUrl.searchParams.get('code');
    const error = reqUrl.searchParams.get('error');
    if (error || !code) {
      res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<h2>❌ ยืนยันสิทธิ์ไม่สำเร็จ: ${error || 'ไม่พบ Authorization Code'}</h2>`);
      server.close();
      process.exit(1);
    }

    const { tokens } = await oauth2Client.getToken(code);
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`
      <div style="font-family:sans-serif;max-width:640px;margin:40px auto;padding:24px;border:1px solid #cbd5e1;border-radius:12px;">
        <h2 style="color:#16a34a;">✅ สร้าง GOOGLE_REFRESH_TOKEN สำเร็จแล้ว!</h2>
        <p>คุณสามารถปิดหน้าต่างนี้และกลับไปคัดลอกค่า <code>GOOGLE_REFRESH_TOKEN</code> จากหน้าต่าง Terminal ได้เลย</p>
      </div>
    `);

    console.log('\n==============================================================');
    console.log('✅ สร้าง GOOGLE_REFRESH_TOKEN สำเร็จ!');
    console.log('ให้นำค่าด้านล่างไปใส่ในไฟล์ .env และ Environment Variables บน Vercel:');
    console.log('==============================================================\n');
    console.log('GOOGLE_REFRESH_TOKEN=' + (tokens.refresh_token || '(ไม่ได้รับ refresh_token กรุณายกเลิกสิทธิ์แอปเดิมแล้วลองใหม่)'));
    console.log('\n==============================================================\n');

    server.close();
    process.exit(0);
  } catch (err) {
    console.error('❌ เกิดข้อผิดพลาด:', err.message);
    res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Error: ' + err.message);
    server.close();
    process.exit(1);
  }
});

server.listen(3456, () => {
  console.log('\n==============================================================');
  console.log('🔐 ขั้นตอนขอสิทธิ์ Google Drive & Google Sheets (OAuth2)');
  console.log('==============================================================');
  console.log('1. เปิดลิงก์ด้านล่างในเบราว์เซอร์ แล้วล็อกอินด้วยบัญชี Google ที่เป็นเจ้าของโฟลเดอร์ Drive/Sheet เดิม:');
  console.log('\n' + authUrl + '\n');
  console.log('2. กดอนุญาต (Allow) — หากขึ้นหน้าแจ้งเตือน "Google hasn\'t verified this app" ให้กด Advanced -> Go to ... (unsafe)');
  console.log('3. ระบบจะรับ Token ที่ http://localhost:3456/oauth2callback อัตโนมัติ...\n');
});

'use strict';

/**
 * Local Dev Server สำหรับทดสอบเว็บแอพบนเครื่องคอมพิวเตอร์ก่อนขึ้น GitHub/Vercel
 * ใช้งาน: npm start  (เปิด http://localhost:3000)
 */
require('dotenv').config();
const http = require('http');
const fs = require('fs');
const path = require('path');

const rpcHandler = require('../api/rpc');
const driveUploadHandler = require('../api/drive-upload');
const healthHandler = require('../api/health');
const cronPendingHandler = require('../api/cron/pending-reminder');
const cronApprovedHandler = require('../api/cron/approved-summary');

const PORT = parseInt(process.env.PORT || '3000', 10);
const PUBLIC_DIR = path.resolve(__dirname, '..', 'public');

function attachExpressLikeHelpers(res) {
  res.status = function (code) {
    res.statusCode = code;
    return res;
  };
  res.json = function (obj) {
    if (!res.headersSent) {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
    }
    res.end(JSON.stringify(obj));
    return res;
  };
  return res;
}

const MIME_MAP = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon'
};

const server = http.createServer(async (req, res) => {
  attachExpressLikeHelpers(res);
  const urlObj = new URL(req.url, `http://localhost:${PORT}`);
  const pathname = urlObj.pathname;

  try {
    if (pathname === '/api/rpc') return await rpcHandler(req, res);
    if (pathname === '/api/drive-upload') return await driveUploadHandler(req, res);
    if (pathname === '/api/health') return await healthHandler(req, res);
    if (pathname === '/api/cron/pending-reminder') return await cronPendingHandler(req, res);
    if (pathname === '/api/cron/approved-summary') return await cronApprovedHandler(req, res);

    // Static files from public/
    const safePath = pathname === '/' ? '/index.html' : pathname;
    let filePath = path.join(PUBLIC_DIR, safePath);
    if (!filePath.startsWith(PUBLIC_DIR) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      filePath = path.join(PUBLIC_DIR, 'index.html');
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME_MAP[ext] || 'application/octet-stream' });
    fs.createReadStream(filePath).pipe(res);
  } catch (err) {
    console.error('Local server error:', err);
    res.status(500).json({ ok: false, error: err.message });
  }
});

server.listen(PORT, () => {
  console.log(`\n✅ E-Permit Local Server กำลังทำงานที่: http://localhost:${PORT}`);
  console.log(`   - ตรวจสอบการเชื่อมต่อ Firebase/Drive: http://localhost:${PORT}/api/health\n`);
});

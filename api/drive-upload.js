'use strict';

require('dotenv').config();

const { createResumableUploadSession } = require('../lib/drive');

async function parseJsonBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string' && req.body.trim()) return JSON.parse(req.body);
  return await new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
    });
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch (e) {
        reject(new Error('Invalid JSON payload'));
      }
    });
    req.on('error', reject);
  });
}

/**
 * สร้าง Resumable Upload Session URL ของ Google Drive โดยตรง
 * ใช้สำหรับไฟล์ขนาดใหญ่เกิน 2.5 MB เพื่ออัปโหลดจาก Browser -> Google Drive โดยตรง (ไม่ติด Limit 4.5 MB ของ Vercel)
 */
module.exports = async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');

  if (req.method !== 'POST') {
    res.status(405).json({ ok: false, error: 'Method Not Allowed' });
    return;
  }

  try {
    const body = await parseJsonBody(req);
    const ref = String(body.ref || '').trim();
    const fileName = String(body.fileName || '').trim();
    const mimeType = String(body.mimeType || 'application/octet-stream').trim();
    const origin = req.headers.origin || '';

    if (!ref || !fileName) {
      res.status(400).json({ ok: false, error: 'กรุณาระบุ ref และ fileName' });
      return;
    }

    const session = await createResumableUploadSession(ref, fileName, mimeType, origin);
    res.status(200).json({ ok: true, data: session });
  } catch (err) {
    console.error('[drive-upload Error]', err);
    res.status(500).json({ ok: false, error: err.message || 'ไม่สามารถสร้าง Session อัปโหลดได้' });
  }
};

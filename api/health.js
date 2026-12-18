'use strict';

require('dotenv').config();

const { getDb, COLLECTIONS } = require('../lib/firebase');
const { getDriveClient } = require('../lib/drive');
const { CONFIG } = require('../lib/config');

/**
 * Endpoint ตรวจสอบความพร้อมของการเชื่อมต่อ Firebase Firestore และ Google Drive
 * เปิดดูได้ที่: https://your-domain.vercel.app/api/health
 */
module.exports = async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');

  const status = {
    ok: true,
    buildTag: 'pdf-xlsx-fix-v2',
    timestamp: new Date().toISOString(),
    firebase: { connected: false },
    googleDrive: { connected: false, docFolderId: CONFIG.DOC_FOLDER_ID },
    smtpConfigured: Boolean(process.env.SMTP_USER && process.env.SMTP_PASS),
    lineConfigured: Boolean(process.env.LINE_CHANNEL_ACCESS_TOKEN && CONFIG.LINE_GROUP_ID)
  };

  try {
    const db = getDb();
    const [reqSnap, accSnap, quizSnap] = await Promise.all([
      db.collection(COLLECTIONS.REQUESTS).count().get(),
      db.collection(COLLECTIONS.ACCOUNTS).count().get(),
      db.collection(COLLECTIONS.QUIZ_QUESTIONS).count().get()
    ]);
    status.firebase = {
      connected: true,
      counts: {
        requests: reqSnap.data().count,
        accounts: accSnap.data().count,
        quizQuestions: quizSnap.data().count
      }
    };
  } catch (e) {
    status.ok = false;
    status.firebase = { connected: false, error: e.message };
  }

  try {
    const drive = getDriveClient();
    const folder = await drive.files.get({
      fileId: CONFIG.DOC_FOLDER_ID,
      fields: 'id,name',
      supportsAllDrives: true
    });
    status.googleDrive = {
      connected: true,
      docFolderId: folder.data.id,
      docFolderName: folder.data.name
    };
  } catch (e) {
    status.ok = false;
    status.googleDrive = {
      connected: false,
      docFolderId: CONFIG.DOC_FOLDER_ID,
      error: e.message
    };
  }

  res.status(status.ok ? 200 : 500).json(status);
};

'use strict';

/**
 * นำเข้าไฟล์ seed-data.json (ที่ได้จาก scripts/gas-export-seed.gs) เข้าสู่ Firebase Firestore
 * นำเข้าครบทั้ง 5 ชีต + ScriptProperties (ป๊อบอัพหน้าแรก, ข้อมูลติดต่อท้ายเว็บ, อีเมล จป., สวิตช์แจ้งเตือน, ตัวนับเลขที่คำขอ)
 *
 * ใช้งาน:
 *   1. วางไฟล์ seed-data.json ในโฟลเดอร์ vercel-app/
 *   2. รัน: npm run migrate:json
 */
require('dotenv').config();

const fs = require('fs');
const path = require('path');
const { getDb, COLLECTIONS } = require('../lib/firebase');
const {
  cleanPhone,
  cleanPassword,
  normalizeDateStr,
  parseRequestSeqNum,
  formatDateOnly
} = require('../lib/utils');

const seedFile = path.resolve(__dirname, '..', 'seed-data.json');

async function batchSetDocs(db, colName, entries) {
  let written = 0;
  for (let i = 0; i < entries.length; i += 400) {
    const chunk = entries.slice(i, i + 400);
    const batch = db.batch();
    for (const item of chunk) {
      batch.set(db.collection(colName).doc(item.id), item.data);
    }
    await batch.commit();
    written += chunk.length;
  }
  return written;
}

function safeJsonParse(raw, fallback) {
  try {
    return raw ? JSON.parse(raw) : fallback;
  } catch (_e) {
    return fallback;
  }
}

async function main() {
  if (!fs.existsSync(seedFile)) {
    console.error('❌ ไม่พบไฟล์ seed-data.json ที่:', seedFile);
    console.error('   กรุณารัน scripts/gas-export-seed.gs ใน Google Apps Script แล้วนำไฟล์ seed-data.json มาวางไว้ที่นี่');
    process.exit(1);
  }

  const seed = JSON.parse(fs.readFileSync(seedFile, 'utf8'));
  const s = seed.sheets || {};
  const p = seed.properties || {};
  const db = getDb();

  console.log('🚀 เริ่มนำเข้าข้อมูลจาก seed-data.json -> Firebase Firestore...');

  // 1. Requests
  const reqRows = s.Requests || [];
  const reqEntries = [];
  let maxSeq = parseInt(p.LAST_REQUEST_SEQ_NUM || '0', 10) || 0;
  const issuedRefs = safeJsonParse(p.ISSUED_REQUEST_REFS, []);
  const deletedRefs = safeJsonParse(p.DELETED_REQUEST_REFS, []);

  for (let i = 1; i < reqRows.length; i++) {
    const r = reqRows[i] || [];
    const ref = String(r[1] || '').trim();
    const contractor = String(r[2] || '').trim();
    if (!ref && !contractor) continue;

    const seq = parseRequestSeqNum(ref);
    if (seq > maxSeq) maxSeq = seq;
    if (ref && !issuedRefs.includes(ref.toUpperCase())) issuedRefs.push(ref.toUpperCase());

    let status = String(r[11] || '').trim() || 'รอตรวจสอบ';
    if (status === 'อนุญาตเข้าทำงาน') status = 'อนุมัติเข้าทำงาน';

    reqEntries.push({
      id: `req_seed_${String(i).padStart(5, '0')}`,
      data: {
        submittedAt: String(r[0] || '').trim().slice(0, 16),
        ref,
        contractor,
        contact: String(r[3] || '').trim(),
        phone: cleanPhone(r[4] || ''),
        email: String(r[5] || '').trim(),
        workDate: normalizeDateStr(r[6] || ''),
        workEndDate: normalizeDateStr(r[7] || r[6] || ''),
        description: String(r[8] || '').trim(),
        riskTypes: String(r[9] || '').trim(),
        requiredDocs: String(r[10] || '').trim(),
        status,
        safetyNote: String(r[12] || '').trim(),
        note: String(r[13] || '').trim(),
        workers: String(r[14] || '').trim(),
        location: String(r[15] || '').trim(),
        approvedAt: String(r[16] || '').trim(),
        securityNote: String(r[17] || '').trim(),
        orderIndex: i,
        createdAtMs: i
      }
    });
  }
  console.log('   ✅ requests:', await batchSetDocs(db, COLLECTIONS.REQUESTS, reqEntries));

  // 2. Accounts
  const accRows = s.Account || [];
  const accEntries = [];
  for (let i = 1; i < accRows.length; i++) {
    const r = accRows[i] || [];
    const rawUser = String(r[0] || '').trim();
    if (!rawUser) continue;
    accEntries.push({
      id: `acc_seed_${String(i).padStart(4, '0')}`,
      data: {
        user: cleanPhone(rawUser) || rawUser,
        password: cleanPassword(r[1]),
        role: String(r[2] || 'Contractor').trim(),
        company: String(r[3] || '').trim(),
        contact: String(r[4] || '').trim(),
        phone: cleanPhone(r[5] || '') || String(r[5] || '').trim(),
        email: String(r[6] || '').trim(),
        orderIndex: i
      }
    });
  }
  console.log('   ✅ accounts:', await batchSetDocs(db, COLLECTIONS.ACCOUNTS, accEntries));

  // 3. LoginLogs
  const logRows = s.LoginLogs || [];
  const logEntries = [];
  for (let i = 1; i < logRows.length; i++) {
    const r = logRows[i] || [];
    if (!r[0] && !r[1]) continue;
    logEntries.push({
      id: `log_seed_${String(i).padStart(6, '0')}`,
      data: {
        timestamp: String(r[0] || '').trim(),
        user: cleanPhone(r[1] || '') || String(r[1] || '').trim(),
        role: String(r[2] || '').trim(),
        contact: String(r[3] || '').trim(),
        company: String(r[4] || '').trim(),
        status: String(r[5] || '').trim(),
        createdAtMs: i
      }
    });
  }
  console.log('   ✅ login_logs:', await batchSetDocs(db, COLLECTIONS.LOGIN_LOGS, logEntries));

  // 4. QuizQuestions
  const qRows = s.QuizQuestions || [];
  const questions = [];
  let currentQ = null;
  for (let i = 1; i < qRows.length; i++) {
    const r = qRows[i] || [];
    const colA = String(r[0] || '').trim();
    const colB = String(r[1] || '').trim();
    const colC = String(r[2] || '').trim();
    if (!colA && !colB) continue;
    const qNum = parseInt(colA, 10);
    if (!isNaN(qNum) && qNum > 0) {
      currentQ = { num: qNum, question: colB, choices: [], correctIndex: -1 };
      questions.push(currentQ);
    } else if (currentQ && colB) {
      const idx = currentQ.choices.length;
      currentQ.choices.push({ index: idx, text: colB });
      if (colC.includes('ข้อถูก') || colC.includes('ถูก')) currentQ.correctIndex = idx;
    }
  }
  console.log(
    '   ✅ quiz_questions:',
    await batchSetDocs(
      db,
      COLLECTIONS.QUIZ_QUESTIONS,
      questions.map((q) => ({ id: `q_${String(q.num).padStart(3, '0')}`, data: q }))
    )
  );

  // 5. QuizRecords
  const qrRows = s.QuizRecords || [];
  const qrEntries = [];
  let maxRowIndex = 1;
  for (let i = 1; i < qrRows.length; i++) {
    const r = qrRows[i] || [];
    const name = String(r[1] || '').trim();
    if (!name) continue;
    const rowIndex = i + 1;
    if (rowIndex > maxRowIndex) maxRowIndex = rowIndex;
    const scoreNum = parseInt(String(r[4] || '').trim(), 10);
    qrEntries.push({
      id: `qr_seed_${String(rowIndex).padStart(6, '0')}`,
      data: {
        rowIndex,
        timestamp: String(r[0] || '').trim(),
        name,
        job: String(r[2] || '').trim(),
        trainingDate: formatDateOnly(r[3] || ''),
        score: isNaN(scoreNum) ? String(r[4] || '') : scoreNum,
        ratio: String(r[5] || '').trim(),
        status: String(r[6] || '').trim(),
        company: String(r[7] || '').trim(),
        createdAtMs: rowIndex
      }
    });
  }
  console.log('   ✅ quiz_records:', await batchSetDocs(db, COLLECTIONS.QUIZ_RECORDS, qrEntries));

  // 6. Settings จาก ScriptProperties เดิม
  const settingsCol = db.collection(COLLECTIONS.APP_SETTINGS);
  await settingsCol.doc('request_seq').set(
    {
      lastSeq: Math.max(maxSeq, reqEntries.length),
      issuedRefs: issuedRefs.slice(-400),
      deletedRefs: deletedRefs.slice(-400)
    },
    { merge: true }
  );
  await settingsCol.doc('quiz_seq').set({ lastRowIndex: maxRowIndex }, { merge: true });
  await settingsCol.doc('general').set({ hideClosedInAll: p.HIDE_CLOSED_IN_ALL === 'true' }, { merge: true });

  if (p.HOME_NOTICE_TITLE || p.HOME_NOTICE_MESSAGE || p.HOME_NOTICE_ENABLED) {
    await settingsCol.doc('home_notice').set(
      {
        enabled: p.HOME_NOTICE_ENABLED !== 'false',
        title: p.HOME_NOTICE_TITLE || 'ประกาศข้อกำหนดความปลอดภัยในการปฏิบัติงาน',
        message: p.HOME_NOTICE_MESSAGE || ''
      },
      { merge: true }
    );
  }
  const footerObj = safeJsonParse(p.FOOTER_CONTACT_SETTINGS, null);
  if (footerObj) await settingsCol.doc('footer_contact').set(footerObj, { merge: true });

  const lineObj = safeJsonParse(p.LINE_NOTIFY_SETTINGS_JSON, null);
  if (lineObj) await settingsCol.doc('line_notify').set(lineObj, { merge: true });

  const emailObj = safeJsonParse(p.EMAIL_NOTIFY_SETTINGS_JSON, null);
  if (emailObj) await settingsCol.doc('email_notify').set(emailObj, { merge: true });

  const safetyEmails = safeJsonParse(p.SAFETY_NOTIFY_EMAILS_JSON, null);
  if (Array.isArray(safetyEmails)) {
    await settingsCol.doc('safety_emails').set({ emails: safetyEmails }, { merge: true });
  }

  console.log('\n🎉 นำเข้าข้อมูล + การตั้งค่าทั้งหมดจาก seed-data.json สำเร็จเรียบร้อย!');
  process.exit(0);
}

main().catch((err) => {
  console.error('❌ เกิดข้อผิดพลาด:', err);
  process.exit(1);
});

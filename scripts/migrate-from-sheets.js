'use strict';

/**
 * สคริปต์นำเข้าข้อมูลตั้งต้นจาก Google Sheet เดิมทั้งหมด -> Firebase Firestore
 * ชีตที่นำเข้า:
 *   1. Requests               -> collection: requests
 *   2. Account                -> collection: accounts
 *   3. ประวัติการเข้าระบบ     -> collection: login_logs
 *   4. แบบทดสอบ               -> collection: quiz_questions
 *   5. บันทึกการทำแบบทดสอบ    -> collection: quiz_records
 * พร้อมตั้งค่า sequence เริ่มต้น (app_settings/request_seq และ app_settings/quiz_seq)
 *
 * ใช้งาน:
 *   npm run migrate:sheets
 *   (หากต้องการล้างข้อมูลเก่าใน Firestore ก่อนนำเข้าใหม่ทั้งหมด ให้เพิ่ม --reset)
 */
require('dotenv').config();

const { CONFIG } = require('../lib/config');
const { getDb, COLLECTIONS } = require('../lib/firebase');
const { getSheetsClient } = require('../lib/drive');
const {
  cleanPhone,
  cleanPassword,
  normalizeDateStr,
  parseRequestSeqNum,
  formatDateOnly
} = require('../lib/utils');

const SHOULD_RESET = process.argv.includes('--reset');

async function clearCollection(db, colName) {
  const snap = await db.collection(colName).get();
  if (snap.empty) return 0;
  let count = 0;
  const docs = snap.docs;
  for (let i = 0; i < docs.length; i += 400) {
    const batch = db.batch();
    docs.slice(i, i + 400).forEach((d) => batch.delete(d.ref));
    await batch.commit();
    count += Math.min(400, docs.length - i);
  }
  return count;
}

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

async function readSheetValues(sheets, spreadsheetId, sheetTitle) {
  try {
    const res = await sheets.spreadsheets.values.get({
      spreadsheetId,
      range: `'${sheetTitle.replace(/'/g, "''")}'!A:Z`,
      valueRenderOption: 'FORMATTED_VALUE'
    });
    return (res.data && res.data.values) || [];
  } catch (err) {
    console.warn(`⚠️ อ่านชีต "${sheetTitle}" ไม่สำเร็จ:`, err.message);
    return [];
  }
}

async function main() {
  const sheetId = CONFIG.SOURCE_SHEET_ID;
  console.log('==============================================================');
  console.log('🚀 เริ่มนำเข้าข้อมูลตั้งต้นจาก Google Sheet -> Firebase Firestore');
  console.log('   Google Sheet ID:', sheetId);
  console.log('   โหมดล้างข้อมูลเดิมก่อนนำเข้า (--reset):', SHOULD_RESET ? 'เปิด' : 'ปิด (เขียนทับตาม ID เดิม)');
  console.log('==============================================================\n');

  const db = getDb();
  const sheets = getSheetsClient();

  if (SHOULD_RESET) {
    console.log('🧹 กำลังล้างข้อมูลเดิมใน Firestore...');
    for (const col of [
      COLLECTIONS.REQUESTS,
      COLLECTIONS.ACCOUNTS,
      COLLECTIONS.LOGIN_LOGS,
      COLLECTIONS.QUIZ_QUESTIONS,
      COLLECTIONS.QUIZ_RECORDS
    ]) {
      const n = await clearCollection(db, col);
      console.log(`   - ลบ ${col}: ${n} รายการ`);
    }
  }

  // 1. ชีต Requests
  console.log('\n📄 [1/5] กำลังอ่านชีต "Requests"...');
  const reqRows = await readSheetValues(sheets, sheetId, 'Requests');
  const reqEntries = [];
  let maxSeq = 0;
  const issuedRefs = [];

  if (reqRows.length > 1) {
    const headers = reqRows[0].map((h) => String(h || '').trim());
    const idxOf = (names, fallback) => {
      for (const n of names) {
        const idx = headers.indexOf(n);
        if (idx !== -1) return idx;
      }
      return fallback;
    };
    const cSubmitted = idxOf(['เวลาที่ส่ง'], 0);
    const cRef = idxOf(['เลขที่คำขอ'], 1);
    const cContractor = idxOf(['บริษัทผู้รับเหมา'], 2);
    const cContact = idxOf(['ผู้ประสานงาน'], 3);
    const cPhone = idxOf(['โทรศัพท์'], 4);
    const cEmail = idxOf(['อีเมล'], 5);
    const cWorkDate = idxOf(['วันที่เข้าทำงาน', 'วันที่เข้าปฏิบัติงาน'], 6);
    const cWorkEnd = idxOf(['ถึงวันที่', 'วันที่สิ้นสุดการทำงาน'], 7);
    const cDesc = idxOf(['รายละเอียดงาน'], 8);
    const cRisk = idxOf(['ประเภทงานเสี่ยง'], 9);
    const cDocs = idxOf(['เอกสารที่ต้องแนบ'], 10);
    const cStatus = idxOf(['สถานะ'], 11);
    const cSafetyNote = idxOf(['หมายเหตุจาก จป.'], 12);
    const cNote = idxOf(['Note'], 13);
    const cWorkers = idxOf(['รายชื่อผู้ผ่านการอบรม'], 14);
    const cLoc = idxOf(['สถานที่ทำงาน'], 15);
    const cApproved = idxOf(['วันที่อนุมัติ'], 16);
    const cSecNote = idxOf(['Note รปภ.'], 17);

    for (let i = 1; i < reqRows.length; i++) {
      const r = reqRows[i] || [];
      const ref = String(r[cRef] || '').trim();
      const contractor = String(r[cContractor] || '').trim();
      if (!ref && !contractor) continue;

      const seq = parseRequestSeqNum(ref);
      if (seq > maxSeq) maxSeq = seq;
      if (ref) issuedRefs.push(ref.toUpperCase());

      let status = String(r[cStatus] || '').trim() || 'รอตรวจสอบ';
      if (status === 'อนุญาตเข้าทำงาน') status = 'อนุมัติเข้าทำงาน';

      reqEntries.push({
        id: `req_seed_${String(i).padStart(5, '0')}`,
        data: {
          submittedAt: String(r[cSubmitted] || '').trim(),
          ref,
          contractor,
          contact: String(r[cContact] || '').trim(),
          phone: cleanPhone(r[cPhone] || ''),
          email: String(r[cEmail] || '').trim(),
          workDate: normalizeDateStr(r[cWorkDate] || ''),
          workEndDate: normalizeDateStr(r[cWorkEnd] || r[cWorkDate] || ''),
          description: String(r[cDesc] || '').trim(),
          riskTypes: String(r[cRisk] || '').trim(),
          requiredDocs: String(r[cDocs] || '').trim(),
          status,
          safetyNote: String(r[cSafetyNote] || '').trim(),
          note: String(r[cNote] || '').trim(),
          workers: String(r[cWorkers] || '').trim(),
          location: String(r[cLoc] || '').trim(),
          approvedAt: String(r[cApproved] || '').trim(),
          securityNote: String(r[cSecNote] || '').trim(),
          orderIndex: i,
          createdAtMs: i
        }
      });
    }
  }
  const reqWritten = await batchSetDocs(db, COLLECTIONS.REQUESTS, reqEntries);
  console.log(`   ✅ นำเข้า requests สำเร็จ ${reqWritten} รายการ (เลขลำดับสูงสุด: ${maxSeq})`);

  // 2. ชีต Account
  console.log('\n👤 [2/5] กำลังอ่านชีต "Account"...');
  const accRows = await readSheetValues(sheets, sheetId, 'Account');
  const accEntries = [];
  for (let i = 1; i < accRows.length; i++) {
    const r = accRows[i] || [];
    const rawUser = String(r[0] || '').trim();
    if (!rawUser) continue;
    let rawPass = cleanPassword(r[1]);
    if (/^[1-9]\d{8}$/.test(rawPass) && (cleanPhone(rawUser) === '0' + rawPass || rawUser.replace(/^0+/, '') === rawPass)) {
      rawPass = '0' + rawPass;
    }
    accEntries.push({
      id: `acc_seed_${String(i).padStart(4, '0')}`,
      data: {
        user: cleanPhone(rawUser) || rawUser,
        password: rawPass,
        role: String(r[2] || 'Contractor').trim(),
        company: String(r[3] || '').trim(),
        contact: String(r[4] || '').trim(),
        phone: cleanPhone(r[5] || '') || String(r[5] || '').trim(),
        email: String(r[6] || '').trim(),
        orderIndex: i
      }
    });
  }
  const accWritten = await batchSetDocs(db, COLLECTIONS.ACCOUNTS, accEntries);
  console.log(`   ✅ นำเข้า accounts สำเร็จ ${accWritten} บัญชี`);

  // 3. ชีต ประวัติการเข้าระบบ
  console.log('\n📝 [3/5] กำลังอ่านชีต "ประวัติการเข้าระบบ"...');
  const logRows = await readSheetValues(sheets, sheetId, 'ประวัติการเข้าระบบ');
  const logEntries = [];
  const deletedRefsFromLogs = [];
  for (let i = 1; i < logRows.length; i++) {
    const r = logRows[i] || [];
    if (!r[0] && !r[1]) continue;
    const statusText = String(r[5] || '').trim();
    const refMatches = statusText.match(/WP\d{6}-\d+/gi);
    if (refMatches) {
      for (const code of refMatches) {
        const up = code.toUpperCase();
        const s = parseRequestSeqNum(up);
        if (s > maxSeq) maxSeq = s;
        if (!deletedRefsFromLogs.includes(up)) deletedRefsFromLogs.push(up);
      }
    }
    logEntries.push({
      id: `log_seed_${String(i).padStart(6, '0')}`,
      data: {
        timestamp: String(r[0] || '').trim(),
        user: cleanPhone(r[1] || '') || String(r[1] || '').trim(),
        role: String(r[2] || '').trim(),
        contact: String(r[3] || '').trim(),
        company: String(r[4] || '').trim(),
        status: statusText,
        createdAtMs: i
      }
    });
  }
  const logWritten = await batchSetDocs(db, COLLECTIONS.LOGIN_LOGS, logEntries);
  console.log(`   ✅ นำเข้า login_logs สำเร็จ ${logWritten} รายการ`);

  // บันทึกตัวนับเลขที่คำขอ (ป้องกันซ้ำกับเลขเดิม/เลขที่เคยลบ)
  await db
    .collection(COLLECTIONS.APP_SETTINGS)
    .doc('request_seq')
    .set(
      {
        lastSeq: Math.max(maxSeq, reqEntries.length),
        issuedRefs: issuedRefs.slice(-400),
        deletedRefs: deletedRefsFromLogs.slice(-400)
      },
      { merge: true }
    );
  console.log(`   🔢 ตั้งค่าตัวนับเลขที่คำขอเริ่มต้น: lastSeq = ${Math.max(maxSeq, reqEntries.length)}`);

  // 4. ชีต แบบทดสอบ
  console.log('\n📚 [4/5] กำลังอ่านชีต "แบบทดสอบ"...');
  const quizRows = await readSheetValues(sheets, sheetId, 'แบบทดสอบ');
  const questions = [];
  let currentQ = null;
  for (let i = 1; i < quizRows.length; i++) {
    const r = quizRows[i] || [];
    const colA = String(r[0] || '').trim();
    const colB = String(r[1] || '').trim();
    const colC = String(r[2] || '').trim();
    if (!colA && !colB) continue;

    const qNum = parseInt(colA, 10);
    if (!isNaN(qNum) && qNum > 0) {
      currentQ = {
        num: qNum,
        question: colB,
        choices: [],
        correctIndex: -1
      };
      questions.push(currentQ);
    } else if (currentQ && colB) {
      const idx = currentQ.choices.length;
      currentQ.choices.push({ index: idx, text: colB });
      if (colC.includes('ข้อถูก') || colC.includes('ถูก')) {
        currentQ.correctIndex = idx;
      }
    }
  }
  const qEntries = questions.map((q) => ({
    id: `q_${String(q.num).padStart(3, '0')}`,
    data: q
  }));
  const qWritten = await batchSetDocs(db, COLLECTIONS.QUIZ_QUESTIONS, qEntries);
  console.log(`   ✅ นำเข้า quiz_questions สำเร็จ ${qWritten} ข้อ`);

  // 5. ชีต บันทึกการทำแบบทดสอบ
  console.log('\n🎓 [5/5] กำลังอ่านชีต "บันทึกการทำแบบทดสอบ"...');
  const quizRecRows = await readSheetValues(sheets, sheetId, 'บันทึกการทำแบบทดสอบ');
  const qrEntries = [];
  let maxRowIndex = 1;
  for (let i = 1; i < quizRecRows.length; i++) {
    const r = quizRecRows[i] || [];
    const name = String(r[1] || '').trim();
    if (!name) continue;
    const rowIndex = i + 1;
    if (rowIndex > maxRowIndex) maxRowIndex = rowIndex;
    const scoreRaw = r[4] != null ? String(r[4]).trim() : '';
    const scoreNum = parseInt(scoreRaw, 10);
    qrEntries.push({
      id: `qr_seed_${String(rowIndex).padStart(6, '0')}`,
      data: {
        rowIndex,
        timestamp: String(r[0] || '').trim(),
        name,
        job: String(r[2] || '').trim(),
        trainingDate: formatDateOnly(r[3] || ''),
        score: isNaN(scoreNum) ? scoreRaw : scoreNum,
        ratio: String(r[5] || '').trim(),
        status: String(r[6] || '').trim(),
        company: String(r[7] || '').trim(),
        createdAtMs: rowIndex
      }
    });
  }
  const qrWritten = await batchSetDocs(db, COLLECTIONS.QUIZ_RECORDS, qrEntries);
  await db
    .collection(COLLECTIONS.APP_SETTINGS)
    .doc('quiz_seq')
    .set({ lastRowIndex: maxRowIndex }, { merge: true });
  console.log(`   ✅ นำเข้า quiz_records สำเร็จ ${qrWritten} รายการ`);

  console.log('\n==============================================================');
  console.log('🎉 นำเข้าข้อมูลตั้งต้นทั้งหมดเข้าสู่ Firebase Firestore เรียบร้อยแล้ว!');
  console.log('==============================================================\n');
  process.exit(0);
}

main().catch((err) => {
  console.error('\n❌ เกิดข้อผิดพลาดระหว่างการ Migrate:', err);
  process.exit(1);
});

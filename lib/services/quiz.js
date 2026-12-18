'use strict';

const { getDb, COLLECTIONS } = require('../firebase');
const {
  cleanWorkerName,
  getWorkerComparisonKey,
  checkQuizExpiry,
  formatDateBangkok,
  formatDateTimeDisplay,
  formatDateOnly
} = require('../utils');
const { isSafetyAccount } = require('./auth');

async function getAllQuizQuestionsWithKeys() {
  const db = getDb();
  const snap = await db.collection(COLLECTIONS.QUIZ_QUESTIONS).get();
  const questions = [];
  snap.forEach((doc) => {
    questions.push({ id: doc.id, ...(doc.data() || {}) });
  });
  questions.sort((a, b) => Number(a.num || 0) - Number(b.num || 0));
  return questions;
}

let quizRecordsCache = null;
let quizRecordsCacheTs = 0;
const QUIZ_RECORDS_CACHE_TTL_MS = 20 * 1000;

function invalidateQuizRecordsCache() {
  quizRecordsCache = null;
  quizRecordsCacheTs = 0;
}

async function getAllQuizRecordsOrdered(forceRefresh) {
  if (!forceRefresh && quizRecordsCache && Date.now() - quizRecordsCacheTs < QUIZ_RECORDS_CACHE_TTL_MS) {
    return quizRecordsCache;
  }
  const db = getDb();
  const snap = await db.collection(COLLECTIONS.QUIZ_RECORDS).get();
  const list = [];
  snap.forEach((doc) => {
    list.push({ id: doc.id, ...(doc.data() || {}) });
  });
  list.sort((a, b) => Number(a.rowIndex || a.createdAtMs || 0) - Number(b.rowIndex || b.createdAtMs || 0));
  quizRecordsCache = list;
  quizRecordsCacheTs = Date.now();
  return list;
}

/**
 * ดึงข้อสอบและตัวเลือก (ไม่ส่งเฉลยออกไปที่หน้าเว็บ)
 */
async function getSafetyQuizQuestions() {
  try {
    const allQ = await getAllQuizQuestionsWithKeys();
    const publicQuestions = allQ.map((q) => ({
      num: Number(q.num),
      question: String(q.question || ''),
      choices: Array.isArray(q.choices)
        ? q.choices.map((c, idx) => ({
            index: typeof c.index === 'number' ? c.index : idx,
            text: typeof c === 'string' ? c : String(c.text || '')
          }))
        : []
    }));

    return {
      success: true,
      total: publicQuestions.length,
      passScore: 24,
      questions: publicQuestions
    };
  } catch (err) {
    return { success: false, error: err.message };
  }
}

async function checkWorkerQuizStatus(rawName) {
  try {
    const targetKey = getWorkerComparisonKey(rawName);
    if (!targetKey) return { alreadyPassed: false };

    const records = await getAllQuizRecordsOrdered();
    if (!records.length) return { alreadyPassed: false };

    const db = getDb();
    for (let i = records.length - 1; i >= 0; i--) {
      const r = records[i];
      const rowKey = getWorkerComparisonKey(r.name);
      if (!rowKey || rowKey !== targetKey) continue;

      const score = r.score != null ? r.score : '';
      const scoreNum = parseInt(score, 10);
      const status = String(r.status || '').trim();
      const company = String(r.company || '').trim();
      const isOriginallyPass =
        (status.includes('ผ่าน') && !status.includes('ไม่ผ่าน') && !status.includes('หมดอายุ')) ||
        (!isNaN(scoreNum) && scoreNum >= 24);

      if (isOriginallyPass) {
        const expiryInfo = checkQuizExpiry(r.trainingDate);
        if (expiryInfo.isExpired) {
          if (status !== 'ใบอนุญาตหมดอายุ') {
            try {
              await db.collection(COLLECTIONS.QUIZ_RECORDS).doc(r.id).update({ status: 'ใบอนุญาตหมดอายุ' });
            } catch (_e) {}
          }
          return {
            alreadyPassed: false,
            isExpired: true,
            name: cleanWorkerName(r.name),
            company,
            trainingDate: expiryInfo.trainingDateStr,
            expiryDate: expiryInfo.expiryDateStr,
            score,
            message: 'ใบอนุญาตเดิมหมดอายุแล้ว (อายุเกิน 1 ปี) จำเป็นต้องทำแบบทดสอบใหม่เพื่อต่ออายุ'
          };
        }
        return {
          alreadyPassed: true,
          isExpired: false,
          name: cleanWorkerName(r.name),
          company,
          job: String(r.job || '').trim(),
          trainingDate: expiryInfo.trainingDateStr,
          expiryDate: expiryInfo.expiryDateStr,
          score
        };
      }
    }

    return { alreadyPassed: false };
  } catch (err) {
    console.error('checkWorkerQuizStatus error:', err.message);
    return { alreadyPassed: false, error: err.message };
  }
}

async function submitSafetyQuizResult(data) {
  try {
    if (!data) throw new Error('ไม่พบข้อมูลส่งตรวจ');
    const cleanName = cleanWorkerName(String(data.name || '').trim());
    const company = String(data.company || '').trim();
    const job = String(data.job || '').trim();
    const dateStr = String(data.date || '').trim();
    const answers = data.answers || {};

    if (!cleanName) throw new Error('กรุณาระบุชื่อ-นามสกุล (ไม่ต้องมีคำนำหน้า นาย/นางสาว)');
    if (!company) throw new Error('กรุณาระบุชื่อบริษัทผู้รับเหมา');
    if (!job) throw new Error('กรุณาระบุรายละเอียดงาน');
    if (!dateStr) throw new Error('กรุณาระบุวันที่เข้าอบรม');

    const allQuestions = await getAllQuizQuestionsWithKeys();
    if (!allQuestions.length) {
      throw new Error('ยังไม่มีข้อมูลข้อสอบใน Firebase กรุณารันสคริปต์ Migrate ข้อมูลจาก Google Sheet ก่อน');
    }

    let score = 0;
    const totalQuestions = allQuestions.length;
    for (const q of allQuestions) {
      const qNum = Number(q.num);
      const userAns = answers[qNum] != null ? parseInt(answers[qNum], 10) : -1;
      if (typeof q.correctIndex === 'number' && userAns === q.correctIndex) {
        score++;
      }
    }

    const passCriteria = 24;
    const isPass = score >= passCriteria;
    const statusStr = isPass ? 'ผ่านเกณฑ์' : 'ไม่ผ่านเกณฑ์';
    const ratio = totalQuestions > 0 ? score / totalQuestions : 0;
    const percentage = Math.round(ratio * 100);

    const db = getDb();
    const now = new Date();
    const timestamp = formatDateBangkok(now, 'yyyy-MM-dd HH:mm:ss');

    // จัดสรร rowIndex ลำดับถัดไปเพื่อให้ฟังก์ชันลบรายแถวทำงานได้เหมือนเดิม
    const seqRef = db.collection(COLLECTIONS.APP_SETTINGS).doc('quiz_seq');
    let nextRowIndex = 2;
    await db.runTransaction(async (tx) => {
      const snap = await tx.get(seqRef);
      const cur = snap.exists ? Number((snap.data() || {}).lastRowIndex || 1) : 1;
      nextRowIndex = Math.max(cur + 1, 2);
      tx.set(seqRef, { lastRowIndex: nextRowIndex }, { merge: true });
    });

    await db.collection(COLLECTIONS.QUIZ_RECORDS).add({
      rowIndex: nextRowIndex,
      timestamp,
      name: cleanName,
      job,
      trainingDate: dateStr,
      score,
      ratio,
      status: statusStr,
      company,
      createdAtMs: now.getTime()
    });
    invalidateQuizRecordsCache();

    const expiryInfo = checkQuizExpiry(dateStr);

    return {
      success: true,
      name: cleanName,
      company,
      job,
      date: dateStr,
      expiryDate: expiryInfo.expiryDateStr,
      score,
      total: totalQuestions,
      percentage,
      isPass,
      status: statusStr
    };
  } catch (err) {
    return { success: false, error: err.message };
  }
}

async function getPassedTrainedWorkers(filterDate, searchName) {
  try {
    const records = await getAllQuizRecordsOrdered();
    if (!records.length) {
      return { success: true, workers: [], dates: [], companies: [], companyCounts: {}, totalPassed: 0 };
    }

    const db = getDb();
    const todayStr = formatDateBangkok(new Date(), 'yyyy-MM-dd');
    const allWorkers = [];
    const dateSet = {};
    const expiredIds = [];

    for (const r of records) {
      const name = String(r.name || '').trim();
      if (!name) continue;

      const job = String(r.job || '').trim();
      const score = r.score != null ? r.score : '';
      let status = String(r.status || '').trim();
      const company = String(r.company || '').trim();

      const scoreNum = parseInt(score, 10);
      const isOriginallyPass =
        (status.includes('ผ่าน') && !status.includes('ไม่ผ่าน') && !status.includes('หมดอายุ')) ||
        (!isNaN(scoreNum) && scoreNum >= 24);

      const expiryInfo = checkQuizExpiry(r.trainingDate, todayStr);
      const dateStr = expiryInfo.trainingDateStr;

      if (isOriginallyPass && expiryInfo.isExpired) {
        if (status !== 'ใบอนุญาตหมดอายุ') expiredIds.push(r.id);
        status = 'ใบอนุญาตหมดอายุ';
      }

      if (isOriginallyPass && !expiryInfo.isExpired && status !== 'ใบอนุญาตหมดอายุ') {
        if (dateStr) dateSet[dateStr] = true;
        allWorkers.push({
          name: cleanWorkerName(name),
          job,
          company,
          date: dateStr,
          expiryDate: expiryInfo.expiryDateStr,
          score,
          status: status || 'ผ่านเกณฑ์'
        });
      }
    }

    if (expiredIds.length > 0) {
      try {
        const batch = db.batch();
        for (const id of expiredIds.slice(0, 400)) {
          batch.update(db.collection(COLLECTIONS.QUIZ_RECORDS).doc(id), { status: 'ใบอนุญาตหมดอายุ' });
        }
        await batch.commit();
      } catch (eUp) {
        console.error('Error updating expired quiz statuses:', eUp.message);
      }
    }

    const uniqueDates = Object.keys(dateSet).sort().reverse();
    const companyCounts = {};
    allWorkers.forEach((w) => {
      const comp = String(w.company || '').trim();
      if (comp && comp !== '-') {
        companyCounts[comp] = (companyCounts[comp] || 0) + 1;
      }
    });
    const uniqueCompanies = Object.keys(companyCounts).sort((a, b) => a.localeCompare(b, 'th'));

    let filtered = allWorkers;
    if (filterDate && String(filterDate).trim() !== '') {
      const fd = String(filterDate).trim();
      filtered = filtered.filter((w) => w.date === fd);
    }
    if (searchName && String(searchName).trim() !== '') {
      const sn = String(searchName).trim().toLowerCase();
      const snKey = getWorkerComparisonKey(sn);
      filtered = filtered.filter((w) => {
        const wKey = getWorkerComparisonKey(w.name);
        return (
          (w.name || '').toLowerCase().includes(sn) ||
          (wKey && snKey && wKey.includes(snKey)) ||
          (w.company || '').toLowerCase().includes(sn) ||
          (w.job || '').toLowerCase().includes(sn)
        );
      });
    }

    return {
      success: true,
      workers: filtered,
      dates: uniqueDates,
      companies: uniqueCompanies,
      companyCounts,
      totalPassed: allWorkers.length
    };
  } catch (err) {
    return { success: false, error: err.message };
  }
}

async function fetchQuizRecords() {
  try {
    const rawRecords = await getAllQuizRecordsOrdered();
    if (!rawRecords.length) {
      return { success: true, records: [], companies: [], companyCounts: {} };
    }

    const todayStr = formatDateBangkok(new Date(), 'yyyy-MM-dd');
    const records = [];
    for (let i = rawRecords.length - 1; i >= 0; i--) {
      const r = rawRecords[i];
      const name = String(r.name || '').trim();
      if (!name) continue;

      const score = r.score != null ? String(r.score).trim() : '';
      const ratio = r.ratio != null ? String(r.ratio).trim() : '';
      let percentage = '';
      if (ratio) {
        const num = parseFloat(ratio);
        if (!isNaN(num)) {
          percentage = (num <= 1 ? Math.round(num * 100) : Math.round(num)) + '%';
        } else {
          percentage = ratio;
        }
      }

      const status = String(r.status || '').trim();
      const company = String(r.company || '').trim();
      const scoreNum = parseInt(score, 10);
      const isOriginallyPass =
        (status.includes('ผ่าน') && !status.includes('ไม่ผ่าน') && !status.includes('หมดอายุ')) ||
        (!isNaN(scoreNum) && scoreNum >= 24);

      const expiryInfo = checkQuizExpiry(r.trainingDate, todayStr);
      const isExpired = expiryInfo.isExpired;
      const trainingDate = expiryInfo.trainingDateStr || formatDateOnly(r.trainingDate);

      records.push({
        rowIndex: Number(r.rowIndex || i + 2),
        docId: r.id,
        timestamp: formatDateTimeDisplay(r.timestamp),
        name,
        company: company || '-',
        job: String(r.job || '').trim(),
        trainingDate,
        score,
        percentage: percentage || (scoreNum ? Math.round((scoreNum / 26) * 100) + '%' : '-'),
        status: isExpired
          ? 'ใบอนุญาตหมดอายุ'
          : status || (isOriginallyPass ? 'ผ่านเกณฑ์' : 'ไม่ผ่านเกณฑ์'),
        isPass: !isExpired && isOriginallyPass,
        isExpired
      });
    }

    const companyCounts = {};
    records.forEach((rec) => {
      const comp = String(rec.company || '').trim();
      if (comp && comp !== '-') {
        companyCounts[comp] = (companyCounts[comp] || 0) + 1;
      }
    });
    const uniqueCompanies = Object.keys(companyCounts).sort((a, b) => a.localeCompare(b, 'th'));

    return {
      success: true,
      records,
      companies: uniqueCompanies,
      companyCounts
    };
  } catch (err) {
    return { success: false, error: 'เกิดข้อผิดพลาดในการดึงบันทึกการทำแบบทดสอบ: ' + err.message };
  }
}

async function getPublicQuizRecords() {
  return await fetchQuizRecords();
}

async function getSafetyQuizRecords(safetyUser) {
  try {
    const userKey =
      typeof safetyUser === 'object' && safetyUser ? safetyUser.username || safetyUser.phone : safetyUser;
    if (safetyUser !== 'PUBLIC_VIEW' && !(await isSafetyAccount(userKey))) {
      return {
        success: false,
        error: 'ปฏิเสธการเข้าถึง: อนุญาตเฉพาะบัญชี Safety หรือ Admin เท่านั้น'
      };
    }
    return await fetchQuizRecords();
  } catch (err) {
    return { success: false, error: 'เกิดข้อผิดพลาดในการดึงบันทึกการทำแบบทดสอบ: ' + err.message };
  }
}

async function deleteSafetyQuizRecord(safetyUser, rowIndex, nameCheck) {
  try {
    const userKey =
      typeof safetyUser === 'object' && safetyUser ? safetyUser.username || safetyUser.phone : safetyUser;
    if (!(await isSafetyAccount(userKey))) {
      return { success: false, error: 'ปฏิเสธการเข้าถึง: อนุญาตเฉพาะบัญชี Safety หรือ Admin เท่านั้น' };
    }

    const records = await getAllQuizRecordsOrdered();
    const targetRowIdx = parseInt(rowIndex, 10);
    let target = records.find((r) => Number(r.rowIndex) === targetRowIdx);

    if (target && nameCheck && String(target.name || '').trim() !== String(nameCheck).trim()) {
      const byName = [...records]
        .reverse()
        .find((r) => String(r.name || '').trim() === String(nameCheck).trim());
      if (byName) target = byName;
    } else if (!target && nameCheck) {
      target = [...records]
        .reverse()
        .find((r) => String(r.name || '').trim() === String(nameCheck).trim());
    }

    if (!target) {
      return { success: false, error: 'ไม่พบแถวข้อมูลที่ต้องการลบ (แถว ' + rowIndex + ')' };
    }

    const db = getDb();
    await db.collection(COLLECTIONS.QUIZ_RECORDS).doc(target.id).delete();
    invalidateQuizRecordsCache();
    return { success: true, message: 'ลบข้อมูลเรียบร้อยแล้ว' };
  } catch (err) {
    return { success: false, error: 'เกิดข้อผิดพลาดในการลบรายการ: ' + err.message };
  }
}

async function deleteAllFailedQuizRecords(safetyUser) {
  try {
    const userKey =
      typeof safetyUser === 'object' && safetyUser ? safetyUser.username || safetyUser.phone : safetyUser;
    if (!(await isSafetyAccount(userKey))) {
      return { success: false, error: 'ปฏิเสธการเข้าถึง: อนุญาตเฉพาะบัญชี Safety หรือ Admin เท่านั้น' };
    }

    const records = await getAllQuizRecordsOrdered();
    const toDelete = [];
    for (const r of records) {
      const name = String(r.name || '').trim();
      if (!name) continue;
      const score = r.score != null ? parseInt(String(r.score).trim(), 10) : NaN;
      const status = String(r.status || '').trim();
      const isPass =
        (status.includes('ผ่าน') && !status.includes('ไม่ผ่าน')) || (!isNaN(score) && score >= 24);
      if (!isPass) toDelete.push(r.id);
    }

    const db = getDb();
    let deletedCount = 0;
    for (let i = 0; i < toDelete.length; i += 400) {
      const chunk = toDelete.slice(i, i + 400);
      const batch = db.batch();
      chunk.forEach((id) => batch.delete(db.collection(COLLECTIONS.QUIZ_RECORDS).doc(id)));
      await batch.commit();
      deletedCount += chunk.length;
    }
    if (deletedCount > 0) invalidateQuizRecordsCache();

    return {
      success: true,
      count: deletedCount,
      message: 'ลบข้อมูลผู้ไม่ผ่านเกณฑ์เรียบร้อยแล้ว ' + deletedCount + ' รายการ'
    };
  } catch (err) {
    return { success: false, error: 'เกิดข้อผิดพลาดในการลบข้อมูล: ' + err.message };
  }
}

module.exports = {
  getSafetyQuizQuestions,
  checkWorkerQuizStatus,
  submitSafetyQuizResult,
  getPassedTrainedWorkers,
  getPublicQuizRecords,
  getSafetyQuizRecords,
  deleteSafetyQuizRecord,
  deleteAllFailedQuizRecords
};

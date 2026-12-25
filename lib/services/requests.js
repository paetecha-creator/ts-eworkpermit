'use strict';

const { CONFIG, DOCS, REQUEST_HEADERS, getSafetyReviewUrl } = require('../config');
const { getDb, COLLECTIONS } = require('../firebase');
const {
  saveFilesInFolder,
  getRefFolderUrl,
  getRequestFiles,
  refFolderExistsInDrive,
  trashRefFolders
} = require('../drive');
const { isEmailNotifyEnabled, sendSafetyNotificationEmail, sendEmail } = require('../mailer');
const { isLineNotifyEnabled, sendLineTextMessage } = require('../line');
const { isTeamsNotifyEnabled, sendTeamsMessage } = require('../teams');
const {
  formatDateBangkok,
  cleanPhone,
  cleanWorkerName,
  normalizeDateStr,
  formatDateDisplayDMY,
  formatDateRangeDMY,
  parseRequestSeqNum,
  formatRequestRefCode
} = require('../utils');
const { isSafetyAccount, logLoginEvent, getAllAccounts } = require('./auth');

/**
 * แปลง Request document จาก Firestore เป็นอาเรย์ 18 คอลัมน์เหมือนชีต Requests เดิม
 */
function requestDocToRow(docData) {
  const d = docData || {};
  let status = String(d.status || '').trim();
  if (status === 'อนุญาตเข้าทำงาน') status = 'อนุมัติเข้าทำงาน';
  return [
    String(d.submittedAt || ''),
    String(d.ref || ''),
    String(d.contractor || ''),
    String(d.contact || ''),
    cleanPhone(d.phone || ''),
    String(d.email || ''),
    normalizeDateStr(d.workDate || ''),
    normalizeDateStr(d.workEndDate || ''),
    String(d.description || ''),
    String(d.riskTypes || ''),
    String(d.requiredDocs || ''),
    status,
    String(d.safetyNote || ''),
    String(d.note || ''),
    String(d.workers || ''),
    String(d.location || ''),
    String(d.approvedAt || ''),
    String(d.securityNote || '')
  ];
}

let requestsCache = null;
let requestsCacheTs = 0;
const REQUESTS_CACHE_TTL_MS = 20 * 1000;

function invalidateRequestsCache() {
  requestsCache = null;
  requestsCacheTs = 0;
}

async function fetchAllRequestsOrdered(forceRefresh) {
  if (!forceRefresh && requestsCache && Date.now() - requestsCacheTs < REQUESTS_CACHE_TTL_MS) {
    return requestsCache;
  }
  const db = getDb();
  const snap = await db.collection(COLLECTIONS.REQUESTS).get();
  const list = [];
  snap.forEach((doc) => {
    list.push({ id: doc.id, ...(doc.data() || {}) });
  });
  list.sort((a, b) => {
    const oa = Number(a.orderIndex || a.createdAtMs || 0);
    const ob = Number(b.orderIndex || b.createdAtMs || 0);
    if (oa !== ob) return oa - ob;
    return String(a.submittedAt || '').localeCompare(String(b.submittedAt || ''));
  });
  requestsCache = list;
  requestsCacheTs = Date.now();
  return list;
}

/**
 * ค้นหาเอกสารคำขอเป้าหมาย รองรับกรณีมีเลขที่คำขอซ้ำในข้อมูลเก่าโดยเทียบกับ rowHint
 */
function findTargetRequestDoc(allDocs, ref, rowHint, preferredStatuses) {
  if (!allDocs || !allDocs.length || !ref) return null;
  const cleanRef = String(ref).trim().toUpperCase();
  const matches = allDocs.filter((d) => String(d.ref || '').trim().toUpperCase() === cleanRef);
  if (matches.length === 0) return null;
  if (matches.length === 1) return matches[0];

  const normalizeStatusForMatch = (s) => {
    const v = String(s || '').trim() || 'รอตรวจสอบ';
    return v === 'อนุญาตเข้าทำงาน' ? 'อนุมัติเข้าทำงาน' : v;
  };

  const hint = rowHint && typeof rowHint === 'object' ? rowHint : null;
  const hintSubmittedAt = hint ? String(hint.submittedAt || '').trim() : '';
  const hintContractor = hint ? String(hint.contractor || '').trim() : '';
  const hintContact = hint ? String(hint.contact || '').trim() : '';
  const hintWorkDate = hint && hint.workDate ? normalizeDateStr(hint.workDate) : '';
  const hintStatus = hint && hint.status ? normalizeStatusForMatch(hint.status) : '';
  const prefList = Array.isArray(preferredStatuses)
    ? preferredStatuses.map(normalizeStatusForMatch)
    : [];

  let best = matches[matches.length - 1];
  let bestScore = -1;

  for (const doc of matches) {
    let score = 0;
    if (hintSubmittedAt) {
      const rowSubmitted = String(doc.submittedAt || '').trim();
      if (rowSubmitted && rowSubmitted === hintSubmittedAt) {
        score += 200;
      } else if (rowSubmitted && normalizeDateStr(rowSubmitted) === normalizeDateStr(hintSubmittedAt)) {
        score += 80;
      }
    }
    if (hintContractor && String(doc.contractor || '').trim() === hintContractor) score += 120;
    if (hintContact && String(doc.contact || '').trim() === hintContact) score += 60;
    const rowStatus = normalizeStatusForMatch(doc.status);
    if (hintStatus && rowStatus === hintStatus) score += 50;
    if (hintWorkDate && normalizeDateStr(doc.workDate) === hintWorkDate) score += 40;
    if (!hint && prefList.length && prefList.includes(rowStatus)) score += 20;

    if (score >= bestScore) {
      bestScore = score;
      best = doc;
    }
  }
  return best;
}

async function recordDeletedRequestRef(ref) {
  const cleanRef = String(ref || '').trim().toUpperCase();
  if (!cleanRef) return;
  const db = getDb();
  const seqDocRef = db.collection(COLLECTIONS.APP_SETTINGS).doc('request_seq');
  const seqNum = parseRequestSeqNum(cleanRef);

  await db.runTransaction(async (tx) => {
    const snap = await tx.get(seqDocRef);
    const data = snap.exists ? snap.data() || {} : {};
    const curLast = Number(data.lastSeq || 0);
    const deletedRefs = Array.isArray(data.deletedRefs) ? data.deletedRefs.slice() : [];
    if (!deletedRefs.includes(cleanRef)) {
      deletedRefs.push(cleanRef);
      if (deletedRefs.length > 400) deletedRefs.splice(0, deletedRefs.length - 400);
    }
    tx.set(
      seqDocRef,
      {
        lastSeq: Math.max(curLast, seqNum),
        deletedRefs
      },
      { merge: true }
    );
  });
}

/**
 * สร้างเลขที่คำขอใหม่แบบ Monotonic ภายใต้ Firestore Transaction
 * ป้องกันเลขซ้ำเมื่อส่งคำขอพร้อมกัน และไม่นำเลขที่เคยสร้างหรือเคยลบกลับมาใช้อีก
 */
async function allocateNextRequestRef() {
  const db = getDb();
  const seqDocRef = db.collection(COLLECTIONS.APP_SETTINGS).doc('request_seq');

  // อ่านรายการคำขอปัจจุบันเพื่อหาเลขสูงสุดกรณีฐานข้อมูลเพิ่งถูก Migrate
  const existingReqs = await db.collection(COLLECTIONS.REQUESTS).select('ref').get();
  const usedInDb = new Set();
  let maxDbSeq = 0;
  existingReqs.forEach((doc) => {
    const code = String((doc.data() || {}).ref || '').trim().toUpperCase();
    if (!code) return;
    usedInDb.add(code);
    const s = parseRequestSeqNum(code);
    if (s > maxDbSeq) maxDbSeq = s;
  });

  const now = new Date();
  let allocatedRef = '';

  await db.runTransaction(async (tx) => {
    const snap = await tx.get(seqDocRef);
    const data = snap.exists ? snap.data() || {} : {};
    const lastSeq = Number(data.lastSeq || 0);
    const deletedRefs = Array.isArray(data.deletedRefs) ? data.deletedRefs.slice() : [];
    const issuedRefs = Array.isArray(data.issuedRefs) ? data.issuedRefs.slice() : [];

    const usedMap = new Set([...usedInDb, ...deletedRefs, ...issuedRefs]);
    let nextSeq = Math.max(lastSeq, maxDbSeq, existingReqs.size) + 1;

    let candidate = '';
    for (let guard = 0; guard < 1000; guard++) {
      candidate = formatRequestRefCode(now, nextSeq);
      if (!usedMap.has(candidate)) break;
      nextSeq++;
    }

    // ถ้าจำเป็นต้องตรวจสอบ Drive ทำนอก transaction ด้านล่างแล้วจองเลขใหม่หากซ้ำ
    issuedRefs.push(candidate);
    if (issuedRefs.length > 400) issuedRefs.splice(0, issuedRefs.length - 400);

    tx.set(
      seqDocRef,
      {
        lastSeq: nextSeq,
        issuedRefs,
        deletedRefs
      },
      { merge: true }
    );
    allocatedRef = candidate;
  });

  // ตรวจสอบเพิ่มเติมกับ Google Drive (กันกรณีมีโฟลเดอร์ค้างจากอดีต)
  for (let attempt = 0; attempt < 10; attempt++) {
    const existsInDrive = await refFolderExistsInDrive(allocatedRef);
    if (!existsInDrive) break;
    await db.runTransaction(async (tx) => {
      const snap = await tx.get(seqDocRef);
      const data = snap.exists ? snap.data() || {} : {};
      const nextSeq = Number(data.lastSeq || 0) + 1;
      const issuedRefs = Array.isArray(data.issuedRefs) ? data.issuedRefs.slice() : [];
      const candidate = formatRequestRefCode(now, nextSeq);
      issuedRefs.push(candidate);
      if (issuedRefs.length > 400) issuedRefs.splice(0, issuedRefs.length - 400);
      tx.set(seqDocRef, { lastSeq: nextSeq, issuedRefs }, { merge: true });
      allocatedRef = candidate;
    });
  }

  return allocatedRef;
}

function buildRequiredDocsAndMeta(d) {
  const selected = Array.isArray(d.workTypes) ? d.workTypes.slice() : [];
  const desc = String(d.description || '');
  if (desc.includes('ประกายไฟ') || desc.includes('Hot Work')) {
    if (!selected.includes('hot')) selected.push('hot');
  }
  if (desc.includes('ที่สูง') || desc.includes('Height')) {
    if (!selected.includes('height')) selected.push('height');
  }
  if (desc.includes('เครน') || desc.includes('Crane')) {
    if (!selected.includes('crane')) selected.push('crane');
  }
  if (desc.includes('อับอากาศ') || desc.includes('Confine')) {
    if (!selected.includes('confined')) selected.push('confined');
  }
  if (desc.includes('ขุดเจาะ') || desc.includes('Excavation')) {
    if (!selected.includes('excavation')) selected.push('excavation');
  }
  if (!selected.length || (selected.length === 1 && selected[0] === 'cold')) {
    if (!selected.includes('cold')) selected.push('cold');
  } else {
    const coldIdx = selected.indexOf('cold');
    if (coldIdx > -1 && selected.length > 1) selected.splice(coldIdx, 1);
  }

  const required = DOCS.filter(
    (x) => x.key === 'always' || selected.includes(x.key) || (x.key === 'cold' && !selected.length)
  );
  const riskTypeStr = selected.length ? selected.join(', ') : 'cold';
  const docsStr = required.map((x) => x.code).join(', ');
  const requiredList = required.map((x) => `${x.code} ${x.name}`);

  let workersStr = '';
  if (Array.isArray(d.workers) && d.workers.length > 0) {
    workersStr = d.workers
      .map((w, idx) => {
        const cleanWName = cleanWorkerName(w.name);
        const wDate = w.date || d.workDate || '-';
        const wScore = w.score ? `${w.score} คะแนน` : '-';
        return `${idx + 1}. ${cleanWName} (อบรม: ${wDate}, คะแนน: ${wScore})`;
      })
      .join('\n');
  }

  return { required, riskTypeStr, docsStr, requiredList, workersStr };
}

const DUPLICATE_IGNORED_STATUSES = new Set(['ไม่อนุมัติ', 'ปฏิเสธ', 'ยกเลิก', 'ปิดงาน']);

function normalizeCompanyForDupCheck(name) {
  const s = String(name || '')
    .trim()
    .toLowerCase()
    .replace(/[.,()'"\-_/\\]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!s) return '';

  // ตัดคำนำหน้า/คำต่อท้ายประเภทนิติบุคคลออกเพื่อจับคู่บริษัทเดียวกันแม้พิมพ์สั้น-ยาวต่างกัน
  const core = s
    .replace(/^(บริษัท|บจก|บมจ|หจก|ห้างหุ้นส่วนจำกัด|ห้างหุ้นส่วนสามัญ|ร้าน)\s*/i, '')
    .replace(/\s*(จำกัด\s*\(?มหาชน\)?|จำกัด|มหาชน|co\s*ltd|company\s*limited|limited|ltd|plc|inc)\s*$/gi, '')
    .replace(/\s+/g, '');

  if (core.length >= 3) return core;
  return s.replace(/\s+/g, '');
}

function doWorkDateRangesOverlap(startA, endA, startB, endB) {
  const s1 = normalizeDateStr(startA);
  const e1 = normalizeDateStr(endA || startA) || s1;
  const s2 = normalizeDateStr(startB);
  const e2 = normalizeDateStr(endB || startB) || s2;
  if (!s1 || !s2) return false;
  return s1 <= e2 && s2 <= e1;
}

function findDuplicateActiveRequest(allDocs, payload) {
  if (!Array.isArray(allDocs) || !payload) return null;
  const targetCompany = normalizeCompanyForDupCheck(payload.contractor);
  const targetPhone = cleanPhone(payload.phone || '');
  const targetContact = cleanWorkerName(payload.contact || '').toLowerCase().replace(/\s+/g, '');
  const targetStart = normalizeDateStr(payload.workDate);
  const targetEnd = normalizeDateStr(payload.workEndDate || payload.workDate) || targetStart;
  if (!targetStart) return null;

  for (let i = allDocs.length - 1; i >= 0; i--) {
    const doc = allDocs[i];
    if (!doc || !doc.ref) continue;

    let st = String(doc.status || 'รอตรวจสอบ').trim() || 'รอตรวจสอบ';
    if (st === 'อนุญาตเข้าทำงาน') st = 'อนุมัติเข้าทำงาน';
    if (DUPLICATE_IGNORED_STATUSES.has(st)) continue;

    const docStart = normalizeDateStr(doc.workDate);
    const docEnd = normalizeDateStr(doc.workEndDate || doc.workDate) || docStart;
    if (!doWorkDateRangesOverlap(targetStart, targetEnd, docStart, docEnd)) continue;

    const docCompany = normalizeCompanyForDupCheck(doc.contractor);
    const sameCompany = !!(targetCompany && docCompany && targetCompany === docCompany);
    const docPhone = cleanPhone(doc.phone || '');
    const docContact = cleanWorkerName(doc.contact || '').toLowerCase().replace(/\s+/g, '');
    const fallbackSamePerson =
      (!targetCompany || !docCompany) &&
      !!(targetPhone && targetPhone.length >= 9 && docPhone === targetPhone && targetContact && docContact === targetContact);

    if (sameCompany || fallbackSamePerson) {
      return {
        ref: String(doc.ref).trim(),
        contractor: String(doc.contractor || '').trim(),
        status: st,
        workDate: docStart,
        workEndDate: docEnd,
        dateRange: formatDateRangeDMY(docStart, docEnd),
        description: String(doc.description || '').trim()
      };
    }
  }
  return null;
}

async function sendSubmitMails(ref, d, required, isEdit, workersStr, baseUrl) {
  const workEndDate = d.workEndDate || '';
  const dateRangeStr = formatDateRangeDMY(d.workDate, workEndDate);
  const list = required.map((x) => `• ${x.code} ${x.name}`).join('\n');
  const actionText = isEdit ? 'อัปเดต/แก้ไขข้อมูลคำขอ' : 'แจ้งขออนุญาตเข้าทำงานใหม่';

  let body =
    `สถานะการดำเนินการ: ${actionText}\n` +
    `เลขที่คำขอ: ${ref}\n` +
    `ผู้รับเหมา: ${d.contractor}\n` +
    `ผู้ประสานงาน: ${d.contact} (${d.phone})\n`;
  if (d.location) body += `สถานที่ทำงาน: ${d.location}\n`;
  body += `ช่วงเวลาเข้าปฏิบัติงาน: ${dateRangeStr}\nประเภทงาน: ${d.description}\n\n`;
  if (workersStr) {
    body += `รายชื่อผู้ปฏิบัติงานที่ผ่านการอบรม:\n${formatDateDisplayDMY(workersStr)}\n\n`;
  }
  body +=
    `เอกสารที่ต้องส่ง/นำมาในวันปฏิบัติงาน:\n${list}\n\n` +
    'หมายเหตุ: ให้พิมพ์เอกสารทั้งหมดมาในวันที่เข้าปฏิบัติงาน และนำมายื่นที่ หน่วยงานความปลอดภัย เพื่อขออนุญาตเริ่มงาน';

  try {
    const subjectPrefix = isEdit ? '[ขออนุญาตเข้าทำงาน อัปเดต/แก้ไข] ' : '[ขออนุญาตเข้าทำงาน ใหม่] ';
    const emailTopicKey = isEdit ? 'editRequest' : 'newRequest';
    if (await isEmailNotifyEnabled(emailTopicKey)) {
      const workerCount = Array.isArray(d.workers)
        ? d.workers.filter((w) => w && String(w.name || '').trim()).length
        : workersStr
        ? workersStr.split(/\r?\n/).filter(Boolean).length
        : 0;
      const reviewUrl = getSafetyReviewUrl(ref, baseUrl);
      const safetyBody =
        `สถานะการดำเนินการ: ${actionText}\n` +
        `เลขที่คำขอ: ${ref}\n` +
        `ผู้รับเหมา: ${d.contractor || '-'}\n` +
        `ผู้ประสานงาน: ${d.contact || '-'}${d.phone ? ` (${d.phone})` : ''}\n` +
        `ช่วงเวลาเข้าปฏิบัติงาน: ${dateRangeStr || '-'}\n` +
        `ประเภทงาน: ${d.description || '-'}\n` +
        `จำนวนผู้ปฏิบัติงาน: ${workerCount} คน\n` +
        `🔗 เปิดหน้าตรวจสอบและจัดการคำขอ: ${reviewUrl}`;
      await sendSafetyNotificationEmail(`${subjectPrefix}${ref} – ${d.contractor}`, safetyBody);
    }
    if (d.email) {
      await sendEmail({
        to: d.email,
        subject: `ยืนยัน${actionText} ${ref} (${CONFIG.SYSTEM_TITLE})`,
        text: body + CONFIG.CONTRACTOR_EMAIL_FOOTER
      });
    }
  } catch (e) {
    console.error('sendSubmitMails error:', e.message);
  }
}

async function sendSubmitLineAndTeamsNotify(ref, d, isEdit, folderUrl, uploadedFileCount, baseUrl) {
  const topicKey = isEdit ? 'editRequest' : 'newRequest';
  const [sendLine, sendTeams] = await Promise.all([
    isLineNotifyEnabled(topicKey),
    isTeamsNotifyEnabled(topicKey)
  ]);
  if (!sendLine && !sendTeams) return;
  const dateRangeStr = formatDateRangeDMY(d.workDate, d.workEndDate || '');
  const actionText = isEdit ? 'แก้ไขข้อมูล' : 'ผู้รับเหมาส่งคำขอใหม่';

  let fileCount =
    typeof uploadedFileCount === 'number'
      ? uploadedFileCount
      : Array.isArray(d.files)
      ? d.files.length
      : 0;
  let finalFolderUrl = folderUrl || '';

  if (fileCount > 0 && !finalFolderUrl) {
    finalFolderUrl = await getRefFolderUrl(ref);
  } else if (fileCount === 0) {
    try {
      const reqFiles = await getRequestFiles(ref);
      if (reqFiles && reqFiles.success && reqFiles.files.length > 0) {
        fileCount = reqFiles.files.length;
        finalFolderUrl = reqFiles.folderUrl || finalFolderUrl;
      }
    } catch (_e) {}
  }

  const contactText = d.contact
    ? d.phone
      ? `${d.contact} (${d.phone})`
      : d.contact
    : d.phone || '-';
  const locationText = d.location ? `\n📍 สถานที่ทำงาน: ${d.location}` : '';

  let msg =
    `📌 สถานะการดำเนินการ: ${actionText}\n` +
    `🔖 เลขที่คำขอ: ${ref}\n` +
    `🏢 บริษัทผู้รับเหมา: ${d.contractor || '-'}\n` +
    `👤 ผู้ประสานงาน: ${contactText}${locationText}\n` +
    `📅 ช่วงเวลาเข้าทำงาน: ${dateRangeStr}\n` +
    `🔧 ประเภทงาน: ${d.description || '-'}\n` +
    `✉️ อีเมลผู้รับเหมา: ${d.email || '-'}\n` +
    `📁 จำนวนไฟล์เอกสารที่แนบ: ${fileCount} ไฟล์`;

  if (fileCount > 0 && finalFolderUrl) {
    msg += `\n📂 เปิดดูไฟล์: ${finalFolderUrl}`;
  }
  const tasks = [];
  if (sendLine) tasks.push(sendLineTextMessage(msg));
  if (sendTeams) {
    const reviewUrl = getSafetyReviewUrl(ref, baseUrl);
    tasks.push(
      sendTeamsMessage({
        title: isEdit ? `✏️ แก้ไขคำขออนุญาตเข้าทำงาน ${ref}` : `📩 คำขออนุญาตเข้าทำงานใหม่ ${ref}`,
        text: msg,
        accentColor: isEdit ? 'Warning' : 'Accent',
        actionUrl: reviewUrl,
        actionTitle: '🛡️ เปิดหน้าตรวจสอบคำขอ (จป.)'
      })
    );
  }
  await Promise.all(tasks);
}

async function submitRequest(d, ctx) {
  if (!d || !d.contractor || !d.contact || !d.phone || !d.workDate || !d.description) {
    throw new Error('กรอกข้อมูลไม่ครบถ้วน');
  }

  const payload = { ...d };
  const normWorkDate = normalizeDateStr(payload.workDate);
  let normWorkEndDate = normalizeDateStr(payload.workEndDate || '');
  if (!normWorkEndDate) normWorkEndDate = normWorkDate;
  if (normWorkDate && normWorkEndDate < normWorkDate) {
    throw new Error('วันที่สิ้นสุดการทำงานต้องไม่น้อยกว่าวันที่เข้าปฏิบัติงาน');
  }
  payload.workDate = normWorkDate;
  payload.workEndDate = normWorkEndDate;
  payload.contact = cleanWorkerName(payload.contact);
  payload.phone = cleanPhone(payload.phone);

  const { required, riskTypeStr, docsStr, requiredList, workersStr } = buildRequiredDocsAndMeta(payload);
  const cleanSubId = String(payload.submissionId || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .slice(0, 64);

  const db = getDb();

  // ตรวจสอบ Deduplication ด้วย submissionId (กันการกดส่งซ้ำภายใน 10 นาที)
  if (cleanSubId) {
    try {
      const cacheDoc = await db.collection(COLLECTIONS.APP_SETTINGS).doc('runtime_cache').get();
      const cacheData = cacheDoc.exists ? cacheDoc.data() || {} : {};
      const entry = cacheData['sub_' + cleanSubId];
      if (entry && entry.ref && Date.now() - Number(entry.ts || 0) < 10 * 60 * 1000) {
        return {
          ref: entry.ref,
          isEdit: !!entry.isEdit,
          required: requiredList,
          deduplicated: true
        };
      }
    } catch (_e) {}
  }

  let ref = payload.editRef ? String(payload.editRef).trim() : '';
  let isEdit = false;

  if (ref) {
    const allDocs = await fetchAllRequestsOrdered();
    const target = findTargetRequestDoc(allDocs, ref);
    if (target) {
      const currentStatus = String(target.status || '').trim();
      const lockedStatuses = ['อนุมัติเข้าทำงาน', 'อนุญาตเข้าทำงาน', 'ปิดงาน'];
      if (lockedStatuses.includes(currentStatus)) {
        throw new Error(
          `คำขอเลขที่ ${ref} ได้รับการอนุมัติเรียบร้อยแล้ว ข้อมูลทั้งหมดถูกคงไว้ถาวร ไม่อนุญาตให้แก้ไขใดๆ ทั้งสิ้น (สามารถดาวน์โหลดเอกสารได้เท่านั้น)`
        );
      }

      isEdit = true;
      let finalStatus = currentStatus;
      if (currentStatus === 'ขอเอกสารเพิ่มเติม' || !finalStatus) {
        finalStatus = 'รอตรวจสอบ';
      }

      const updates = {
        contractor: payload.contractor,
        contact: payload.contact,
        phone: payload.phone,
        email: payload.email || '',
        workDate: payload.workDate,
        workEndDate: payload.workEndDate,
        description: payload.description,
        riskTypes: riskTypeStr,
        requiredDocs: docsStr,
        status: finalStatus,
        updatedAtMs: Date.now()
      };
      if (workersStr) updates.workers = workersStr;
      if (payload.location !== undefined) updates.location = payload.location || '';

      await db.collection(COLLECTIONS.REQUESTS).doc(target.id).update(updates);
      invalidateRequestsCache();
    }
  }

  if (!isEdit) {
    // ตรวจจับและบล็อคคำขอซ้ำ (ผู้รับเหมาเดิม + เข้าทำงานวันที่เดิมหรือช่วงวันที่ทับซ้อนกับคำขอที่ยังใช้งานอยู่)
    const existingDocs = await fetchAllRequestsOrdered();
    const dup = findDuplicateActiveRequest(existingDocs, payload);
    if (dup) {
      return {
        success: false,
        duplicateBlocked: true,
        existingRef: dup.ref,
        existingContractor: dup.contractor,
        existingStatus: dup.status,
        existingWorkDate: dup.workDate,
        existingWorkEndDate: dup.workEndDate,
        existingDateRange: dup.dateRange,
        existingDescription: dup.description,
        message:
          `พบคำขอเข้าทำงานซ้ำในระบบแล้ว (เลขที่คำขอ ${dup.ref} วันที่ ${dup.dateRange}) ` +
          'หากต้องการเพิ่มเติม/แก้ไขข้อมูลหรือเอกสาร กรุณาไปที่เมนู "สถานะคำขอ" แล้วแก้ไขข้อมูลที่เลขที่คำขอที่เคยส่งไว้ก่อนหน้า'
      };
    }

    ref = await allocateNextRequestRef();
    const now = new Date();
    await db.collection(COLLECTIONS.REQUESTS).add({
      submittedAt: formatDateBangkok(now, 'yyyy-MM-dd HH:mm'),
      ref,
      contractor: payload.contractor,
      contact: payload.contact,
      phone: payload.phone,
      email: payload.email || '',
      workDate: payload.workDate,
      workEndDate: payload.workEndDate,
      description: payload.description,
      riskTypes: riskTypeStr,
      requiredDocs: docsStr,
      status: 'รอตรวจสอบ',
      safetyNote: '',
      note: '',
      workers: workersStr,
      location: payload.location || '',
      approvedAt: '',
      securityNote: '',
      orderIndex: now.getTime(),
      createdAtMs: now.getTime()
    });
    invalidateRequestsCache();
  }

  if (cleanSubId && ref) {
    try {
      await db
        .collection(COLLECTIONS.APP_SETTINGS)
        .doc('runtime_cache')
        .set({ ['sub_' + cleanSubId]: { ref, isEdit, ts: Date.now() } }, { merge: true });
    } catch (_e) {}
  }

  // กรณีไฟล์มีขนาดใหญ่และ client จะอัปโหลดไฟล์แยกทีละไฟล์ก่อนแจ้งเตือน
  if (payload.__deferNotify) {
    return { ref, isEdit, required: requiredList };
  }

  let folderUrl = '';
  let uploadedCount = 0;
  if (Array.isArray(payload.files) && payload.files.length) {
    const saved = await saveFilesInFolder(ref, payload.files);
    uploadedCount = saved.length;
    if (saved && saved.folderUrl) folderUrl = saved.folderUrl;
  }

  const baseUrl = ctx && ctx.baseUrl;
  await Promise.all([
    sendSubmitMails(ref, payload, required, isEdit, workersStr, baseUrl),
    sendSubmitLineAndTeamsNotify(ref, payload, isEdit, folderUrl, uploadedCount, baseUrl)
  ]);

  return { ref, isEdit, required: requiredList };
}

/**
 * เรียกหลังอัปโหลดไฟล์ใหญ่เสร็จสิ้น (สำหรับ flow แยกอัปโหลดของ gas-bridge.js)
 */
async function finalizeSubmitNotifications(ref, d, isEdit, fileCount, folderUrl, ctx) {
  const payload = { ...(d || {}) };
  payload.workDate = normalizeDateStr(payload.workDate);
  payload.workEndDate = normalizeDateStr(payload.workEndDate || payload.workDate);
  payload.contact = cleanWorkerName(payload.contact || '');
  payload.phone = cleanPhone(payload.phone || '');

  const { required, workersStr } = buildRequiredDocsAndMeta(payload);
  const baseUrl = ctx && ctx.baseUrl;
  await Promise.all([
    sendSubmitMails(ref, payload, required, !!isEdit, workersStr, baseUrl),
    sendSubmitLineAndTeamsNotify(ref, payload, !!isEdit, folderUrl || '', Number(fileCount || 0), baseUrl)
  ]);
  return { success: true, ref };
}

async function uploadAdditionalFiles(ref, files, options, ctx) {
  if (!ref) throw new Error('ไม่พบเลขที่คำขอ');
  const opts = options && typeof options === 'object' ? options : {};
  const safetyKey = opts.safetyUser
    ? typeof opts.safetyUser === 'object'
      ? opts.safetyUser.username || opts.safetyUser.phone
      : opts.safetyUser
    : '';
  const isSafetyActor = safetyKey ? await isSafetyAccount(safetyKey) : false;
  const shouldSkipNotify = Boolean(
    opts.__suppressNotify === true ||
      ((opts.skipNotify === true || opts.uploadedBy === 'Safety') && isSafetyActor)
  );

  let saved = [];
  if (Array.isArray(files) && files.length > 0) {
    saved = await saveFilesInFolder(ref, files);
  }

  const db = getDb();
  const allDocs = await fetchAllRequestsOrdered();
  const target = findTargetRequestDoc(allDocs, ref);

  let contractorName = '';
  let dateRangeStr = '';
  if (target) {
    contractorName = String(target.contractor || '').trim();
    dateRangeStr = formatDateRangeDMY(target.workDate, target.workEndDate);
    if (String(target.status || '').trim() === 'ขอเอกสารเพิ่มเติม') {
      await db.collection(COLLECTIONS.REQUESTS).doc(target.id).update({ status: 'รอตรวจสอบ' });
      invalidateRequestsCache();
    }
  }

  const finalCount = opts.__overrideCount !== undefined ? Number(opts.__overrideCount) : saved.length;
  const finalFolderUrl = (saved && saved.folderUrl) || opts.__folderUrl || (await getRefFolderUrl(ref));
  const baseUrl = ctx && ctx.baseUrl;

  if (!shouldSkipNotify && (await isEmailNotifyEnabled('additionalFiles'))) {
    try {
      const reviewUrl = getSafetyReviewUrl(ref, baseUrl);
      const emailBody =
        'มีการดำเนินการแนบเอกสารเพิ่มเติม\n' +
        `เลขที่คำขอ: ${ref}\n` +
        `ผู้รับเหมา: ${contractorName || '-'}\n` +
        `ช่วงเวลาเข้าปฏิบัติงาน: ${dateRangeStr || '-'}\n` +
        `🔗 เปิดหน้าตรวจสอบและจัดการคำขอ: ${reviewUrl}`;
      await sendSafetyNotificationEmail(
        `[ขออนุญาตเข้าทำงาน] แนบไฟล์เอกสารเพิ่มเติม ${ref}${contractorName ? ' – ' + contractorName : ''}`,
        emailBody
      );
    } catch (e) {
      console.error('ส่งอีเมลแจ้งเตือนไฟล์เพิ่มเติมไม่สำเร็จ:', e.message);
    }
  }

  if (!shouldSkipNotify) {
    const [sendLineFiles, sendTeamsFiles] = await Promise.all([
      isLineNotifyEnabled('additionalFiles'),
      isTeamsNotifyEnabled('additionalFiles')
    ]);
    if (sendLineFiles || sendTeamsFiles) {
      let lineMsg =
        '📎 [ขออนุญาตเข้าทำงาน: แนบไฟล์เอกสารเพิ่มเติม]\n' +
        '--------------------------------\n' +
        `🔖 เลขที่คำขอ: ${ref}\n` +
        `📁 มีการอัปโหลดไฟล์เอกสารเพิ่มเติม ${finalCount} ไฟล์ เข้าสู่ Google Drive\n`;
      if (finalFolderUrl) {
        lineMsg += `📂 เปิดดูไฟล์: ${finalFolderUrl}\n`;
      }
      lineMsg += 'กรุณาเข้าสู่ระบบเพื่อตรวจสอบเอกสาร';
      if (sendLineFiles) {
        try {
          await sendLineTextMessage(lineMsg);
        } catch (e) {
          console.error('ส่ง Line แจ้งเตือนไฟล์เพิ่มเติมไม่สำเร็จ:', e.message);
        }
      }
      if (sendTeamsFiles) {
        try {
          const reviewUrl = getSafetyReviewUrl(ref, ctx && ctx.baseUrl);
          await sendTeamsMessage({
            title: `📎 แนบไฟล์เอกสารเพิ่มเติม ${ref}`,
            text: lineMsg,
            accentColor: 'Accent',
            actionUrl: finalFolderUrl || reviewUrl,
            actionTitle: finalFolderUrl ? '📂 เปิดโฟลเดอร์ไฟล์เอกสาร' : '🛡️ เปิดหน้าตรวจสอบคำขอ (จป.)'
          });
        } catch (e) {
          console.error('ส่ง Microsoft Teams แจ้งเตือนไฟล์เพิ่มเติมไม่สำเร็จ:', e.message);
        }
      }
    }
  }

  return { success: true, count: finalCount, files: Array.from(saved), folderUrl: finalFolderUrl };
}

async function getRequestsList(arg1, arg2, arg3) {
  try {
    let filterUser = null;
    let role = '';
    let includeAll = false;

    if (typeof arg1 === 'boolean') {
      includeAll = arg1;
    } else if (typeof arg1 === 'object' && arg1 !== null) {
      filterUser = arg1;
      role = String(arg2 || filterUser.role || '').trim();
      includeAll = !!arg3;
    } else if (typeof arg1 === 'string') {
      role = arg1;
      includeAll = !!arg2;
    }

    let contractorPhone = '';
    let contractorCompany = '';
    let contractorEmail = '';
    if (filterUser) {
      contractorPhone = cleanPhone(filterUser.phone || filterUser.username);
      contractorCompany = String(filterUser.company || '').trim().toLowerCase();
      contractorEmail = String(filterUser.email || '').trim().toLowerCase();
    }

    const isSafetyRole =
      role.toLowerCase() === 'safety' ||
      (filterUser && String(filterUser.role || '').toLowerCase() === 'safety');
    const isAdminRole =
      role.toLowerCase() === 'admin' ||
      (filterUser && String(filterUser.role || '').toLowerCase() === 'admin');
    const isContractorRole = !isSafetyRole && !isAdminRole && role.toLowerCase() === 'contractor';

    if (isSafetyRole) {
      const safetyUserKey = filterUser ? filterUser.username || filterUser.phone : null;
      if (!(await isSafetyAccount(safetyUserKey))) {
        return {
          success: false,
          error:
            'ปฏิเสธการเข้าถึง: อนุญาตให้เฉพาะบัญชี Safety เท่านั้นที่เข้าถึงข้อมูลแผงควบคุมเจ้าหน้าที่ความปลอดภัยได้'
        };
      }
    }

    const allDocs = await fetchAllRequestsOrdered();
    if (!allDocs.length) {
      return { success: true, headers: REQUEST_HEADERS, rows: [] };
    }

    const rows = [];
    for (const doc of allDocs) {
      let statusVal = String(doc.status || '').trim();
      if (statusVal === 'อนุญาตเข้าทำงาน') statusVal = 'อนุมัติเข้าทำงาน';

      if (isContractorRole && !includeAll && filterUser) {
        const rowPhone = cleanPhone(doc.phone);
        const rowCompany = String(doc.contractor || '').trim().toLowerCase();
        const rowEmail = String(doc.email || '').trim().toLowerCase();

        const matchPhone =
          contractorPhone &&
          (rowPhone === contractorPhone ||
            rowPhone.replace(/^0+/, '') === contractorPhone.replace(/^0+/, ''));
        const matchCompany =
          contractorCompany &&
          (rowCompany === contractorCompany ||
            rowCompany.includes(contractorCompany) ||
            contractorCompany.includes(rowCompany));
        const matchEmail = contractorEmail && rowEmail === contractorEmail;

        if (!matchPhone && !matchCompany && !matchEmail) continue;
      }

      if (role.toLowerCase() === 'security') {
        if (statusVal !== 'อนุมัติเข้าทำงาน' && statusVal !== 'ปิดงาน') continue;
      }

      if (!includeAll && !isContractorRole && !isSafetyRole && !isAdminRole && statusVal === 'ปิดงาน') {
        continue;
      }

      rows.push(requestDocToRow(doc));
    }

    return {
      success: true,
      headers: REQUEST_HEADERS,
      rows
    };
  } catch (err) {
    return { success: false, error: err.message };
  }
}

async function resolveApproverDisplayName(safetyUser) {
  if (!safetyUser) return '';
  if (typeof safetyUser === 'object') {
    const directContact = String(safetyUser.contact || safetyUser.name || safetyUser.displayName || '').trim();
    const directUser = String(safetyUser.username || safetyUser.user || '').trim();
    if (directContact) return directContact;
    if (directUser) {
      try {
        const accounts = await getAllAccounts();
        const found = accounts.find(
          (a) =>
            String(a.user || '').trim().toLowerCase() === directUser.toLowerCase() ||
            (cleanPhone(a.phone) && cleanPhone(a.phone) === cleanPhone(directUser))
        );
        if (found && String(found.contact || '').trim()) return String(found.contact).trim();
      } catch (_e) {}
      return directUser;
    }
    return '';
  }
  const raw = String(safetyUser).trim();
  if (!raw) return '';
  try {
    const accounts = await getAllAccounts();
    const found = accounts.find(
      (a) =>
        String(a.user || '').trim().toLowerCase() === raw.toLowerCase() ||
        (cleanPhone(a.phone) && cleanPhone(a.phone) === cleanPhone(raw))
    );
    if (found && String(found.contact || '').trim()) return String(found.contact).trim();
  } catch (_e) {}
  return raw;
}

async function updateRequestStatus(ref, newStatus, note, safetyUser, newDates, rowHint) {
  if (!ref || !newStatus) throw new Error('ข้อมูลไม่ครบถ้วน');

  let normalizedStatus = newStatus;
  if (normalizedStatus === 'อนุมัติเข้าทำงาน') {
    normalizedStatus = 'อนุญาตเข้าทำงาน';
  }

  const allDocs = await fetchAllRequestsOrdered();
  const target = findTargetRequestDoc(allDocs, ref, rowHint, ['รอตรวจสอบ', 'ขอเอกสารเพิ่มเติม']);
  if (!target) throw new Error('ไม่พบคำขอเลขที่ ' + ref);

  const isApproval = normalizedStatus === 'อนุญาตเข้าทำงาน' || normalizedStatus === 'อนุมัติเข้าทำงาน';
  const approverName = isApproval ? await resolveApproverDisplayName(safetyUser) : '';

  const updates = { status: normalizedStatus, updatedAtMs: Date.now() };
  if (isApproval) {
    updates.approvedAt = formatDateBangkok(new Date(), 'yyyy-MM-dd HH:mm');
    if (approverName) updates.approvedBy = approverName;
  }
  if (note !== undefined && note !== null) {
    updates.safetyNote = String(note);
  }

  let updatedWorkDate = null;
  let updatedWorkEndDate = null;
  let updatedDateRange = null;

  if (newDates && newDates.workDate) {
    const sDate = normalizeDateStr(newDates.workDate);
    let eDate = normalizeDateStr(newDates.workEndDate || sDate);
    if (sDate) {
      if (!eDate || eDate < sDate) eDate = sDate;
      updates.workDate = sDate;
      updates.workEndDate = eDate;
      updatedWorkDate = sDate;
      updatedWorkEndDate = eDate;
      updatedDateRange = formatDateRangeDMY(sDate, eDate);
    }
  }

  const db = getDb();
  await db.collection(COLLECTIONS.REQUESTS).doc(target.id).update(updates);
  invalidateRequestsCache();

  const contractor = target.contractor || '';
  const contact = target.contact || '';
  const phone = cleanPhone(target.phone || '');
  const email = target.email || '';
  const description = target.description || '';

  if (normalizedStatus === 'อนุญาตเข้าทำงาน' || normalizedStatus === 'อนุมัติเข้าทำงาน') {
    const sStr = updatedWorkDate || normalizeDateStr(target.workDate);
    const eStr = updatedWorkEndDate || normalizeDateStr(target.workEndDate) || sStr;
    if (!updatedWorkDate && sStr) updatedWorkDate = sStr;
    if (!updatedWorkEndDate && eStr) updatedWorkEndDate = eStr;
    const approvalWorkDateStr = updatedDateRange || formatDateRangeDMY(sStr, eStr) || '-';

    const [sendLineApproved, sendTeamsApproved] = await Promise.all([
      isLineNotifyEnabled('safetyApproved'),
      isTeamsNotifyEnabled('safetyApproved')
    ]);
    if (sendLineApproved || sendTeamsApproved) {
      const approveMsg =
        '✅ [จป. อนุมัติคำขอเข้าทำงานแล้ว]\n' +
        '--------------------------------\n' +
        `🔖 เลขที่คำขอ: ${ref}\n` +
        `🏢 บริษัท: ${contractor || '-'}\n` +
        `📅 วันที่เข้าทำงาน: ${approvalWorkDateStr}\n` +
        `🛡️ ผู้อนุมัติ (จป.): ${approverName || '-'}`;
      if (sendLineApproved) {
        try {
          await sendLineTextMessage(approveMsg);
        } catch (eLine) {
          console.error('ส่ง Line แจ้งเตือนอนุมัติคำขอไม่สำเร็จ:', eLine.message);
        }
      }
      if (sendTeamsApproved) {
        try {
          await sendTeamsMessage({
            title: `✅ จป. อนุมัติคำขอเข้าทำงานแล้ว ${ref}`,
            text: approveMsg,
            accentColor: 'Good'
          });
        } catch (eTeams) {
          console.error('ส่ง Microsoft Teams แจ้งเตือนอนุมัติคำขอไม่สำเร็จ:', eTeams.message);
        }
      }
    }

    if (await isEmailNotifyEnabled('safetyApproved')) {
      try {
        let safetyApproveBody =
          'แจ้งเตือน: เจ้าหน้าที่ความปลอดภัยได้อนุมัติคำขอเข้าทำงานเรียบร้อยแล้ว\n\n' +
          `เลขที่คำขอ: ${ref}\n` +
          `บริษัท: ${contractor || '-'}\n` +
          `ผู้ประสานงาน: ${contact || '-'}${phone ? ` (${phone})` : ''}\n` +
          `วันที่เข้าทำงาน: ${approvalWorkDateStr}\n` +
          `รายละเอียดงาน: ${description || '-'}\n` +
          `ผู้อนุมัติ (จป.): ${approverName || '-'}\n`;
        if (note) safetyApproveBody += `หมายเหตุจาก จป.: ${note}\n`;
        await sendSafetyNotificationEmail(
          `[จป. อนุมัติคำขอแล้ว] ${ref} – ${contractor || '-'}`,
          safetyApproveBody
        );
      } catch (eMail) {
        console.error('ส่งอีเมลแจ้งเตือน จป. อนุมัติคำขอไม่สำเร็จ:', eMail.message);
      }
    }
  }

  if (email) {
    let subject = '';
    let body =
      `เรียน ${contractor} (คุณ${contact})\n\n` +
      `เลขที่คำขอ: ${ref}\n` +
      `ประเภทงาน: ${description}\n` +
      `สถานะปัจจุบัน: ${normalizedStatus}\n`;
    if (isApproval && approverName) body += `ผู้อนุมัติ (จป.): ${approverName}\n`;
    if (updatedDateRange) body += `วันที่เข้าปฏิบัติงาน: ${updatedDateRange}\n`;
    body += '\n';
    if (note) body += `ข้อความจากเจ้าหน้าที่ความปลอดภัย:\n${note}\n\n`;

    if (normalizedStatus === 'อนุญาตเข้าทำงาน' || normalizedStatus === 'อนุมัติเข้าทำงาน') {
      subject = `[อนุญาตแล้ว] คำขออนุญาตเข้าทำงาน ${ref} – ${contractor}`;
      body +=
        'คำขอของคุณได้รับ "อนุญาตเข้าทำงาน" เรียบร้อยแล้ว กรุณาพิมพ์เอกสารและแบบฟอร์มที่เกี่ยวข้องนำติดตัวมาในวันเข้าปฏิบัติงานเพื่อยื่นต่อ หน่วยงานความปลอดภัย\n';
    } else if (normalizedStatus === 'ขอเอกสารเพิ่มเติม') {
      subject = `[ขอเอกสารเพิ่มเติม] คำขออนุญาตเข้าทำงาน ${ref} – ${contractor}`;
      body += 'เจ้าหน้าที่ความปลอดภัยร้องขอให้แนบเอกสารเพิ่มเติม กรุณาเข้าสู่ระบบเพื่อแนบเอกสารหรืออัปเดตข้อมูล\n';
    } else if (normalizedStatus === 'ปิดงาน') {
      subject = `[ปิดงานเรียบร้อย] คำขออนุญาตเข้าทำงาน ${ref} – ${contractor}`;
      body += 'คำขออนุญาตเข้าทำงานได้รับการบันทึกปิดงานเรียบร้อยแล้ว\n';
    } else {
      subject = `[อัปเดตสถานะ: ${normalizedStatus}] คำขออนุญาตเข้าทำงาน ${ref}`;
    }
    body += CONFIG.CONTRACTOR_EMAIL_FOOTER;
    try {
      await sendEmail({ to: email, subject, text: body });
    } catch (e) {
      console.error('ส่งอีเมลแจ้งผู้รับเหมาไม่สำเร็จ:', e.message);
    }
  }

  return {
    success: true,
    ref,
    newStatus: normalizedStatus,
    workDate: updatedWorkDate,
    workEndDate: updatedWorkEndDate,
    dateRange: updatedDateRange
  };
}

async function updateRequestWorkDates(ref, newWorkDate, newWorkEndDate, safetyUser, rowHint) {
  if (!ref) throw new Error('ไม่พบเลขที่คำขอ');
  const sDate = normalizeDateStr(newWorkDate);
  let eDate = normalizeDateStr(newWorkEndDate);
  if (!sDate) throw new Error('กรุณาระบุวันที่เริ่มต้นเข้าปฏิบัติงาน');
  if (!eDate) eDate = sDate;
  if (eDate < sDate) throw new Error('วันที่สิ้นสุดการทำงานต้องไม่น้อยกว่าวันที่เข้าปฏิบัติงาน');

  const userKey =
    typeof safetyUser === 'object' && safetyUser ? safetyUser.username || safetyUser.phone : safetyUser;
  if (!(await isSafetyAccount(userKey))) {
    throw new Error(
      'ปฏิเสธการเข้าถึง: อนุญาตให้เฉพาะเจ้าหน้าที่ความปลอดภัย (Safety) หรือ Admin เท่านั้นที่แก้ไขวันที่ทำงานได้'
    );
  }

  const allDocs = await fetchAllRequestsOrdered();
  const target = findTargetRequestDoc(allDocs, ref, rowHint);
  if (!target) throw new Error('ไม่พบคำขอเลขที่ ' + ref);

  const db = getDb();
  await db.collection(COLLECTIONS.REQUESTS).doc(target.id).update({
    workDate: sDate,
    workEndDate: eDate,
    updatedAtMs: Date.now()
  });
  invalidateRequestsCache();

  return {
    success: true,
    ref,
    workDate: sDate,
    workEndDate: eDate,
    dateRange: formatDateRangeDMY(sDate, eDate)
  };
}

/**
 * แก้ไข/เพิ่ม/ลบ รายชื่อผู้ปฏิบัติงานที่ผ่านการอบรมของคำขอ (เฉพาะเจ้าหน้าที่ความปลอดภัย Safety หรือ Admin)
 */
async function updateRequestWorkers(ref, workersInput, safetyUser, rowHint) {
  if (!ref) throw new Error('ไม่พบเลขที่คำขอ');

  const userKey =
    typeof safetyUser === 'object' && safetyUser ? safetyUser.username || safetyUser.phone : safetyUser;
  if (!(await isSafetyAccount(userKey))) {
    throw new Error(
      'ปฏิเสธการเข้าถึง: อนุญาตให้เฉพาะเจ้าหน้าที่ความปลอดภัย (Safety) หรือ Admin เท่านั้นที่แก้ไขรายชื่อผู้ปฏิบัติงานได้'
    );
  }

  const list = Array.isArray(workersInput) ? workersInput : [];
  const normalized = [];
  for (let i = 0; i < list.length; i++) {
    const w = list[i];
    if (!w) continue;
    const cleanWName = cleanWorkerName(w.name || '');
    if (!cleanWName) continue;
    const rawDate = String(w.date || '').trim();
    const wDate = rawDate && rawDate !== '-' ? normalizeDateStr(rawDate) : '-';
    const rawScore = String(w.score != null ? w.score : '')
      .replace(/คะแนน/g, '')
      .trim();
    const wScore = rawScore && rawScore !== '-' ? `${rawScore} คะแนน` : '-';
    normalized.push({ name: cleanWName, date: wDate, score: wScore });
  }

  const workersStr = normalized
    .map((w, idx) => `${idx + 1}. ${w.name} (อบรม: ${w.date}, คะแนน: ${w.score})`)
    .join('\n');

  const allDocs = await fetchAllRequestsOrdered();
  const target = findTargetRequestDoc(allDocs, ref, rowHint);
  if (!target) throw new Error('ไม่พบคำขอเลขที่ ' + ref);

  const db = getDb();
  await db.collection(COLLECTIONS.REQUESTS).doc(target.id).update({
    workers: workersStr,
    updatedAtMs: Date.now()
  });
  invalidateRequestsCache();

  return {
    success: true,
    ref: String(ref).trim(),
    workersStr,
    count: normalized.length
  };
}

async function saveSafetyNote(ref, note, safetyUser, rowHint) {
  if (safetyUser) {
    const key = typeof safetyUser === 'object' ? safetyUser.username || safetyUser.phone : safetyUser;
    if (!(await isSafetyAccount(key))) {
      return {
        success: false,
        error: 'ปฏิเสธการดำเนินการ: บัญชีของคุณไม่มีสิทธิ์เจ้าหน้าที่ความปลอดภัย'
      };
    }
  }
  if (!ref) throw new Error('ไม่พบเลขที่คำขอ');

  const allDocs = await fetchAllRequestsOrdered();
  const target = findTargetRequestDoc(allDocs, ref, rowHint);
  if (!target) throw new Error('ไม่พบคำขอเลขที่ ' + ref);

  const db = getDb();
  await db.collection(COLLECTIONS.REQUESTS).doc(target.id).update({ note: note || '' });
  invalidateRequestsCache();
  return { success: true, ref, note: note || '' };
}

async function saveSecurityPassNote(ref, note, rowHint) {
  if (!ref) throw new Error('ไม่พบเลขที่คำขอ');
  const allDocs = await fetchAllRequestsOrdered();
  const target = findTargetRequestDoc(allDocs, ref, rowHint, [
    'อนุมัติเข้าทำงาน',
    'อนุญาตเข้าทำงาน',
    'ปิดงาน'
  ]);
  if (!target) throw new Error('ไม่พบคำขอเลขที่ ' + ref);

  const cleanNote = note !== null && note !== undefined ? String(note).trim() : '';
  const db = getDb();
  await db.collection(COLLECTIONS.REQUESTS).doc(target.id).update({ securityNote: cleanNote });
  invalidateRequestsCache();
  return { success: true, ref: String(ref).trim(), note: cleanNote };
}

async function deleteRequestByAdmin(ref, adminUser, rowHint) {
  if (!ref) throw new Error('ไม่พบเลขที่คำขอ');
  if (!adminUser || String(adminUser.role || '').trim().toLowerCase() !== 'admin') {
    throw new Error('ปฏิเสธการเข้าถึง: เฉพาะผู้ดูแลระบบ (Admin) เท่านั้นที่สามารถลบคำขอได้');
  }

  const cleanRef = String(ref).trim().toUpperCase();
  const allDocs = await fetchAllRequestsOrdered();
  const target = findTargetRequestDoc(allDocs, cleanRef, rowHint);
  if (!target) throw new Error('ไม่พบคำขอเลขที่ ' + cleanRef + ' ในระบบ');

  const duplicateRefCount = allDocs.filter(
    (d) => String(d.ref || '').trim().toUpperCase() === cleanRef
  ).length;

  await recordDeletedRequestRef(cleanRef);
  const db = getDb();
  await db.collection(COLLECTIONS.REQUESTS).doc(target.id).delete();
  invalidateRequestsCache();

  if (duplicateRefCount <= 1) {
    await trashRefFolders(cleanRef);
  }

  await logLoginEvent(
    adminUser.username || 'Admin',
    'Admin',
    adminUser.contact || 'Admin',
    target.contractor || '',
    'ลบคำขอเข้าทำงานเลขที่ ' + cleanRef + ' ออกจากระบบสำเร็จ'
  );

  return {
    success: true,
    ref: cleanRef,
    message: 'ลบคำขอเลขที่ ' + cleanRef + ' เรียบร้อยแล้ว'
  };
}

async function rejectAndDeleteRequestBySafety(ref, note, safetyUser, rowHint) {
  if (!ref) throw new Error('ไม่พบเลขที่คำขอ');
  const userKey =
    typeof safetyUser === 'object' && safetyUser ? safetyUser.username || safetyUser.phone : safetyUser;
  if (!(await isSafetyAccount(userKey))) {
    throw new Error('ปฏิเสธการดำเนินการ: อนุญาตเฉพาะเจ้าหน้าที่ความปลอดภัย (Safety) หรือ Admin เท่านั้น');
  }

  const cleanRef = String(ref).trim().toUpperCase();
  const allDocs = await fetchAllRequestsOrdered();
  const target = findTargetRequestDoc(allDocs, cleanRef, rowHint, ['รอตรวจสอบ', 'ขอเอกสารเพิ่มเติม']);
  if (!target) throw new Error('ไม่พบคำขอเลขที่ ' + cleanRef + ' ในระบบ');

  const duplicateRefCount = allDocs.filter(
    (d) => String(d.ref || '').trim().toUpperCase() === cleanRef
  ).length;

  await recordDeletedRequestRef(cleanRef);
  const db = getDb();
  await db.collection(COLLECTIONS.REQUESTS).doc(target.id).delete();
  invalidateRequestsCache();

  if (duplicateRefCount <= 1) {
    await trashRefFolders(cleanRef);
  }

  await logLoginEvent(
    (safetyUser && safetyUser.username) || String(userKey || 'Safety'),
    (safetyUser && safetyUser.role) || 'Safety',
    (safetyUser && safetyUser.contact) || 'Safety',
    target.contractor || '',
    'ไม่อนุมัติและลบคำขอเลขที่ ' + cleanRef + ' ออกจากระบบสำเร็จ'
  );

  return {
    success: true,
    ref: cleanRef,
    message: 'ไม่อนุมัติและลบคำขอเลขที่ ' + cleanRef + ' เรียบร้อยแล้ว'
  };
}

async function notifyApprovedDocsDownloaded(ref, actionDesc, contractorUser) {
  try {
    if (!ref) return { success: false, error: 'ไม่พบเลขที่คำขอ' };
    const [sendLine, sendEmailFlag, sendTeams] = await Promise.all([
      isLineNotifyEnabled('contractorDownloaded'),
      isEmailNotifyEnabled('contractorDownloaded'),
      isTeamsNotifyEnabled('contractorDownloaded')
    ]);
    if (!sendLine && !sendEmailFlag && !sendTeams) {
      return {
        success: true,
        disabled: true,
        message: 'ปิดการแจ้งเตือนทั้ง LINE, อีเมล และ Microsoft Teams สำหรับหัวข้อนี้ไว้'
      };
    }

    const cleanRef = String(ref).trim().toUpperCase();
    const db = getDb();
    const cacheRef = db.collection(COLLECTIONS.APP_SETTINGS).doc('runtime_cache');
    const propKey = 'dl_' + cleanRef;
    const nowTime = Date.now();
    const ONE_HOUR_MS = 60 * 60 * 1000;

    const cacheSnap = await cacheRef.get();
    const lastTime = cacheSnap.exists ? Number((cacheSnap.data() || {})[propKey] || 0) : 0;
    if (lastTime && nowTime - lastTime < ONE_HOUR_MS) {
      return { success: true, throttled: true, message: 'แจ้งเตือนคำขอนี้ไปแล้วภายใน 1 ชั่วโมง' };
    }

    const allDocs = await fetchAllRequestsOrdered();
    const target = findTargetRequestDoc(allDocs, cleanRef);
    if (!target) return { success: false, error: 'ไม่พบข้อมูลคำขอ' };

    await cacheRef.set({ [propKey]: nowTime }, { merge: true });

    const contractor = target.contractor || (contractorUser && contractorUser.company) || '-';
    const contact = cleanWorkerName(target.contact || (contractorUser && contractorUser.contact) || '-');
    const phone = target.phone
      ? cleanPhone(target.phone)
      : (contractorUser && contractorUser.phone) || '-';
    const dateRange = formatDateRangeDMY(target.workDate, target.workEndDate);
    const workDesc = target.description || '-';
    const location = target.location || '-';
    const nowStr = formatDateBangkok(new Date(), 'dd-MM-yyyy HH:mm:ss');
    const actText = actionDesc || 'เข้าดูและดาวน์โหลดเอกสาร';

    const msg =
      '📥 [ผู้รับเหมากดดาวน์โหลดเอกสารที่อนุมัติแล้ว]\n' +
      '--------------------------------\n' +
      `🔖 เลขที่คำขอ: ${ref}\n` +
      `🏢 บริษัทผู้รับเหมา: ${contractor}\n` +
      `⏰ วันเวลา: ${nowStr}`;

    if (sendLine) await sendLineTextMessage(msg);
    if (sendTeams) {
      await sendTeamsMessage({
        title: `📥 ผู้รับเหมากดดาวน์โหลดเอกสารที่อนุมัติแล้ว ${ref}`,
        text: msg,
        accentColor: 'Accent'
      });
    }
    if (sendEmailFlag) {
      const emailBody =
        'ผู้รับเหมากดดาวน์โหลดเอกสารที่อนุมัติแล้ว\n\n' +
        `เลขที่คำขอ: ${ref}\n` +
        `บริษัทผู้รับเหมา: ${contractor}\n` +
        `ผู้ประสานงาน: ${contact}${phone && phone !== '-' ? ` (${phone})` : ''}\n` +
        `ช่วงเวลาเข้าทำงาน: ${dateRange || '-'}\n` +
        `สถานที่ทำงาน: ${location}\n` +
        `งาน: ${workDesc}\n` +
        `การดำเนินการ: ${actText}\n` +
        `วันเวลา: ${nowStr}`;
      await sendSafetyNotificationEmail(`[ผู้รับเหมาดาวน์โหลดเอกสาร] ${ref} – ${contractor}`, emailBody);
    }

    return { success: true };
  } catch (err) {
    console.error('notifyApprovedDocsDownloaded error:', err.message);
    return { success: false, error: err.message };
  }
}

module.exports = {
  fetchAllRequestsOrdered,
  submitRequest,
  finalizeSubmitNotifications,
  uploadAdditionalFiles,
  getRequestsList,
  updateRequestStatus,
  updateRequestWorkDates,
  updateRequestWorkers,
  saveSafetyNote,
  saveSecurityPassNote,
  deleteRequestByAdmin,
  rejectAndDeleteRequestBySafety,
  notifyApprovedDocsDownloaded,
  normalizeCompanyForDupCheck,
  doWorkDateRangesOverlap,
  findDuplicateActiveRequest,
  resolveApproverDisplayName
};

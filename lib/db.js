/**
 * TOHOKU SOLUTIONS Co., Ltd. — SafeGuard Portal
 * Backend Data Layer (Firebase Cloud Firestore via firebase-admin)
 *
 * Implements 100% feature parity with Code.gs, auto-seeded from the
 * exported Google Sheet snapshot in lib/initial-seed.json.
 */
const fs = require('node:fs');
const path = require('node:path');
const { getFirestoreDb, getFirebaseProjectId } = require('./firebase');

const DEFAULT_ADMIN_PIN = /^\d{6}$/.test(process.env.DEFAULT_ADMIN_PIN || '')
  ? process.env.DEFAULT_ADMIN_PIN
  : '122333';
const DEFAULT_LINE_GROUP_URL = 'https://line.me/ti/g/3rMqa9aCUX';

const COLLECTIONS = {
  META: 'meta',
  CONTACTS: 'emergencyContacts',
  AREAS: 'workAreas',
  MEASURES: 'safetyMeasures',
  LOGS: 'inspectionLogs',
  HOTLINES: 'hotlines',
  CRITICAL_EQ: 'criticalEquipment',
  FLOWCHART: 'holidayFlowchart',
  FILES: 'downloadFiles'
};

const FILE_CHUNK_SIZE = 480000; // ~480 KB base64 per Firestore chunk doc (safe < 1 MB limit)

let _seedCache = null;
let _initializedMem = false;
let _initialDataCache = null;
let _initialDataCacheAt = 0;

function loadSeedSnapshot() {
  if (_seedCache) return _seedCache;
  try {
    // Static require ensures Vercel's @vercel/nft bundler always packages initial-seed.json
    _seedCache = require('./initial-seed.json');
  } catch {
    const seedPath = path.join(__dirname, 'initial-seed.json');
    _seedCache = JSON.parse(fs.readFileSync(seedPath, 'utf8'));
  }
  return _seedCache;
}

function getDb() {
  if (process.env.LOCAL_DEMO_MODE === 'true') {
    const { getMemoryDb } = require('./memory-store');
    return getMemoryDb();
  }
  return getFirestoreDb();
}

function clearInitialDataCache() {
  _initialDataCache = null;
  _initialDataCacheAt = 0;
}

// ===========================================================================
// Bangkok Timezone Date / ID Helpers (Matches GAS Utilities.formatDate)
// ===========================================================================
function getBangkokParts(date = new Date()) {
  const fmt = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Bangkok',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false
  });
  const map = {};
  for (const p of fmt.formatToParts(date)) {
    if (p.type !== 'literal') map[p.type] = p.value;
  }
  // Handle midnight "24" edge case in some ICU builds
  if (map.hour === '24') map.hour = '00';
  return map;
}

function formatNow(date = new Date()) {
  const p = getBangkokParts(date);
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}`;
}

function formatNowIsoMinute(date = new Date()) {
  const p = getBangkokParts(date);
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

function normalizeIsoDateTime(val) {
  if (val === null || val === undefined || val === '') return '';
  if (val instanceof Date && !isNaN(val.getTime())) {
    return formatNowIsoMinute(val);
  }
  const s = String(val).trim();
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(s)) return s.slice(0, 16);
  const spaceMatch = s.match(/^(\d{4}-\d{2}-\d{2})[ ](\d{2}:\d{2})/);
  if (spaceMatch) return `${spaceMatch[1]}T${spaceMatch[2]}`;
  const parsed = new Date(s);
  if (!isNaN(parsed.getTime())) return formatNowIsoMinute(parsed);
  return s;
}

function generateId(prefix) {
  const p = getBangkokParts(new Date());
  const stamp = `${p.year.slice(-2)}${p.month}${p.day}${p.hour}${p.minute}${p.second}`;
  const rand = Math.floor(100 + Math.random() * 900);
  return `${prefix}-${stamp}-${rand}`;
}

function evaluateInspectionWindow(settings) {
  const enabled = String(settings.inspectionWindowEnabled || 'false').toLowerCase() === 'true';
  const openAt = normalizeIsoDateTime(settings.inspectionOpenAt);
  const closeAt = normalizeIsoDateTime(settings.inspectionCloseAt);
  const nowIso = formatNowIsoMinute();

  if (!enabled || (!openAt && !closeAt)) {
    return { enabled: false, state: 'always_open', isOpen: true, openAt, closeAt, serverNowIso: nowIso };
  }
  if (openAt && nowIso < openAt) {
    return { enabled: true, state: 'before_open', isOpen: false, openAt, closeAt, serverNowIso: nowIso };
  }
  if (closeAt && nowIso > closeAt) {
    return { enabled: true, state: 'closed', isOpen: false, openAt, closeAt, serverNowIso: nowIso };
  }
  return { enabled: true, state: 'open', isOpen: true, openAt, closeAt, serverNowIso: nowIso };
}

// ===========================================================================
// Firestore Batch Commit Helper (splits into <= 400 ops per batch)
// ===========================================================================
async function commitOperations(db, ops) {
  const CHUNK = 400;
  for (let i = 0; i < ops.length; i += CHUNK) {
    const batch = db.batch();
    const slice = ops.slice(i, i + CHUNK);
    for (const op of slice) {
      if (op.type === 'set') batch.set(op.ref, op.data, op.options || {});
      else if (op.type === 'update') batch.update(op.ref, op.data);
      else if (op.type === 'delete') batch.delete(op.ref);
    }
    await batch.commit();
  }
}

async function clearCollection(db, colName) {
  const snap = await db.collection(colName).get();
  if (snap.empty) return;
  const ops = [];
  for (const doc of snap.docs) {
    if (colName === COLLECTIONS.FILES) {
      const chunks = await doc.ref.collection('chunks').get();
      chunks.docs.forEach(c => ops.push({ type: 'delete', ref: c.ref }));
    }
    ops.push({ type: 'delete', ref: doc.ref });
  }
  await commitOperations(db, ops);
}

// ===========================================================================
// Auto-Initialization & Seeding from Google Sheet Snapshot
// ===========================================================================
async function seedDatabaseFromSnapshot(force = false) {
  const db = getDb();
  const initRef = db.collection(COLLECTIONS.META).doc('init');
  const initSnap = await initRef.get();

  if (initSnap.exists && !force) {
    _initializedMem = true;
    return { seeded: false, message: 'Database already initialized' };
  }

  const seed = loadSeedSnapshot();
  const now = formatNow();

  if (force) {
    await Promise.all([
      clearCollection(db, COLLECTIONS.CONTACTS),
      clearCollection(db, COLLECTIONS.AREAS),
      clearCollection(db, COLLECTIONS.MEASURES),
      clearCollection(db, COLLECTIONS.LOGS),
      clearCollection(db, COLLECTIONS.HOTLINES),
      clearCollection(db, COLLECTIONS.CRITICAL_EQ),
      clearCollection(db, COLLECTIONS.FLOWCHART),
      clearCollection(db, COLLECTIONS.FILES)
    ]);
  }

  const ops = [];

  // 1. Settings
  const settingsData = Object.assign({
    orgName: 'TOHOKU SOLUTIONS CO., LTD.',
    orgSubName: 'บริษัท โทโฮกุ โซลูชั่นส์ จำกัด · สวนอุตสาหกรรมโรจนะ',
    cycleName: 'มาตรการความปลอดภัยช่วงวันหยุดยาว & เครือข่ายฉุกเฉิน ERT',
    periodText: 'ช่วงวันหยุดยาวเทศกาล (ตรวจสอบก่อนปิดพื้นที่)',
    revisedDate: '16 DEC 2026 (Issued by SAFETY UNIT)',
    emergencyNote: 'พบเหตุฉุกเฉิน: ประเมินสถานการณ์ สวม PPE ระงับเหตุเบื้องต้น และแจ้งหัวหน้างาน / SAFETY UNIT (Ext. 136) ทันที',
    lineGroupUrl: DEFAULT_LINE_GROUP_URL,
    flowchartTitleEn: 'Safety measures during the long holiday',
    flowchartTitleTh: 'มาตรการความปลอดภัยช่วงวันหยุดยาว',
    inspectionWindowEnabled: 'false',
    inspectionOpenAt: '',
    inspectionCloseAt: '',
    lastUpdated: now
  }, seed.settings || {});

  ops.push({
    type: 'set',
    ref: db.collection(COLLECTIONS.META).doc('settings'),
    data: settingsData
  });

  // 2. Admin PIN (keep existing PIN unless missing)
  const authRef = db.collection(COLLECTIONS.META).doc('adminAuth');
  const authSnap = await authRef.get();
  if (!authSnap.exists) {
    ops.push({
      type: 'set',
      ref: authRef,
      data: { pin: DEFAULT_ADMIN_PIN, updatedAt: now }
    });
  }

  // 3. Contacts
  (seed.contacts || []).forEach((c, idx) => {
    const id = c.id || `CNT-${String(idx + 1).padStart(3, '0')}`;
    ops.push({
      type: 'set',
      ref: db.collection(COLLECTIONS.CONTACTS).doc(id),
      data: Object.assign({}, c, { id, priority: Number(c.priority) || idx + 1 })
    });
  });

  // 4. Safety Measures
  (seed.measures || []).forEach((m, idx) => {
    const id = m.id || `MSR-${String(idx + 1).padStart(3, '0')}`;
    ops.push({
      type: 'set',
      ref: db.collection(COLLECTIONS.MEASURES).doc(id),
      data: Object.assign({}, m, { id, order: Number(m.order) || idx + 1 })
    });
  });

  // 5. Work Areas
  (seed.areas || []).forEach((a, idx) => {
    const id = a.id || `AREA-${idx + 1}`;
    ops.push({
      type: 'set',
      ref: db.collection(COLLECTIONS.AREAS).doc(id),
      data: Object.assign({}, a, { id, order: Number(a.order) || idx + 1 })
    });
  });

  // 6. Hotlines
  (seed.hotlines || []).forEach((h, idx) => {
    const id = h.id || `HOT-${String(idx + 1).padStart(2, '0')}`;
    ops.push({
      type: 'set',
      ref: db.collection(COLLECTIONS.HOTLINES).doc(id),
      data: Object.assign({}, h, { id, order: Number(h.order) || idx + 1 })
    });
  });

  // 7. Critical Equipment
  let maxRowNumber = 4;
  (seed.criticalEquipment || []).forEach((eq, idx) => {
    const rowNumber = Number(eq.rowNumber) || (5 + idx);
    if (rowNumber > maxRowNumber) maxRowNumber = rowNumber;
    const docId = `EQ-${rowNumber}`;
    ops.push({
      type: 'set',
      ref: db.collection(COLLECTIONS.CRITICAL_EQ).doc(docId),
      data: Object.assign({}, eq, { rowNumber, no: String(eq.no || idx + 1) })
    });
  });

  ops.push({
    type: 'set',
    ref: db.collection(COLLECTIONS.META).doc('counters'),
    data: { criticalEqSeq: maxRowNumber }
  });

  // 8. Holiday Flowchart
  (seed.holidayFlowchart || []).forEach((f, idx) => {
    const id = f.id || `FLW-${String(idx + 1).padStart(2, '0')}`;
    ops.push({
      type: 'set',
      ref: db.collection(COLLECTIONS.FLOWCHART).doc(id),
      data: Object.assign({}, f, { id })
    });
  });

  // 9. Download Files
  (seed.downloadFiles || []).forEach((doc, idx) => {
    const id = doc.id || `DOC-${idx + 1}`;
    ops.push({
      type: 'set',
      ref: db.collection(COLLECTIONS.FILES).doc(id),
      data: Object.assign({}, doc, { id, createdAtMs: Number(doc.createdAtMs) || (Date.now() + idx) })
    });
  });

  // 10. Inspection Logs
  (seed.logs || []).forEach((l, idx) => {
    const logId = l.logId || generateId('LOG');
    ops.push({
      type: 'set',
      ref: db.collection(COLLECTIONS.LOGS).doc(logId),
      data: Object.assign({}, l, { logId, createdAtMs: Number(l.createdAtMs) || (Date.now() + idx) })
    });
  });

  // 11. Init Marker
  ops.push({
    type: 'set',
    ref: initRef,
    data: {
      initialized: true,
      seededAt: now,
      sourceSpreadsheetId: seed.sourceSpreadsheetId || '',
      exportedAt: seed.exportedAt || ''
    }
  });

  await commitOperations(db, ops);
  _initializedMem = true;
  clearInitialDataCache();
  return { seeded: true, counts: {
    contacts: (seed.contacts || []).length,
    areas: (seed.areas || []).length,
    measures: (seed.measures || []).length,
    hotlines: (seed.hotlines || []).length,
    criticalEquipment: (seed.criticalEquipment || []).length,
    holidayFlowchart: (seed.holidayFlowchart || []).length,
    downloadFiles: (seed.downloadFiles || []).length,
    logs: (seed.logs || []).length
  }};
}

async function ensureDatabaseInitialized() {
  if (_initializedMem) return;
  await seedDatabaseFromSnapshot(false);
}

async function updateConfigTimestamp(db) {
  clearInitialDataCache();
  await db.collection(COLLECTIONS.META).doc('settings').set(
    { lastUpdated: formatNow() },
    { merge: true }
  );
}

// ===========================================================================
// Admin PIN Auth
// ===========================================================================
async function getAdminPin() {
  const db = getDb();
  const ref = db.collection(COLLECTIONS.META).doc('adminAuth');
  const snap = await ref.get();
  if (!snap.exists || !/^\d{6}$/.test(String(snap.data().pin || ''))) {
    await ref.set({ pin: DEFAULT_ADMIN_PIN, updatedAt: formatNow() }, { merge: true });
    return DEFAULT_ADMIN_PIN;
  }
  return String(snap.data().pin);
}

async function requireAdminPin(adminPin) {
  const expected = await getAdminPin();
  if (String(adminPin || '').trim() !== expected) {
    throw new Error('สิทธิ์แอดมินหมดอายุหรือไม่ถูกต้อง กรุณาปลดล็อกด้วยรหัส PIN อีกครั้ง');
  }
}

async function verifyAdminPin(inputPin) {
  await ensureDatabaseInitialized();
  const clean = String(inputPin || '').trim();
  const expected = await getAdminPin();
  if (clean && clean === expected) {
    const projectId = process.env.LOCAL_DEMO_MODE === 'true'
      ? 'local-demo-mode'
      : (getFirebaseProjectId() || 'firebase-project');
    return {
      valid: true,
      spreadsheetUrl: `https://console.firebase.google.com/project/${projectId}/firestore/databases/-default-/data`,
      spreadsheetName: `Firebase Firestore (${projectId})`,
      spreadsheetId: projectId,
      sheetTabs: [
        'meta/settings',
        COLLECTIONS.CONTACTS,
        COLLECTIONS.AREAS,
        COLLECTIONS.MEASURES,
        COLLECTIONS.LOGS,
        COLLECTIONS.HOTLINES,
        COLLECTIONS.CRITICAL_EQ,
        COLLECTIONS.FLOWCHART,
        COLLECTIONS.FILES
      ]
    };
  }
  return { valid: false };
}

async function changeAdminPin(currentPin, newPin) {
  await ensureDatabaseInitialized();
  const expected = await getAdminPin();
  if (String(currentPin || '').trim() !== expected) {
    throw new Error('รหัส PIN ปัจจุบันไม่ถูกต้อง');
  }
  const cleanNew = String(newPin || '').trim();
  if (!/^\d{6}$/.test(cleanNew)) {
    throw new Error('รหัส PIN ใหม่ต้องเป็นตัวเลข 6 หลักเท่านั้น');
  }
  const db = getDb();
  await db.collection(COLLECTIONS.META).doc('adminAuth').set(
    { pin: cleanNew, updatedAt: formatNow() },
    { merge: true }
  );
  return { success: true };
}

async function resetAdminPin(currentPin) {
  await ensureDatabaseInitialized();
  const expected = await getAdminPin();
  if (String(currentPin || '').trim() !== expected) {
    throw new Error('รหัส PIN ปัจจุบันไม่ถูกต้อง');
  }
  const db = getDb();
  await db.collection(COLLECTIONS.META).doc('adminAuth').set(
    { pin: DEFAULT_ADMIN_PIN, updatedAt: formatNow() },
    { merge: true }
  );
  return { success: true, defaultPin: DEFAULT_ADMIN_PIN };
}

// ===========================================================================
// Read All Initial Data
// ===========================================================================
async function getInitialData(forceRefresh = false) {
  if (!forceRefresh && _initialDataCache && (Date.now() - _initialDataCacheAt < 5000)) {
    return Object.assign({}, _initialDataCache, {
      inspectionWindow: evaluateInspectionWindow(_initialDataCache.settings || {}),
      serverTime: formatNow()
    });
  }

  await ensureDatabaseInitialized();
  const db = getDb();

  const [
    settingsSnap,
    contactsSnap,
    measuresSnap,
    areasSnap,
    hotlinesSnap,
    critSnap,
    flowSnap,
    filesSnap,
    logsSnap
  ] = await Promise.all([
    db.collection(COLLECTIONS.META).doc('settings').get(),
    db.collection(COLLECTIONS.CONTACTS).get(),
    db.collection(COLLECTIONS.MEASURES).get(),
    db.collection(COLLECTIONS.AREAS).get(),
    db.collection(COLLECTIONS.HOTLINES).get(),
    db.collection(COLLECTIONS.CRITICAL_EQ).get(),
    db.collection(COLLECTIONS.FLOWCHART).get(),
    db.collection(COLLECTIONS.FILES).get(),
    db.collection(COLLECTIONS.LOGS).orderBy('createdAtMs', 'desc').limit(100).get()
  ]);

  const rawSettings = settingsSnap.exists ? settingsSnap.data() : {};
  const settings = {};
  Object.keys(rawSettings).forEach(k => {
    if (k === 'inspectionOpenAt' || k === 'inspectionCloseAt') {
      settings[k] = normalizeIsoDateTime(rawSettings[k]);
    } else {
      settings[k] = String(rawSettings[k] ?? '');
    }
  });

  const contacts = contactsSnap.docs
    .map(d => {
      const c = d.data();
      return {
        id: String(c.id || d.id),
        priority: Number(c.priority) || 999,
        groupType: String(c.groupType || 'network'),
        levelLabel: String(c.levelLabel || ''),
        fullName: String(c.fullName || ''),
        role: String(c.role || ''),
        department: String(c.department || ''),
        ext: String(c.ext || ''),
        zone: String(c.zone || ''),
        phone: String(c.phone || ''),
        email: String(c.email || ''),
        lineId: String(c.lineId || ''),
        availability: String(c.availability || ''),
        note: String(c.note || ''),
        updatedAt: String(c.updatedAt || '')
      };
    })
    .sort((a, b) => a.priority - b.priority);

  const measures = measuresSnap.docs
    .map(d => {
      const m = d.data();
      return {
        id: String(m.id || d.id),
        order: Number(m.order) || 999,
        category: String(m.category || 'ทั่วไป'),
        title: String(m.title || ''),
        description: String(m.description || ''),
        required: m.required === true || String(m.required).toLowerCase() === 'true',
        active: m.active === true || String(m.active).toLowerCase() === 'true'
      };
    })
    .sort((a, b) => a.order - b.order);

  const activeMeasureCount = Math.max(1, measures.filter(m => m.active).length);

  const areas = areasSnap.docs
    .map(d => {
      const a = d.data();
      return {
        _order: Number(a.order) || 9999,
        id: String(a.id || d.id),
        areaCode: String(a.areaCode || ''),
        areaName: String(a.areaName || ''),
        building: String(a.building || ''),
        department: String(a.department || ''),
        ownerName: String(a.ownerName || ''),
        ownerPhone: String(a.ownerPhone || ''),
        ownerEmail: String(a.ownerEmail || ''),
        riskLevel: String(a.riskLevel || 'medium'),
        status: String(a.status || 'pending'),
        passedCount: Number(a.passedCount) || 0,
        totalCount: Number(a.totalCount) || activeMeasureCount,
        lastInspector: String(a.lastInspector || ''),
        lastCheckedAt: String(a.lastCheckedAt || ''),
        lastNote: String(a.lastNote || ''),
        lastChecklist: (a.lastChecklist && typeof a.lastChecklist === 'object') ? a.lastChecklist : {}
      };
    })
    .sort((a, b) => a._order - b._order)
    .map(({ _order, ...rest }) => rest);

  const hotlines = hotlinesSnap.docs
    .map(d => {
      const h = d.data();
      return {
        id: String(h.id || d.id),
        order: Number(h.order) || 999,
        category: String(h.category || 'other'),
        nameEn: String(h.nameEn || ''),
        nameTh: String(h.nameTh || ''),
        phonePrimary: String(h.phonePrimary || ''),
        phoneSecondary: String(h.phoneSecondary || ''),
        note: String(h.note || '')
      };
    })
    .sort((a, b) => a.order - b.order);

  const criticalEquipment = critSnap.docs
    .map(d => {
      const eq = d.data();
      const hasPin = eq.pinX !== null && eq.pinX !== undefined && eq.pinX !== '' &&
        eq.pinY !== null && eq.pinY !== undefined && eq.pinY !== '' &&
        !isNaN(Number(eq.pinX)) && !isNaN(Number(eq.pinY));
      return {
        rowNumber: Number(eq.rowNumber) || 5,
        no: String(eq.no || '1'),
        name: String(eq.name || ''),
        qty: Number(eq.qty) || 1,
        inCharge: String(eq.inCharge || ''),
        pic: String(eq.pic || ''),
        photoUrl: String(eq.photoUrl || ''),
        picPhone: String(eq.picPhone || ''),
        location: String(eq.location || ''),
        pinX: hasPin ? Number(eq.pinX) : null,
        pinY: hasPin ? Number(eq.pinY) : null
      };
    })
    .sort((a, b) => a.rowNumber - b.rowNumber)
    .map((item, idx) => Object.assign({}, item, { no: String(idx + 1) }));

  const holidayFlowchart = flowSnap.docs
    .map(d => {
      const f = d.data();
      return {
        id: String(f.id || d.id),
        branchOrder: Number(f.branchOrder) || 1,
        branchTitle: String(f.branchTitle || ''),
        branchTheme: String(f.branchTheme || 'blue'),
        cardOrder: Number(f.cardOrder) || 1,
        cardTitle: String(f.cardTitle || ''),
        cardTheme: String(f.cardTheme || 'green'),
        contentLines: String(f.contentLines || ''),
        actionLink: String(f.actionLink || ''),
        actionLabel: String(f.actionLabel || ''),
        actionUrl: String(f.actionUrl || '')
      };
    })
    .sort((a, b) => (a.branchOrder - b.branchOrder) || (a.cardOrder - b.cardOrder));

  const downloadFiles = filesSnap.docs
    .map(d => {
      const f = d.data();
      return {
        _createdAtMs: Number(f.createdAtMs) || 0,
        id: String(f.id || d.id),
        title: String(f.title || ''),
        description: String(f.description || ''),
        fileName: String(f.fileName || ''),
        mimeType: String(f.mimeType || ''),
        fileSize: String(f.fileSize || ''),
        downloadUrl: String(f.downloadUrl || ''),
        viewUrl: String(f.viewUrl || ''),
        driveFileId: String(f.driveFileId || ''),
        uploadedAt: String(f.uploadedAt || '')
      };
    })
    .sort((a, b) => b._createdAtMs - a._createdAtMs)
    .map(({ _createdAtMs, ...rest }) => rest);

  const logs = logsSnap.docs.map(d => {
    const l = d.data();
    return {
      logId: String(l.logId || d.id),
      timestamp: String(l.timestamp || ''),
      cycleName: String(l.cycleName || ''),
      areaId: String(l.areaId || ''),
      areaCode: String(l.areaCode || ''),
      areaName: String(l.areaName || ''),
      inspectorName: String(l.inspectorName || ''),
      inspectorEmail: String(l.inspectorEmail || ''),
      status: String(l.status || ''),
      passedCount: Number(l.passedCount) || 0,
      totalCount: Number(l.totalCount) || 0,
      note: String(l.note || '')
    };
  });

  const payload = {
    settings,
    contacts,
    areas,
    measures,
    hotlines,
    criticalEquipment,
    holidayFlowchart,
    downloadFiles,
    inspectionWindow: evaluateInspectionWindow(settings),
    logs,
    currentUserEmail: '',
    serverTime: formatNow()
  };

  _initialDataCache = payload;
  _initialDataCacheAt = Date.now();
  return payload;
}

// ===========================================================================
// Emergency Contacts CRUD
// ===========================================================================
async function normalizeContactPriorities(db) {
  const snap = await db.collection(COLLECTIONS.CONTACTS).get();
  const docs = snap.docs
    .map(d => ({ ref: d.ref, priority: Number(d.data().priority) || 999, id: d.id }))
    .sort((a, b) => (a.priority - b.priority) || a.id.localeCompare(b.id));
  const ops = docs.map((item, idx) => ({
    type: 'update',
    ref: item.ref,
    data: { priority: idx + 1 }
  }));
  await commitOperations(db, ops);
}

async function saveContact(payload, adminPin) {
  await requireAdminPin(adminPin);
  await ensureDatabaseInitialized();
  const db = getDb();
  const now = formatNow();
  const snap = await db.collection(COLLECTIONS.CONTACTS).get();

  const id = payload.id ? String(payload.id).trim() : generateId('CNT');
  const priority = Math.max(1, Number(payload.priority) || (snap.size + 1));

  await db.collection(COLLECTIONS.CONTACTS).doc(id).set({
    id,
    priority,
    groupType: String(payload.groupType || 'network').trim(),
    levelLabel: String(payload.levelLabel || `ลำดับที่ ${priority}`).trim(),
    fullName: String(payload.fullName || '').trim(),
    role: String(payload.role || '').trim(),
    department: String(payload.department || '').trim(),
    ext: String(payload.ext || '').trim(),
    zone: String(payload.zone || '').trim(),
    phone: String(payload.phone || '').trim(),
    email: String(payload.email || '').trim(),
    lineId: String(payload.lineId || '').trim(),
    availability: String(payload.availability || '24 ชม.').trim(),
    note: String(payload.note || '').trim(),
    updatedAt: now
  });

  await normalizeContactPriorities(db);
  await updateConfigTimestamp(db);
  return { success: true, id, data: await getInitialData(true) };
}

async function deleteContact(contactId, adminPin) {
  await requireAdminPin(adminPin);
  await ensureDatabaseInitialized();
  const db = getDb();
  await db.collection(COLLECTIONS.CONTACTS).doc(String(contactId)).delete();
  await normalizeContactPriorities(db);
  await updateConfigTimestamp(db);
  return { success: true, data: await getInitialData(true) };
}

async function reorderContacts(orderedIds, adminPin) {
  await requireAdminPin(adminPin);
  await ensureDatabaseInitialized();
  const db = getDb();
  const now = formatNow();
  const orderMap = {};
  (orderedIds || []).forEach((id, idx) => { orderMap[String(id)] = idx + 1; });

  const snap = await db.collection(COLLECTIONS.CONTACTS).get();
  const sorted = snap.docs
    .map(d => ({
      ref: d.ref,
      id: d.id,
      priority: orderMap[d.id] || (Number(d.data().priority) || 9999)
    }))
    .sort((a, b) => a.priority - b.priority);

  const ops = sorted.map((item, idx) => ({
    type: 'update',
    ref: item.ref,
    data: { priority: idx + 1, updatedAt: now }
  }));
  await commitOperations(db, ops);
  await updateConfigTimestamp(db);
  return { success: true, data: await getInitialData(true) };
}

// ===========================================================================
// Critical Equipment CRUD
// ===========================================================================
function parsePinCoord(v) {
  if (v === '' || v === null || v === undefined) return null;
  const n = Number(v);
  if (isNaN(n)) return null;
  return Math.round(Math.max(0, Math.min(100, n)) * 100) / 100;
}

async function saveCriticalEquipment(payload) {
  await ensureDatabaseInitialized();
  const db = getDb();

  const name = String(payload.name || '').trim();
  if (!name) throw new Error('กรุณาระบุชื่อเครื่องมือ/เครื่องจักร');

  const qty = Math.max(1, Number(payload.qty) || 1);
  const inCharge = String(payload.inCharge || '').trim();
  const pic = String(payload.pic || '').trim();
  const picPhone = String(payload.picPhone || '').trim();
  const location = String(payload.location || '').trim();
  const editRow = Number(payload.rowNumber) || 0;

  let photoUrl = '';
  if (payload.photoDataUrl) {
    const raw = String(payload.photoDataUrl).trim();
    if (raw.length > 400000) {
      throw new Error('รูปภาพมีขนาดใหญ่เกินไป กรุณาเลือกรูปใหม่');
    }
    photoUrl = raw;
  } else if (payload.keepExistingPhoto && payload.existingPhotoUrl) {
    photoUrl = String(payload.existingPhotoUrl).trim();
  }

  let targetRowNumber = editRow;
  let pinX = null;
  let pinY = null;

  if (editRow > 0) {
    const existingRef = db.collection(COLLECTIONS.CRITICAL_EQ).doc(`EQ-${editRow}`);
    const existingSnap = await existingRef.get();
    if (existingSnap.exists) {
      const ex = existingSnap.data();
      if (payload.pinUpdated) {
        pinX = parsePinCoord(payload.pinX);
        pinY = parsePinCoord(payload.pinY);
      } else {
        pinX = ex.pinX !== undefined ? ex.pinX : null;
        pinY = ex.pinY !== undefined ? ex.pinY : null;
      }
      await existingRef.set({
        rowNumber: editRow,
        no: ex.no || String(editRow),
        name,
        qty,
        inCharge,
        pic,
        photoUrl,
        picPhone,
        location,
        pinX,
        pinY
      });
    } else {
      targetRowNumber = 0;
    }
  }

  if (targetRowNumber <= 0) {
    const counterRef = db.collection(COLLECTIONS.META).doc('counters');
    const counterSnap = await counterRef.get();
    const curSeq = counterSnap.exists ? (Number(counterSnap.data().criticalEqSeq) || 4) : 4;
    const nextRow = curSeq + 1;
    await counterRef.set({ criticalEqSeq: nextRow }, { merge: true });

    if (payload.pinUpdated) {
      pinX = parsePinCoord(payload.pinX);
      pinY = parsePinCoord(payload.pinY);
    }

    await db.collection(COLLECTIONS.CRITICAL_EQ).doc(`EQ-${nextRow}`).set({
      rowNumber: nextRow,
      no: String(nextRow),
      name,
      qty,
      inCharge,
      pic,
      photoUrl,
      picPhone,
      location,
      pinX,
      pinY
    });
  }

  await updateConfigTimestamp(db);
  return { success: true, data: await getInitialData(true) };
}

async function deleteCriticalEquipment(rowNumber, adminPin) {
  await requireAdminPin(adminPin);
  await ensureDatabaseInitialized();
  const db = getDb();
  const r = Number(rowNumber);
  if (r > 0) {
    await db.collection(COLLECTIONS.CRITICAL_EQ).doc(`EQ-${r}`).delete();
  }
  await updateConfigTimestamp(db);
  return { success: true, data: await getInitialData(true) };
}

// ===========================================================================
// Work Areas CRUD
// ===========================================================================
async function saveWorkArea(payload, adminPin) {
  await requireAdminPin(adminPin);
  await ensureDatabaseInitialized();
  const db = getDb();

  const [areasSnap, measuresSnap] = await Promise.all([
    db.collection(COLLECTIONS.AREAS).get(),
    db.collection(COLLECTIONS.MEASURES).get()
  ]);

  const activeMeasureCount = Math.max(
    1,
    measuresSnap.docs.filter(d => {
      const m = d.data();
      return m.active === true || String(m.active).toLowerCase() === 'true';
    }).length
  );

  const id = payload.id ? String(payload.id).trim() : generateId('AREA');
  const existingDoc = areasSnap.docs.find(d => d.id === id);
  const existing = existingDoc ? existingDoc.data() : null;
  const maxOrder = areasSnap.docs.reduce((mx, d) => Math.max(mx, Number(d.data().order) || 0), 0);

  await db.collection(COLLECTIONS.AREAS).doc(id).set({
    id,
    order: existing ? (Number(existing.order) || maxOrder + 1) : (maxOrder + 1),
    areaCode: String(payload.areaCode || '').trim(),
    areaName: String(payload.areaName || '').trim(),
    building: String(payload.building || '').trim(),
    department: String(payload.department || '').trim(),
    ownerName: String(payload.ownerName || '').trim(),
    ownerPhone: String(payload.ownerPhone || '').trim(),
    ownerEmail: String(payload.ownerEmail || '').trim(),
    riskLevel: String(payload.riskLevel || 'medium').trim(),
    status: existing ? String(existing.status || 'pending') : 'pending',
    passedCount: existing ? (Number(existing.passedCount) || 0) : 0,
    totalCount: existing ? (Number(existing.totalCount) || activeMeasureCount) : activeMeasureCount,
    lastInspector: existing ? String(existing.lastInspector || '') : '',
    lastCheckedAt: existing ? String(existing.lastCheckedAt || '') : '',
    lastNote: existing ? String(existing.lastNote || '') : '',
    lastChecklist: existing && existing.lastChecklist ? existing.lastChecklist : {}
  });

  await updateConfigTimestamp(db);
  return { success: true, id, data: await getInitialData(true) };
}

async function deleteWorkArea(areaId, adminPin) {
  await requireAdminPin(adminPin);
  await ensureDatabaseInitialized();
  const db = getDb();
  await db.collection(COLLECTIONS.AREAS).doc(String(areaId)).delete();
  await updateConfigTimestamp(db);
  return { success: true, data: await getInitialData(true) };
}

async function reorderWorkAreas(orderedIds, adminPin) {
  await requireAdminPin(adminPin);
  await ensureDatabaseInitialized();
  const db = getDb();

  const orderMap = {};
  (orderedIds || []).forEach((id, idx) => { orderMap[String(id)] = idx + 1; });

  const snap = await db.collection(COLLECTIONS.AREAS).get();
  const sorted = snap.docs
    .map(d => ({
      ref: d.ref,
      order: orderMap[d.id] !== undefined ? orderMap[d.id] : 99999
    }))
    .sort((a, b) => a.order - b.order);

  const ops = sorted.map((item, idx) => ({
    type: 'update',
    ref: item.ref,
    data: { order: idx + 1 }
  }));

  await commitOperations(db, ops);
  await updateConfigTimestamp(db);
  return { success: true, data: await getInitialData(true) };
}

// ===========================================================================
// Safety Measures CRUD
// ===========================================================================
async function saveSafetyMeasure(payload, adminPin) {
  await requireAdminPin(adminPin);
  await ensureDatabaseInitialized();
  const db = getDb();
  const snap = await db.collection(COLLECTIONS.MEASURES).get();

  const id = payload.id ? String(payload.id).trim() : generateId('MSR');
  const order = Number(payload.order) || (snap.size + 1);

  await db.collection(COLLECTIONS.MEASURES).doc(id).set({
    id,
    order,
    category: String(payload.category || 'ทั่วไป').trim(),
    title: String(payload.title || '').trim(),
    description: String(payload.description || '').trim(),
    required: Boolean(payload.required !== false),
    active: Boolean(payload.active !== false)
  });

  await updateConfigTimestamp(db);
  return { success: true, id, data: await getInitialData(true) };
}

async function deleteSafetyMeasure(measureId, adminPin) {
  await requireAdminPin(adminPin);
  await ensureDatabaseInitialized();
  const db = getDb();
  await db.collection(COLLECTIONS.MEASURES).doc(String(measureId)).delete();
  await updateConfigTimestamp(db);
  return { success: true, data: await getInitialData(true) };
}

// ===========================================================================
// Area Safety Inspection Submission (Public / Area Owners)
// ===========================================================================
async function submitSafetyInspection(payload) {
  await ensureDatabaseInitialized();
  const db = getDb();

  const settingsSnap = await db.collection(COLLECTIONS.META).doc('settings').get();
  const settingsObj = settingsSnap.exists ? settingsSnap.data() : {};
  const win = evaluateInspectionWindow(settingsObj);
  if (!win.isOpen) {
    if (win.state === 'before_open') {
      throw new Error('ยังไม่ถึงช่วงเวลาเปิดให้ตรวจสอบความปลอดภัยพื้นที่ (เปิดวันที่ ' + win.openAt.replace('T', ' ') + ')');
    }
    throw new Error('หมดเวลาการส่งแบบตรวจสอบความปลอดภัยพื้นที่แล้ว (ปิดรับเมื่อ ' + win.closeAt.replace('T', ' ') + ')');
  }

  const cycleName = settingsObj.cycleName || 'รอบการตรวจสอบปัจจุบัน';
  const now = formatNow();
  const areaId = String(payload.areaId || '').trim();
  const inspectorName = String(payload.inspectorName || '').trim();
  const inspectorEmail = String(payload.inspectorEmail || '').trim();
  const note = String(payload.note || '').trim();
  const checklist = (payload.checklist && typeof payload.checklist === 'object') ? payload.checklist : {};
  const status = String(payload.status || 'confirmed');
  const passedCount = Number(payload.passedCount) || 0;
  const totalCount = Number(payload.totalCount) || 0;

  const areaRef = db.collection(COLLECTIONS.AREAS).doc(areaId);
  const areaSnap = await areaRef.get();
  if (!areaSnap.exists) {
    throw new Error('ไม่พบข้อมูลพื้นที่ที่ต้องการบันทึก');
  }
  const areaData = areaSnap.data();

  await areaRef.update({
    status,
    passedCount,
    totalCount,
    lastInspector: inspectorName,
    lastCheckedAt: now,
    lastNote: note,
    lastChecklist: checklist
  });

  const logId = generateId('LOG');
  await db.collection(COLLECTIONS.LOGS).doc(logId).set({
    logId,
    timestamp: now,
    cycleName,
    areaId,
    areaCode: String(areaData.areaCode || ''),
    areaName: String(areaData.areaName || ''),
    inspectorName,
    inspectorEmail,
    status,
    passedCount,
    totalCount,
    note,
    checklist,
    createdAtMs: Date.now()
  });

  await updateConfigTimestamp(db);
  return { success: true, logId, data: await getInitialData(true) };
}

async function deleteInspectionLog(logId, adminPin) {
  await requireAdminPin(adminPin);
  await ensureDatabaseInitialized();
  const db = getDb();
  const cleanId = String(logId || '').trim();
  if (!cleanId) throw new Error('ไม่พบรหัสประวัติที่ต้องการลบ');
  await db.collection(COLLECTIONS.LOGS).doc(cleanId).delete();
  await updateConfigTimestamp(db);
  return { success: true, data: await getInitialData(true) };
}

async function clearInspectionLogs(adminPin) {
  await requireAdminPin(adminPin);
  await ensureDatabaseInitialized();
  const db = getDb();
  await clearCollection(db, COLLECTIONS.LOGS);
  await updateConfigTimestamp(db);
  return { success: true, data: await getInitialData(true) };
}

// ===========================================================================
// Holiday Flowchart CRUD
// ===========================================================================
async function saveHolidayFlowchartCard(payload, adminPin) {
  await requireAdminPin(adminPin);
  await ensureDatabaseInitialized();
  const db = getDb();

  const id = payload.id ? String(payload.id).trim() : generateId('FLW');
  const actionLink = String(payload.actionLink || '').trim();
  const actionLabel = String(payload.actionLabel || '').trim();
  const actionUrl = actionLink === 'external' ? String(payload.actionUrl || '').trim() : '';

  await db.collection(COLLECTIONS.FLOWCHART).doc(id).set({
    id,
    branchOrder: Math.max(1, Number(payload.branchOrder) || 1),
    branchTitle: String(payload.branchTitle || '').trim(),
    branchTheme: String(payload.branchTheme || 'blue').trim(),
    cardOrder: Math.max(1, Number(payload.cardOrder) || 1),
    cardTitle: String(payload.cardTitle || '').trim(),
    cardTheme: String(payload.cardTheme || 'green').trim(),
    contentLines: String(payload.contentLines || '').trim(),
    actionLink,
    actionLabel,
    actionUrl
  });

  await updateConfigTimestamp(db);
  return { success: true, id, data: await getInitialData(true) };
}

async function deleteHolidayFlowchartCard(cardId, adminPin) {
  await requireAdminPin(adminPin);
  await ensureDatabaseInitialized();
  const db = getDb();
  await db.collection(COLLECTIONS.FLOWCHART).doc(String(cardId)).delete();
  await updateConfigTimestamp(db);
  return { success: true, data: await getInitialData(true) };
}

async function saveFlowchartHeaders(titleEn, titleTh, adminPin) {
  await requireAdminPin(adminPin);
  await ensureDatabaseInitialized();
  const db = getDb();
  await db.collection(COLLECTIONS.META).doc('settings').set({
    flowchartTitleEn: String(titleEn || '').trim(),
    flowchartTitleTh: String(titleTh || '').trim(),
    lastUpdated: formatNow()
  }, { merge: true });
  clearInitialDataCache();
  return { success: true, data: await getInitialData(true) };
}

// ===========================================================================
// Inspection Schedule, Settings & New Cycle
// ===========================================================================
async function saveInspectionSchedule(payload, adminPin) {
  await requireAdminPin(adminPin);
  await ensureDatabaseInitialized();
  const db = getDb();

  const enabled = payload.enabled === true || String(payload.enabled) === 'true';
  const openAt = normalizeIsoDateTime(payload.openAt);
  const closeAt = normalizeIsoDateTime(payload.closeAt);
  if (enabled && openAt && closeAt && closeAt <= openAt) {
    throw new Error('วัน-เวลาปิดรับการตรวจสอบต้องมากกว่าวัน-เวลาเปิดรับ');
  }

  await db.collection(COLLECTIONS.META).doc('settings').set({
    inspectionWindowEnabled: enabled ? 'true' : 'false',
    inspectionOpenAt: openAt,
    inspectionCloseAt: closeAt,
    lastUpdated: formatNow()
  }, { merge: true });

  clearInitialDataCache();
  return { success: true, data: await getInitialData(true) };
}

async function saveSettings(payload, adminPin) {
  await requireAdminPin(adminPin);
  await ensureDatabaseInitialized();
  const db = getDb();

  await db.collection(COLLECTIONS.META).doc('settings').set({
    orgName: String(payload.orgName || '').trim(),
    orgSubName: String(payload.orgSubName || '').trim(),
    cycleName: String(payload.cycleName || '').trim(),
    periodText: String(payload.periodText || '').trim(),
    revisedDate: String(payload.revisedDate || '').trim(),
    emergencyNote: String(payload.emergencyNote || '').trim(),
    lineGroupUrl: String(payload.lineGroupUrl || DEFAULT_LINE_GROUP_URL).trim(),
    lastUpdated: formatNow()
  }, { merge: true });

  clearInitialDataCache();
  return { success: true, data: await getInitialData(true) };
}

async function startNewInspectionCycle(newCycleName, newPeriodText, adminPin) {
  await requireAdminPin(adminPin);
  await ensureDatabaseInitialized();
  const db = getDb();

  const [areasSnap, measuresSnap] = await Promise.all([
    db.collection(COLLECTIONS.AREAS).get(),
    db.collection(COLLECTIONS.MEASURES).get()
  ]);

  const activeMeasureCount = Math.max(
    1,
    measuresSnap.docs.filter(d => {
      const m = d.data();
      return m.active === true || String(m.active).toLowerCase() === 'true';
    }).length
  );

  const ops = areasSnap.docs.map(d => ({
    type: 'update',
    ref: d.ref,
    data: {
      status: 'pending',
      passedCount: 0,
      totalCount: activeMeasureCount,
      lastInspector: '',
      lastCheckedAt: '',
      lastNote: '',
      lastChecklist: {}
    }
  }));
  await commitOperations(db, ops);

  const settingUpdates = { lastUpdated: formatNow() };
  if (newCycleName) settingUpdates.cycleName = String(newCycleName).trim();
  if (newPeriodText) settingUpdates.periodText = String(newPeriodText).trim();
  await db.collection(COLLECTIONS.META).doc('settings').set(settingUpdates, { merge: true });

  clearInitialDataCache();
  return { success: true, data: await getInitialData(true) };
}

// ===========================================================================
// Downloadable Files (Chunked Firestore Storage + External/Drive Links)
// ===========================================================================
async function uploadDownloadFile(payload, adminPin) {
  await requireAdminPin(adminPin);
  await ensureDatabaseInitialized();
  const db = getDb();
  const now = formatNow();

  const title = String(payload.title || '').trim();
  const description = String(payload.description || '').trim();
  const fileName = String(payload.fileName || '').trim();
  const mimeType = String(payload.mimeType || 'application/octet-stream').trim();
  const fileSize = String(payload.fileSize || '').trim();
  const base64Data = String(payload.base64Data || '').trim();
  const externalUrl = String(payload.externalUrl || '').trim();

  if (!title) throw new Error('กรุณาระบุชื่อเอกสาร / ไฟล์');

  const id = generateId('DOC');
  let downloadUrl = '';
  let viewUrl = '';
  let driveFileId = '';
  let finalFileName = fileName || title;
  let storedInFirestore = false;
  let chunkCount = 0;

  if (base64Data) {
    // 3 MB raw file ≈ 4.0 MB base64 (safely under Vercel 4.5 MB request body limit)
    if (base64Data.length > 4400000) {
      throw new Error('ไฟล์มีขนาดใหญ่เกิน 3 MB กรุณาย่อขนาดไฟล์หรือเปลี่ยนไปใช้วิธี "วางลิงก์ไฟล์ (Google Drive / URL ภายนอก)"');
    }
    storedInFirestore = true;
    chunkCount = Math.ceil(base64Data.length / FILE_CHUNK_SIZE);
    const docRef = db.collection(COLLECTIONS.FILES).doc(id);
    const ops = [];
    for (let i = 0; i < chunkCount; i++) {
      ops.push({
        type: 'set',
        ref: docRef.collection('chunks').doc(String(i).padStart(4, '0')),
        data: { index: i, data: base64Data.slice(i * FILE_CHUNK_SIZE, (i + 1) * FILE_CHUNK_SIZE) }
      });
    }
    await commitOperations(db, ops);
    downloadUrl = `/api/file?id=${encodeURIComponent(id)}&mode=download`;
    viewUrl = `/api/file?id=${encodeURIComponent(id)}&mode=view`;
  } else if (externalUrl) {
    if (!/^https?:\/\//i.test(externalUrl)) {
      throw new Error('URL ต้องขึ้นต้นด้วย https:// หรือ http://');
    }
    const driveMatch = externalUrl.match(/\/d\/([a-zA-Z0-9_-]{15,})/) || externalUrl.match(/[?&]id=([a-zA-Z0-9_-]{15,})/);
    if (driveMatch && externalUrl.indexOf('drive.google.com') !== -1) {
      driveFileId = driveMatch[1];
      downloadUrl = `https://drive.google.com/uc?export=download&id=${driveFileId}`;
      viewUrl = externalUrl;
    } else {
      downloadUrl = externalUrl;
      viewUrl = externalUrl;
    }
    if (!fileName) finalFileName = 'External Link';
  } else {
    throw new Error('กรุณาเลือกไฟล์ที่ต้องการอัปโหลด หรือวางลิงก์ไฟล์');
  }

  await db.collection(COLLECTIONS.FILES).doc(id).set({
    id,
    title,
    description,
    fileName: finalFileName,
    mimeType,
    fileSize,
    downloadUrl,
    viewUrl,
    driveFileId,
    storedInFirestore,
    chunkCount,
    uploadedAt: now.slice(0, 16),
    createdAtMs: Date.now()
  });

  await updateConfigTimestamp(db);
  return { success: true, id, data: await getInitialData(true) };
}

async function deleteDownloadFile(docId, adminPin) {
  await requireAdminPin(adminPin);
  await ensureDatabaseInitialized();
  const db = getDb();

  const docRef = db.collection(COLLECTIONS.FILES).doc(String(docId));
  const chunksSnap = await docRef.collection('chunks').get();
  const ops = chunksSnap.docs.map(c => ({ type: 'delete', ref: c.ref }));
  ops.push({ type: 'delete', ref: docRef });
  await commitOperations(db, ops);

  await updateConfigTimestamp(db);
  return { success: true, data: await getInitialData(true) };
}

async function getStoredFile(docId) {
  await ensureDatabaseInitialized();
  const db = getDb();
  const docRef = db.collection(COLLECTIONS.FILES).doc(String(docId));
  const snap = await docRef.get();
  if (!snap.exists) return null;
  const meta = snap.data();
  if (!meta.storedInFirestore) return { redirect: meta.downloadUrl || meta.viewUrl, meta };

  const chunksSnap = await docRef.collection('chunks').orderBy('index', 'asc').get();
  const joined = chunksSnap.docs.map(d => d.data().data || '').join('');
  return {
    buffer: Buffer.from(joined, 'base64'),
    fileName: meta.fileName || `${docId}.bin`,
    mimeType: meta.mimeType || 'application/octet-stream'
  };
}

// ===========================================================================
// Factory Layout Map & Dynamic Thai -> English Translation
// ===========================================================================
async function getFactoryLayoutImage() {
  return '/layout-map.jpg';
}

const CORPORATE_GLOSSARY = {
  'มาตรการเกี่ยวกับอัคคีภัย': 'Fire Prevention Measures',
  'มาตรการด้านทรัพย์สิน': 'Property & Asset Security',
  'บุคคลภายนอก / ผู้รับเหมา': 'Visitors / Contractors',
  'เครื่องใช้ไฟฟ้าและเครื่องจักรทั่วไป': 'General Electrical Appliances & Machinery',
  'เครื่องจักร/เครื่องใช้ไฟฟ้าที่จำเป็นต้องเปิดไว้ตลอด': 'Critical Equipment (24/7 Operation)',
  'การจัดเก็บสารเคมี': 'Chemical Storage',
  'ของมีค่าและห้องทำงาน': 'Valuables & Office Rooms',
  'การขออนุมัตินำของออกนอกบริษัท': 'Equipment Gate-Pass Approval',
  'แนวปฏิบัติสำหรับผู้รับเหมา / ผู้คุมงาน': 'Contractor & Supervisor Guidelines',
  'ติดต่อประสานงาน / ฉุกเฉิน': 'Emergency Coordination',
  'พนักงานที่เข้ามาทำงานในช่วงวันหยุด': 'Employees Working During Holidays',
  'ก่อนเลิกงาน': 'Before Leaving Work',
  'มาตรการความปลอดภัยช่วงวันหยุดยาว & เครือข่ายฉุกเฉิน ERT': 'Long Holiday Safety Measures & ERT Network',
  'มาตรการความปลอดภัยช่วงวันหยุดยาว': 'Safety measures during the long holiday',
  'ระบบไฟฟ้าและเครื่องจักร': 'Electrical & Machinery Systems',
  'อัคคีภัยและสารเคมี': 'Fire Safety & Chemicals',
  'สาธารณูปโภคและสิ่งแวดล้อม': 'Utilities & Environment',
  'อาคารและทรัพย์สิน': 'Building & Assets',
  'การสื่อสารฉุกเฉิน': 'Emergency Communication',
  'การสื่อสารฉุกเฉิน & Critical Equipment': 'Emergency Comm. & Critical Equipment',
  'ตรวจยืนยันความปลอดภัยพื้นที่': 'Confirm Area Safety',
  'แจ้งเครื่องจักรเปิดตลอด (Critical Equipment)': 'Register Critical Equipment (24/7)',
  'เปิดแผนผังติดต่อฉุกเฉิน ERT': 'Open ERT Emergency Flowchart'
};

async function translateThToEnRemote(text) {
  const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=th&tl=en&dt=t&q=${encodeURIComponent(text)}`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 5000);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) return null;
    const json = await res.json();
    if (!Array.isArray(json) || !Array.isArray(json[0])) return null;
    return json[0].map(seg => (Array.isArray(seg) ? seg[0] : '')).join('');
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function getTranslatedDynamicData() {
  const data = await getInitialData(false);
  const db = getDb();

  const uniqueSet = new Set();
  const addText = (txt) => {
    const s = String(txt || '').trim();
    if (!s || !/[ก-๙]/.test(s)) return;
    uniqueSet.add(s);
  };
  const addMultiline = (txt) => {
    String(txt || '').split(/\r?\n/).forEach(addText);
  };

  if (data.settings) {
    addText(data.settings.orgSubName);
    addText(data.settings.cycleName);
    addText(data.settings.periodText);
    addText(data.settings.emergencyNote);
  }
  (data.holidayFlowchart || []).forEach(c => {
    addText(c.branchTitle);
    addText(c.cardTitle);
    addText(c.actionLabel);
    addMultiline(c.contentLines);
  });
  (data.areas || []).forEach(a => {
    addText(a.areaName);
    addText(a.building);
    addText(a.lastNote);
  });
  (data.measures || []).forEach(m => {
    addText(m.category);
    addText(m.title);
    addText(m.description);
  });
  (data.hotlines || []).forEach(h => addText(h.note));
  (data.criticalEquipment || []).forEach(eq => {
    addText(eq.name);
    addText(eq.inCharge);
    addText(eq.pic);
    addText(eq.location);
  });
  (data.downloadFiles || []).forEach(f => {
    addText(f.title);
    addText(f.description);
  });
  (data.contacts || []).forEach(c => {
    addText(c.role);
    addText(c.zone);
    addText(c.availability);
    addText(c.note);
  });

  // Load persisted translation cache from Firestore
  const cacheRef = db.collection(COLLECTIONS.META).doc('translationCache');
  const cacheSnap = await cacheRef.get();
  const cachedMap = (cacheSnap.exists && cacheSnap.data().entries) ? cacheSnap.data().entries : {};

  const result = {};
  const toTranslate = [];

  for (const src of uniqueSet) {
    if (CORPORATE_GLOSSARY[src]) {
      result[src] = CORPORATE_GLOSSARY[src];
    } else if (cachedMap[src]) {
      result[src] = cachedMap[src];
    } else {
      toTranslate.push(src);
    }
  }

  // Batch translate uncached phrases in groups of 15
  const newCacheEntries = {};
  const delim = '\n[[[SEP]]]\n';
  for (let i = 0; i < toTranslate.length; i += 15) {
    const chunk = toTranslate.slice(i, i + 15);
    const translated = await translateThToEnRemote(chunk.join(delim));
    if (translated) {
      const parts = translated.split(/\s*\[\[\[SEP\]\]\]\s*/);
      if (parts.length === chunk.length) {
        chunk.forEach((src, idx) => {
          const clean = String(parts[idx] || src).trim();
          result[src] = clean;
          newCacheEntries[src] = clean;
        });
        continue;
      }
    }
    // Fallback per item if delimiter shifted or failed
    for (const src of chunk) {
      const single = await translateThToEnRemote(src);
      const clean = single ? single.trim() : src;
      result[src] = clean;
      if (single) newCacheEntries[src] = clean;
    }
  }

  if (Object.keys(newCacheEntries).length > 0) {
    try {
      const merged = Object.assign({}, cachedMap, newCacheEntries);
      await cacheRef.set({ entries: merged, updatedAt: formatNow() });
    } catch {
      // Non-critical cache write failure
    }
  }

  return { translations: result };
}

// ===========================================================================
// RPC Dispatcher (Allow-listed methods only)
// ===========================================================================
const RPC_HANDLERS = {
  getInitialData,
  verifyAdminPin,
  changeAdminPin,
  resetAdminPin,
  saveContact,
  deleteContact,
  reorderContacts,
  saveCriticalEquipment,
  deleteCriticalEquipment,
  saveWorkArea,
  deleteWorkArea,
  reorderWorkAreas,
  saveSafetyMeasure,
  deleteSafetyMeasure,
  submitSafetyInspection,
  deleteInspectionLog,
  clearInspectionLogs,
  saveHolidayFlowchartCard,
  deleteHolidayFlowchartCard,
  saveFlowchartHeaders,
  saveInspectionSchedule,
  uploadDownloadFile,
  deleteDownloadFile,
  saveSettings,
  startNewInspectionCycle,
  getFactoryLayoutImage,
  getTranslatedDynamicData
};

async function dispatchRpc(fnName, args = []) {
  const handler = RPC_HANDLERS[fnName];
  if (typeof handler !== 'function') {
    throw new Error(`Unknown RPC action: ${fnName}`);
  }
  const safeArgs = Array.isArray(args) ? args : [];
  return handler(...safeArgs);
}

module.exports = {
  COLLECTIONS,
  dispatchRpc,
  getStoredFile,
  seedDatabaseFromSnapshot
};

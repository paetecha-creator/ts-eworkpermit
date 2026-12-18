'use strict';

const admin = require('firebase-admin');

let dbInstance = null;

function stripOuterQuotes(str) {
  let s = String(str || '').replace(/^\uFEFF/, '').trim();
  if (
    (s.startsWith("'") && s.endsWith("'") && s.length >= 2) ||
    (s.startsWith('"') && s.endsWith('"') && s.length >= 2)
  ) {
    // ระวังกรณี JSON string ที่ถูก stringify ซ้ำ (เช่น "{\"type\":...}")
    if (s.startsWith('"')) {
      try {
        const unescaped = JSON.parse(s);
        if (typeof unescaped === 'string') return unescaped.trim();
      } catch (_e) {}
    }
    s = s.slice(1, -1).trim();
  }
  return s;
}

function normalizeServiceAccount(obj) {
  if (!obj || typeof obj !== 'object') return null;
  const projectId = obj.project_id || obj.projectId;
  const clientEmail = obj.client_email || obj.clientEmail;
  let privateKey = obj.private_key || obj.privateKey;

  if (!projectId || !clientEmail || !privateKey) {
    return null;
  }

  privateKey = String(privateKey).replace(/\\r\\n/g, '\n').replace(/\\n/g, '\n').replace(/\r\n/g, '\n');
  if (!privateKey.endsWith('\n')) privateKey += '\n';

  return {
    ...obj,
    project_id: String(projectId).trim(),
    client_email: String(clientEmail).trim(),
    private_key: privateKey
  };
}

function tryParseJsonString(text) {
  const cleaned = stripOuterQuotes(text);
  if (!cleaned) return null;
  try {
    const parsed = JSON.parse(cleaned);
    if (typeof parsed === 'string') {
      return JSON.parse(parsed);
    }
    return parsed;
  } catch (_e) {
    return null;
  }
}

/**
 * แปลงค่า Service Account อัตโนมัติ รองรับทั้ง:
 * - JSON ดิบทั้งไฟล์ ({ ... }) ทั้งแบบบรรทัดเดียวและหลายบรรทัด
 * - Base64 (ทั้งแบบมาตรฐาน, URL-safe, และแบบมีช่องว่าง/ขึ้นบรรทัดใหม่ปน)
 * - JSON ที่ถูกครอบด้วยเครื่องหมายคำพูดชั้นนอกหรือ stringify ซ้ำ
 */
function parseSmartCredential(rawValue, envName) {
  if (!rawValue || !String(rawValue).trim()) return null;

  const cleaned = stripOuterQuotes(rawValue);

  // 1. ลองแปลงเป็น JSON ดิบโดยตรงก่อน (กรณีวาง { ... } ทั้งไฟล์ลงในตัวแปรใดก็ตาม)
  if (cleaned.startsWith('{')) {
    const direct = tryParseJsonString(cleaned);
    const normalized = normalizeServiceAccount(direct);
    if (normalized) return normalized;
  }

  // 2. ลองถอดรหัส Base64 (รองรับทั้ง standard base64, URL-safe base64 และมี whitespace/newline คั่น)
  const b64Candidate = cleaned.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
  if (b64Candidate && /^[A-Za-z0-9+/=]+$/.test(b64Candidate)) {
    try {
      const padded = b64Candidate.padEnd(Math.ceil(b64Candidate.length / 4) * 4, '=');
      const decoded = Buffer.from(padded, 'base64').toString('utf8');
      const parsed = tryParseJsonString(decoded);
      const normalized = normalizeServiceAccount(parsed);
      if (normalized) return normalized;
    } catch (_e) {}
  }

  // 3. ลอง JSON.parse อีกครั้งเผื่อรูปแบบพิเศษ (เช่น JSON string ที่มี escape)
  const fallback = tryParseJsonString(rawValue);
  const normalizedFallback = normalizeServiceAccount(fallback);
  if (normalizedFallback) return normalizedFallback;

  throw new Error(
    `รูปแบบข้อมูลใน ${envName} ไม่ถูกต้อง กรุณาวางไฟล์ JSON ของ Firebase Service Account ({ ... }) หรือค่า Base64 ของไฟล์ JSON นั้น (ต้องมี project_id, client_email และ private_key)`
  );
}

function parseServiceAccount() {
  if (process.env.FIREBASE_SERVICE_ACCOUNT_BASE64 && process.env.FIREBASE_SERVICE_ACCOUNT_BASE64.trim()) {
    return parseSmartCredential(
      process.env.FIREBASE_SERVICE_ACCOUNT_BASE64,
      'FIREBASE_SERVICE_ACCOUNT_BASE64'
    );
  }
  if (process.env.FIREBASE_SERVICE_ACCOUNT_JSON && process.env.FIREBASE_SERVICE_ACCOUNT_JSON.trim()) {
    return parseSmartCredential(
      process.env.FIREBASE_SERVICE_ACCOUNT_JSON,
      'FIREBASE_SERVICE_ACCOUNT_JSON'
    );
  }
  if (
    process.env.FIREBASE_PROJECT_ID &&
    process.env.FIREBASE_CLIENT_EMAIL &&
    process.env.FIREBASE_PRIVATE_KEY
  ) {
    return normalizeServiceAccount({
      project_id: stripOuterQuotes(process.env.FIREBASE_PROJECT_ID),
      client_email: stripOuterQuotes(process.env.FIREBASE_CLIENT_EMAIL),
      private_key: stripOuterQuotes(process.env.FIREBASE_PRIVATE_KEY)
    });
  }
  return null;
}

function getDb() {
  if (dbInstance) return dbInstance;

  if (!admin.apps.length) {
    const sa = parseServiceAccount();
    if (!sa) {
      throw new Error(
        'ยังไม่ได้ตั้งค่า Firebase Credentials กรุณาตั้งค่า FIREBASE_SERVICE_ACCOUNT_BASE64 หรือ FIREBASE_PROJECT_ID + FIREBASE_CLIENT_EMAIL + FIREBASE_PRIVATE_KEY'
      );
    }
    admin.initializeApp({
      credential: admin.credential.cert(sa)
    });
  }

  dbInstance = admin.firestore();
  return dbInstance;
}

const COLLECTIONS = {
  REQUESTS: 'requests',
  ACCOUNTS: 'accounts',
  LOGIN_LOGS: 'login_logs',
  QUIZ_QUESTIONS: 'quiz_questions',
  QUIZ_RECORDS: 'quiz_records',
  APP_SETTINGS: 'app_settings'
};

module.exports = {
  admin,
  getDb,
  parseServiceAccount,
  COLLECTIONS
};

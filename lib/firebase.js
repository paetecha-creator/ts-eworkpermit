/**
 * Firebase Admin SDK Initializer (Singleton for Vercel Serverless & Local Node)
 *
 * Supports:
 * 1. FIREBASE_SERVICE_ACCOUNT_BASE64 (accepts Base64 OR raw JSON automatically!)
 * 2. FIREBASE_SERVICE_ACCOUNT_JSON   (raw JSON string OR Base64)
 * 3. FIREBASE_PROJECT_ID + FIREBASE_CLIENT_EMAIL + FIREBASE_PRIVATE_KEY
 * 4. Local file ./serviceAccountKey.json (gitignored, convenient for local dev)
 */
const fs = require('node:fs');
const path = require('node:path');

let cachedDb = null;
let cachedProjectId = '';

function tryParseJson(text) {
  if (!text) return null;
  const cleaned = String(text).replace(/^\uFEFF/, '').trim();
  if (!cleaned.startsWith('{')) return null;
  try {
    const obj = JSON.parse(cleaned);
    return obj && typeof obj === 'object' ? obj : null;
  } catch {
    return null;
  }
}

function parseServiceAccountValue(rawInput, envName) {
  let val = String(rawInput || '').trim();
  if (!val) return null;

  // Strip surrounding single or double quotes if pasted with quotes
  if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
    const unquoted = val.slice(1, -1).trim();
    if (unquoted) val = unquoted;
  }

  // Case 1: Raw JSON pasted directly (e.g. starts with "{")
  const directObj = tryParseJson(val);
  if (directObj) return directObj;

  // Case 2: Escaped JSON string (e.g. {\"type\": ...})
  if (val.includes('\\"type\\"')) {
    const unescapedObj = tryParseJson(val.replace(/\\"/g, '"').replace(/\\\\n/g, '\\n'));
    if (unescapedObj) return unescapedObj;
  }

  // Case 3: Base64-encoded JSON (strip whitespace/newlines inside Base64 first)
  const b64Clean = val.replace(/\s+/g, '');
  if (/^[A-Za-z0-9+/=_-]+$/.test(b64Clean)) {
    const normalizedB64 = b64Clean.replace(/-/g, '+').replace(/_/g, '/');
    const buf = Buffer.from(normalizedB64, 'base64');

    // Try UTF-8
    const utf8Obj = tryParseJson(buf.toString('utf8'));
    if (utf8Obj) return utf8Obj;

    // Try UTF-16LE (sometimes produced by Windows PowerShell)
    const utf16Obj = tryParseJson(buf.toString('utf16le'));
    if (utf16Obj) return utf16Obj;
  }

  throw new Error(
    `ค่าตัวแปร ${envName} ใน Vercel ไม่ใช่ไฟล์ Firebase Service Account JSON หรือ Base64 ที่ถูกต้อง — กรุณาเปิดไฟล์ .json ที่ดาวน์โหลดจาก Firebase แล้วคัดลอกเนื้อหา JSON ทั้งหมด (ตั้งแต่ { ถึง }) มาวางลงใน ${envName} ใน Vercel Environment Variables แล้วกด Redeploy ใหม่`
  );
}

function loadServiceAccount() {
  if (process.env.FIREBASE_SERVICE_ACCOUNT_BASE64) {
    return parseServiceAccountValue(process.env.FIREBASE_SERVICE_ACCOUNT_BASE64, 'FIREBASE_SERVICE_ACCOUNT_BASE64');
  }

  if (process.env.FIREBASE_SERVICE_ACCOUNT_JSON) {
    return parseServiceAccountValue(process.env.FIREBASE_SERVICE_ACCOUNT_JSON, 'FIREBASE_SERVICE_ACCOUNT_JSON');
  }

  if (process.env.FIREBASE_PROJECT_ID && process.env.FIREBASE_CLIENT_EMAIL && process.env.FIREBASE_PRIVATE_KEY) {
    return {
      project_id: process.env.FIREBASE_PROJECT_ID.trim(),
      client_email: process.env.FIREBASE_CLIENT_EMAIL.trim(),
      private_key: process.env.FIREBASE_PRIVATE_KEY.replace(/\\n/g, '\n')
    };
  }

  const localKeyPath = path.resolve(process.cwd(), 'serviceAccountKey.json');
  if (fs.existsSync(localKeyPath)) {
    return JSON.parse(fs.readFileSync(localKeyPath, 'utf8'));
  }

  return null;
}

function getFirestoreDb() {
  if (cachedDb) return cachedDb;

  const sa = loadServiceAccount();
  if (!sa) {
    throw new Error(
      'ยังไม่ได้ตั้งค่า Firebase Admin Credentials — กรุณาเพิ่มตัวแปร FIREBASE_SERVICE_ACCOUNT_BASE64 (หรือ FIREBASE_SERVICE_ACCOUNT_JSON) ใน Vercel Environment Variables แล้วกด Redeploy'
    );
  }

  if (!sa.project_id || !sa.client_email || !sa.private_key) {
    throw new Error(
      'ข้อมูล Firebase Service Account ไม่ครบถ้วน (ต้องมี project_id, client_email และ private_key) — กรุณาดาวน์โหลดไฟล์จาก Firebase Console > Project Settings > Service accounts > Generate new private key'
    );
  }

  // Ensure literal \n in private_key becomes real newlines
  if (typeof sa.private_key === 'string' && sa.private_key.includes('\\n')) {
    sa.private_key = sa.private_key.replace(/\\n/g, '\n');
  }

  cachedProjectId = sa.project_id || process.env.FIREBASE_PROJECT_ID || '';

  const admin = require('firebase-admin');
  if (!admin.apps.length) {
    admin.initializeApp({
      credential: admin.credential.cert(sa),
      projectId: cachedProjectId || undefined
    });
  }

  cachedDb = admin.firestore();
  try {
    cachedDb.settings({ ignoreUndefinedProperties: true });
  } catch {
    // Already configured on warm serverless instance
  }
  return cachedDb;
}

function getFirebaseProjectId() {
  if (!cachedProjectId) {
    try {
      const sa = loadServiceAccount();
      if (sa && sa.project_id) cachedProjectId = sa.project_id;
    } catch {
      // ignore
    }
  }
  return cachedProjectId || process.env.FIREBASE_PROJECT_ID || '';
}

module.exports = {
  getFirestoreDb,
  getFirebaseProjectId
};

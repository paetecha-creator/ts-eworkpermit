'use strict';

const { Readable } = require('stream');
const { google } = require('googleapis');
const { CONFIG } = require('./config');
const { formatBytes, formatDateBangkok } = require('./utils');

let cachedAuth = null;

/**
 * สร้าง Google Auth Client สำหรับ Google Drive & Google Sheets (PDF Template)
 * รองรับ 2 รูปแบบ:
 * 1. OAuth2 Refresh Token (แนะนำสำหรับ Gmail ส่วนตัว เพราะอัปโหลดไฟล์เข้า My Drive เดิมได้เต็มรูปแบบ)
 * 2. Service Account JSON/Base64 (เหมาะสำหรับ Google Workspace Shared Drive)
 */
function getGoogleAuth() {
  if (cachedAuth) return cachedAuth;

  if (
    process.env.GOOGLE_CLIENT_ID &&
    process.env.GOOGLE_CLIENT_SECRET &&
    process.env.GOOGLE_REFRESH_TOKEN
  ) {
    const oauth2 = new google.auth.OAuth2(
      process.env.GOOGLE_CLIENT_ID.trim(),
      process.env.GOOGLE_CLIENT_SECRET.trim()
    );
    oauth2.setCredentials({
      refresh_token: process.env.GOOGLE_REFRESH_TOKEN.trim()
    });
    cachedAuth = oauth2;
    return cachedAuth;
  }

  let sa = null;
  if (process.env.GOOGLE_SERVICE_ACCOUNT_BASE64) {
    const decoded = Buffer.from(process.env.GOOGLE_SERVICE_ACCOUNT_BASE64.trim(), 'base64').toString('utf8');
    sa = JSON.parse(decoded);
  } else if (process.env.GOOGLE_SERVICE_ACCOUNT_JSON) {
    sa = JSON.parse(process.env.GOOGLE_SERVICE_ACCOUNT_JSON);
  }

  if (sa) {
    const auth = new google.auth.JWT({
      email: sa.client_email,
      key: (sa.private_key || '').replace(/\\n/g, '\n'),
      scopes: [
        'https://www.googleapis.com/auth/drive',
        'https://www.googleapis.com/auth/spreadsheets'
      ]
    });
    cachedAuth = auth;
    return cachedAuth;
  }

  throw new Error(
    'ยังไม่ได้ตั้งค่าการเชื่อมต่อ Google Drive กรุณาตั้งค่า GOOGLE_CLIENT_ID + GOOGLE_CLIENT_SECRET + GOOGLE_REFRESH_TOKEN (หรือ GOOGLE_SERVICE_ACCOUNT_BASE64)'
  );
}

function getDriveClient() {
  return google.drive({ version: 'v3', auth: getGoogleAuth() });
}

function getSheetsClient() {
  return google.sheets({ version: 'v4', auth: getGoogleAuth() });
}

function escapeDriveQuery(val) {
  return String(val || '').replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

/**
 * คัดกรองเฉพาะไฟล์แบบฟอร์มเวอร์ชันล่าสุดในกลุ่มรหัสเอกสารเดียวกัน (เช่น F-HSE-014-C แทน B)
 */
function selectLatestRevisionDocFiles(fileList) {
  if (!Array.isArray(fileList) || fileList.length <= 1) return fileList || [];

  const isExampleFile = (name) => {
    const lower = String(name || '').trim().toLowerCase();
    return lower.includes('ตัวอย่าง') || lower.includes('example') || lower.includes('sample');
  };
  const extractRevision = (name) => {
    const m = String(name || '').trim().match(/F-HSE-\d{3}-([A-Z]+)(?=\s|[._-]|$)/i);
    return m ? m[1].toUpperCase() : '';
  };
  const pickLatestGroup = (arr) => {
    if (arr.length <= 1) return arr;
    let highestRev = '';
    for (let i = 0; i < arr.length; i++) {
      const rev = extractRevision(arr[i].name);
      if (
        rev &&
        (!highestRev ||
          rev.length > highestRev.length ||
          (rev.length === highestRev.length && rev > highestRev))
      ) {
        highestRev = rev;
      }
    }
    if (!highestRev) return arr;
    const revMatches = arr.filter((f) => extractRevision(f.name) === highestRev);
    return revMatches.length ? revMatches : arr;
  };

  const formFiles = [];
  const exampleFiles = [];
  for (let i = 0; i < fileList.length; i++) {
    if (isExampleFile(fileList[i].name)) exampleFiles.push(fileList[i]);
    else formFiles.push(fileList[i]);
  }
  return pickLatestGroup(formFiles).concat(pickLatestGroup(exampleFiles));
}

async function listDocFilesAndSelfTraining() {
  const drive = getDriveClient();
  const out = {};
  let selfTrainingFile = null;

  if (CONFIG.SELF_TRAINING_FILE_ID) {
    try {
      const meta = await drive.files.get({
        fileId: CONFIG.SELF_TRAINING_FILE_ID,
        fields: 'id,name',
        supportsAllDrives: true
      });
      if (meta && meta.data && meta.data.id) {
        selfTrainingFile = {
          id: meta.data.id,
          name: meta.data.name,
          url: CONFIG.SELF_TRAINING_URL
        };
      }
    } catch (_e) {
      // fallback scan folder
    }
  }

  let pageToken = undefined;
  do {
    const res = await drive.files.list({
      q: `'${escapeDriveQuery(CONFIG.DOC_FOLDER_ID)}' in parents and trashed = false and mimeType != 'application/vnd.google-apps.folder'`,
      fields: 'nextPageToken, files(id, name)',
      pageSize: 200,
      pageToken,
      supportsAllDrives: true,
      includeItemsFromAllDrives: true
    });
    const list = (res.data && res.data.files) || [];
    for (const f of list) {
      const n = f.name || '';
      const m = n.match(/F-HSE-\d{3}/i);
      if (m) {
        const code = m[0].toUpperCase();
        if (!out[code]) out[code] = [];
        out[code].push({ id: f.id, name: n });
      }
      if (
        !selfTrainingFile &&
        (n.includes('E-HSE-007') || n.includes('Self-Training') || n.includes('กฏระเบียบ'))
      ) {
        selfTrainingFile = { id: f.id, name: n, url: CONFIG.SELF_TRAINING_URL };
      }
    }
    pageToken = res.data && res.data.nextPageToken;
  } while (pageToken);

  Object.keys(out).forEach((k) => {
    out[k].sort((a, b) => a.name.localeCompare(b.name));
    out[k] = selectLatestRevisionDocFiles(out[k]);
  });

  return { files: out, selfTrainingFile };
}

async function downloadDoc(fileId) {
  if (!fileId) throw new Error('ไม่พบรหัสไฟล์');
  const drive = getDriveClient();
  const metaRes = await drive.files.get({
    fileId,
    fields: 'id,name,mimeType',
    supportsAllDrives: true
  });
  const meta = metaRes.data;
  let name = meta.name || 'document';
  let mime = meta.mimeType || 'application/octet-stream';
  let buf;

  if (mime.startsWith('application/vnd.google-apps')) {
    const expRes = await drive.files.export(
      { fileId, mimeType: 'application/pdf' },
      { responseType: 'arraybuffer' }
    );
    buf = Buffer.from(expRes.data);
    mime = 'application/pdf';
    name = name.replace(/\.pdf$/i, '') + '.pdf';
  } else {
    const mediaRes = await drive.files.get(
      { fileId, alt: 'media', supportsAllDrives: true },
      { responseType: 'arraybuffer' }
    );
    buf = Buffer.from(mediaRes.data);
  }

  return {
    name,
    mime,
    base64: buf.toString('base64')
  };
}

async function downloadSelfTrainingDoc() {
  const targetId = CONFIG.SELF_TRAINING_FILE_ID || '1l14FEQTqyMWGmVg_LA32914GMgRWUP0_';
  try {
    return await downloadDoc(targetId);
  } catch (err) {
    const drive = getDriveClient();
    const res = await drive.files.list({
      q: `'${escapeDriveQuery(CONFIG.DOC_FOLDER_ID)}' in parents and trashed = false`,
      fields: 'files(id, name)',
      pageSize: 200,
      supportsAllDrives: true,
      includeItemsFromAllDrives: true
    });
    const list = (res.data && res.data.files) || [];
    for (const f of list) {
      const n = f.name || '';
      if (n.includes('E-HSE-007') || n.includes('Self-Training') || n.includes('กฏระเบียบ')) {
        return await downloadDoc(f.id);
      }
    }
    throw new Error('ไม่พบไฟล์ E-HSE-007 ใน Google Drive: ' + err.message);
  }
}

async function findRefFolder(ref, includeTrashed = false) {
  if (!ref) return null;
  const drive = getDriveClient();
  const trashClause = includeTrashed ? '' : ' and trashed = false';
  const res = await drive.files.list({
    q: `'${escapeDriveQuery(CONFIG.DOC_FOLDER_ID)}' in parents and name = '${escapeDriveQuery(
      ref
    )}' and mimeType = 'application/vnd.google-apps.folder'${trashClause}`,
    fields: 'files(id, name, webViewLink, trashed)',
    pageSize: 10,
    supportsAllDrives: true,
    includeItemsFromAllDrives: true
  });
  const folders = (res.data && res.data.files) || [];
  return folders.length ? folders[0] : null;
}

async function refFolderExistsInDrive(ref) {
  try {
    const folder = await findRefFolder(ref, true);
    return Boolean(folder);
  } catch (_e) {
    return false;
  }
}

async function getOrCreateRefFolder(ref) {
  const existing = await findRefFolder(ref, false);
  if (existing) {
    return {
      id: existing.id,
      name: existing.name,
      url: existing.webViewLink || `https://drive.google.com/drive/folders/${existing.id}`
    };
  }
  const drive = getDriveClient();
  const created = await drive.files.create({
    requestBody: {
      name: ref,
      mimeType: 'application/vnd.google-apps.folder',
      parents: [CONFIG.DOC_FOLDER_ID]
    },
    fields: 'id, name, webViewLink',
    supportsAllDrives: true
  });
  return {
    id: created.data.id,
    name: created.data.name,
    url: created.data.webViewLink || `https://drive.google.com/drive/folders/${created.data.id}`
  };
}

async function getRefFolderUrl(ref) {
  if (!ref) return '';
  try {
    const folder = await findRefFolder(ref, false);
    if (!folder) return '';
    return folder.webViewLink || `https://drive.google.com/drive/folders/${folder.id}`;
  } catch (e) {
    console.error('getRefFolderUrl error:', e.message);
    return '';
  }
}

async function trashExistingSameNameFiles(folderId, fileName) {
  const drive = getDriveClient();
  const res = await drive.files.list({
    q: `'${escapeDriveQuery(folderId)}' in parents and name = '${escapeDriveQuery(fileName)}' and trashed = false`,
    fields: 'files(id)',
    pageSize: 50,
    supportsAllDrives: true,
    includeItemsFromAllDrives: true
  });
  const oldFiles = (res.data && res.data.files) || [];
  for (const oldFile of oldFiles) {
    await drive.files.update({
      fileId: oldFile.id,
      requestBody: { trashed: true },
      supportsAllDrives: true
    });
  }
}

async function saveFilesInFolder(ref, files) {
  if (!files || !files.length) {
    const empty = [];
    empty.folderUrl = '';
    return empty;
  }
  const drive = getDriveClient();
  const folder = await getOrCreateRefFolder(ref);
  const results = [];

  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    if (!f || !f.base64) continue;
    const fileName = String(f.name || `file_${i + 1}`);
    const mimeType = f.mime || 'application/octet-stream';

    await trashExistingSameNameFiles(folder.id, fileName);

    const buffer = Buffer.from(f.base64, 'base64');
    const created = await drive.files.create({
      requestBody: {
        name: fileName,
        parents: [folder.id]
      },
      media: {
        mimeType,
        body: Readable.from(buffer)
      },
      fields: 'id, name, size, webViewLink',
      supportsAllDrives: true
    });

    results.push({
      id: created.data.id,
      name: created.data.name,
      size: formatBytes(Number(created.data.size || buffer.length)),
      url: created.data.webViewLink || `https://drive.google.com/file/d/${created.data.id}/view`
    });
  }

  results.folderUrl = folder.url;
  return results;
}

/**
 * สร้าง Resumable Upload Session URL ของ Google Drive โดยตรง
 * ใช้สำหรับไฟล์ขนาดใหญ่เกิน 3 MB เพื่อไม่ให้ติดขีดจำกัด Payload 4.5 MB ของ Vercel Serverless
 */
async function createResumableUploadSession(ref, fileName, mimeType, origin) {
  if (!ref || !fileName) throw new Error('ข้อมูลไฟล์ไม่ครบถ้วน');
  const folder = await getOrCreateRefFolder(ref);
  await trashExistingSameNameFiles(folder.id, fileName);

  const auth = getGoogleAuth();
  const tokenRes = await auth.getAccessToken();
  const accessToken = typeof tokenRes === 'string' ? tokenRes : tokenRes && tokenRes.token;
  if (!accessToken) throw new Error('ไม่สามารถขอ Access Token สำหรับ Google Drive ได้');

  const initHeaders = {
    Authorization: `Bearer ${accessToken}`,
    'Content-Type': 'application/json; charset=UTF-8',
    'X-Upload-Content-Type': mimeType || 'application/octet-stream'
  };
  if (origin) {
    initHeaders.Origin = origin;
  }

  const initRes = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&supportsAllDrives=true&fields=id,name,size,webViewLink',
    {
      method: 'POST',
      headers: initHeaders,
      body: JSON.stringify({
        name: fileName,
        parents: [folder.id]
      })
    }
  );

  if (!initRes.ok) {
    const text = await initRes.text();
    throw new Error(`ไม่สามารถสร้าง Google Drive Upload Session ได้ (HTTP ${initRes.status}): ${text}`);
  }

  const uploadUrl = initRes.headers.get('location');
  if (!uploadUrl) {
    throw new Error('Google Drive ไม่ส่ง Upload Location URL กลับมา');
  }

  return {
    success: true,
    uploadUrl,
    folderUrl: folder.url,
    folderId: folder.id
  };
}

async function getRequestFiles(ref) {
  try {
    const folder = await findRefFolder(ref, false);
    if (!folder) {
      return { success: true, folderUrl: '', files: [] };
    }
    const drive = getDriveClient();
    const res = await drive.files.list({
      q: `'${escapeDriveQuery(folder.id)}' in parents and trashed = false`,
      fields: 'files(id, name, mimeType, size, webViewLink, modifiedTime)',
      pageSize: 200,
      supportsAllDrives: true,
      includeItemsFromAllDrives: true
    });
    const list = (res.data && res.data.files) || [];
    const files = list.map((f) => ({
      id: f.id,
      name: f.name,
      mime: f.mimeType || 'application/octet-stream',
      size: formatBytes(Number(f.size || 0)),
      url: f.webViewLink || `https://drive.google.com/file/d/${f.id}/view`,
      updated: f.modifiedTime ? formatDateBangkok(new Date(f.modifiedTime), 'dd-MM-yyyy HH:mm') : ''
    }));
    const folderUrl = folder.webViewLink || `https://drive.google.com/drive/folders/${folder.id}`;
    return { success: true, folderUrl, files };
  } catch (e) {
    return { success: false, error: e.message, files: [] };
  }
}

async function deleteRequestFile(fileId) {
  if (!fileId) throw new Error('ไม่พบรหัสไฟล์');
  const drive = getDriveClient();
  const meta = await drive.files.get({
    fileId,
    fields: 'id,name',
    supportsAllDrives: true
  });
  await drive.files.update({
    fileId,
    requestBody: { trashed: true },
    supportsAllDrives: true
  });
  return { success: true, fileId, fileName: meta.data.name };
}

async function deleteRequestFiles(fileIds) {
  if (!Array.isArray(fileIds) || !fileIds.length) {
    return { success: true, count: 0 };
  }
  const drive = getDriveClient();
  let count = 0;
  for (const id of fileIds) {
    try {
      await drive.files.update({
        fileId: id,
        requestBody: { trashed: true },
        supportsAllDrives: true
      });
      count++;
    } catch (e) {
      console.error('deleteRequestFiles error for', id, e.message);
    }
  }
  return { success: true, count };
}

async function trashRefFolders(ref) {
  try {
    const drive = getDriveClient();
    const res = await drive.files.list({
      q: `'${escapeDriveQuery(CONFIG.DOC_FOLDER_ID)}' in parents and name = '${escapeDriveQuery(
        ref
      )}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`,
      fields: 'files(id)',
      pageSize: 20,
      supportsAllDrives: true,
      includeItemsFromAllDrives: true
    });
    const folders = (res.data && res.data.files) || [];
    for (const folder of folders) {
      await drive.files.update({
        fileId: folder.id,
        requestBody: { trashed: true },
        supportsAllDrives: true
      });
    }
  } catch (e) {
    console.warn('trashRefFolders warning for', ref, e.message);
  }
}

module.exports = {
  getGoogleAuth,
  getDriveClient,
  getSheetsClient,
  selectLatestRevisionDocFiles,
  listDocFilesAndSelfTraining,
  downloadDoc,
  downloadSelfTrainingDoc,
  getOrCreateRefFolder,
  getRefFolderUrl,
  refFolderExistsInDrive,
  saveFilesInFolder,
  createResumableUploadSession,
  getRequestFiles,
  deleteRequestFile,
  deleteRequestFiles,
  trashRefFolders
};

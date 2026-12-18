'use strict';

const {
  CONFIG,
  DOCS,
  WORK_TYPES,
  DEFAULT_HOME_NOTICE,
  DEFAULT_FOOTER_CONTACT,
  resolveBaseUrl,
  getSecurityUrl
} = require('../config');
const { getDb, COLLECTIONS } = require('../firebase');
const { listDocFilesAndSelfTraining } = require('../drive');
const { isAdminAccount } = require('./auth');

async function getHomeNoticeSettings() {
  const notice = { ...DEFAULT_HOME_NOTICE };
  try {
    const db = getDb();
    const doc = await db.collection(COLLECTIONS.APP_SETTINGS).doc('home_notice').get();
    if (doc.exists) {
      const data = doc.data() || {};
      if (typeof data.enabled === 'boolean') notice.enabled = data.enabled;
      if (data.title) notice.title = String(data.title);
      if (data.message) notice.message = String(data.message);
    }
  } catch (e) {
    console.error('getHomeNoticeSettings error:', e.message);
  }
  return notice;
}

async function saveHomeNoticeSettings(adminUser, settings) {
  try {
    const userKey =
      typeof adminUser === 'object' && adminUser ? adminUser.username || adminUser.phone : adminUser;
    if (!(await isAdminAccount(userKey))) {
      return {
        success: false,
        error: 'ปฏิเสธการเข้าถึง: บัญชีนี้ไม่มีสิทธิ์ผู้ดูแลระบบ (อนุญาตเฉพาะ Admin เท่านั้น)'
      };
    }

    if (!settings) throw new Error('ไม่พบข้อมูลการตั้งค่า');
    const enabled = settings.enabled !== false;
    const title = String(settings.title || DEFAULT_HOME_NOTICE.title).trim();
    const message = String(settings.message || '').trim();
    if (!message) throw new Error('กรุณาระบุข้อความแจ้งเตือนป๊อบอัพ');

    const homeNotice = { enabled, title, message };
    const db = getDb();
    await db.collection(COLLECTIONS.APP_SETTINGS).doc('home_notice').set(homeNotice, { merge: true });
    return { success: true, homeNotice };
  } catch (err) {
    return { success: false, error: 'เกิดข้อผิดพลาดในการบันทึกการตั้งค่า: ' + err.message };
  }
}

async function getFooterContactSettings() {
  const contact = { ...DEFAULT_FOOTER_CONTACT };
  try {
    const db = getDb();
    const doc = await db.collection(COLLECTIONS.APP_SETTINGS).doc('footer_contact').get();
    if (doc.exists) {
      const data = doc.data() || {};
      return { ...contact, ...data };
    }
  } catch (e) {
    console.error('getFooterContactSettings error:', e.message);
  }
  return contact;
}

async function saveFooterContactSettings(adminUser, settings) {
  try {
    const userKey =
      typeof adminUser === 'object' && adminUser ? adminUser.username || adminUser.phone : adminUser;
    if (!(await isAdminAccount(userKey))) {
      return {
        success: false,
        error: 'ปฏิเสธการเข้าถึง: บัญชีนี้ไม่มีสิทธิ์ผู้ดูแลระบบ (อนุญาตเฉพาะ Admin เท่านั้น)'
      };
    }
    if (!settings || typeof settings !== 'object') {
      throw new Error('ไม่พบข้อมูลการตั้งค่า');
    }

    const cleanSettings = {
      title: String(settings.title || DEFAULT_FOOTER_CONTACT.title).trim() || DEFAULT_FOOTER_CONTACT.title,
      phoneLabel: String(settings.phoneLabel || DEFAULT_FOOTER_CONTACT.phoneLabel).trim() || DEFAULT_FOOTER_CONTACT.phoneLabel,
      phoneValue: String(settings.phoneValue || '').trim(),
      contact1Label: String(settings.contact1Label || '').trim(),
      contact1Value: String(settings.contact1Value || '').trim(),
      contact2Label: String(settings.contact2Label || '').trim(),
      contact2Value: String(settings.contact2Value || '').trim(),
      contact3Label: String(settings.contact3Label || '').trim(),
      contact3Value: String(settings.contact3Value || '').trim()
    };

    const db = getDb();
    await db.collection(COLLECTIONS.APP_SETTINGS).doc('footer_contact').set(cleanSettings, { merge: true });
    return { success: true, footerContact: cleanSettings };
  } catch (err) {
    return { success: false, error: 'เกิดข้อผิดพลาดในการบันทึกการตั้งค่าข้อมูลติดต่อ: ' + err.message };
  }
}

async function setHideClosedSetting(hide) {
  const db = getDb();
  await db
    .collection(COLLECTIONS.APP_SETTINGS)
    .doc('general')
    .set({ hideClosedInAll: !!hide }, { merge: true });
  return { success: true, hideClosed: !!hide };
}

async function getBootstrap(ctx) {
  let files = {};
  let warning = '';
  let selfTrainingFile = null;

  try {
    const res = await listDocFilesAndSelfTraining();
    files = res.files;
    selfTrainingFile = res.selfTrainingFile;
  } catch (e) {
    console.warn('getBootstrap drive warning:', e.message);
    warning = 'อ่านโฟลเดอร์เอกสารจาก Google Drive ไม่ได้ กรุณาตรวจสอบสิทธิ์และการตั้งค่า Google Drive API';
  }

  let hideClosed = false;
  try {
    const db = getDb();
    const doc = await db.collection(COLLECTIONS.APP_SETTINGS).doc('general').get();
    if (doc.exists) {
      hideClosed = Boolean((doc.data() || {}).hideClosedInAll);
    }
  } catch (_e) {}

  const [homeNotice, footerContact] = await Promise.all([
    getHomeNoticeSettings(),
    getFooterContactSettings()
  ]);

  const webAppUrl = (ctx && ctx.baseUrl) || resolveBaseUrl(ctx && ctx.req);

  return {
    config: {
      company: CONFIG.COMPANY,
      companyPhone: CONFIG.COMPANY_PHONE,
      systemTitle: CONFIG.SYSTEM_TITLE,
      jobTitle: CONFIG.JOB_TITLE,
      examUrl: CONFIG.EXAM_URL,
      passText: CONFIG.PASS_TEXT,
      minDays: CONFIG.MIN_DAYS_AHEAD,
      driveFolderUrl: 'https://drive.google.com/drive/folders/' + CONFIG.DOC_FOLDER_ID,
      selfTrainingUrl: CONFIG.SELF_TRAINING_URL,
      webAppUrl,
      quizUrl: `${webAppUrl}/?page=quiz`,
      quizResultsUrl: `${webAppUrl}/?page=quiz-results`,
      securityUrl: getSecurityUrl(webAppUrl)
    },
    docs: DOCS,
    workTypes: WORK_TYPES,
    files,
    selfTrainingFile,
    hideClosedInAll: hideClosed,
    homeNotice,
    footerContact,
    warning
  };
}

module.exports = {
  getHomeNoticeSettings,
  saveHomeNoticeSettings,
  getFooterContactSettings,
  saveFooterContactSettings,
  setHideClosedSetting,
  getBootstrap
};

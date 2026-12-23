'use strict';

const nodemailer = require('nodemailer');
const { CONFIG, DEFAULT_EMAIL_NOTIFY_SETTINGS } = require('./config');
const { getDb, COLLECTIONS, admin } = require('./firebase');
const { formatDateBangkok, normalizeEmailList } = require('./utils');

let cachedTransporter = null;

function getTransporter() {
  if (cachedTransporter) return cachedTransporter;
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;
  if (!user || !pass) {
    return null;
  }
  const host = process.env.SMTP_HOST || 'smtp.gmail.com';
  const port = parseInt(process.env.SMTP_PORT || '465', 10);
  const secure = process.env.SMTP_SECURE !== undefined
    ? String(process.env.SMTP_SECURE).toLowerCase() === 'true'
    : port === 465;

  cachedTransporter = nodemailer.createTransport({
    host,
    port,
    secure,
    auth: { user, pass }
  });
  return cachedTransporter;
}

async function getEmailNotificationSettings() {
  const result = { ...DEFAULT_EMAIL_NOTIFY_SETTINGS };
  try {
    const db = getDb();
    const doc = await db.collection(COLLECTIONS.APP_SETTINGS).doc('email_notify').get();
    if (doc.exists) {
      const data = doc.data() || {};
      const legacyNewOrEdit = typeof data.newOrEditRequest === 'boolean' ? data.newOrEditRequest : undefined;
      for (const k of Object.keys(DEFAULT_EMAIL_NOTIFY_SETTINGS)) {
        if (typeof data[k] === 'boolean') {
          result[k] = data[k];
        } else if ((k === 'newRequest' || k === 'editRequest') && typeof legacyNewOrEdit === 'boolean') {
          result[k] = legacyNewOrEdit;
        }
      }
    }
  } catch (e) {
    console.warn('getEmailNotificationSettings error:', e.message);
  }
  return result;
}

async function isEmailNotifyEnabled(topicKey) {
  const settings = await getEmailNotificationSettings();
  return settings[topicKey] !== false;
}

async function getSafetyNotifyEmails() {
  try {
    const db = getDb();
    const doc = await db.collection(COLLECTIONS.APP_SETTINGS).doc('safety_emails').get();
    if (doc.exists) {
      const data = doc.data() || {};
      if (Array.isArray(data.emails)) {
        return normalizeEmailList(data.emails);
      }
    }
  } catch (e) {
    console.warn('getSafetyNotifyEmails error:', e.message);
  }
  return CONFIG.SAFETY_EMAIL ? [CONFIG.SAFETY_EMAIL] : [];
}

async function incrementDailyEmailCount(count = 1) {
  try {
    const db = getDb();
    const todayKey = 'email_sent_' + formatDateBangkok(new Date(), 'yyyy-MM-dd');
    await db
      .collection(COLLECTIONS.APP_SETTINGS)
      .doc('runtime_cache')
      .set(
        {
          [todayKey]: admin.firestore.FieldValue.increment(count)
        },
        { merge: true }
      );
  } catch (e) {
    console.warn('incrementDailyEmailCount warning:', e.message);
  }
}

async function getEmailQuotaStatus() {
  try {
    const limit = parseInt(process.env.EMAIL_DAILY_LIMIT || '500', 10) || 500;
    const transporter = getTransporter();
    if (!transporter) {
      return { success: false, error: 'ยังไม่ได้ตั้งค่า SMTP_USER / SMTP_PASS' };
    }
    const db = getDb();
    const todayKey = 'email_sent_' + formatDateBangkok(new Date(), 'yyyy-MM-dd');
    const doc = await db.collection(COLLECTIONS.APP_SETTINGS).doc('runtime_cache').get();
    const used = doc.exists ? Number((doc.data() || {})[todayKey] || 0) : 0;
    const remaining = Math.max(0, limit - used);
    return { success: true, remaining, used, limit };
  } catch (err) {
    return { success: false, error: err.message };
  }
}

async function sendEmail({ to, subject, text, html }) {
  if (!to || !subject) return false;
  const transporter = getTransporter();
  if (!transporter) {
    console.warn('sendEmail skipped: SMTP_USER/SMTP_PASS not configured');
    return false;
  }
  const from = process.env.SMTP_FROM || process.env.SMTP_USER;
  await transporter.sendMail({
    from,
    to,
    subject,
    text: text || '',
    html: html || undefined
  });
  const recipientCount = Array.isArray(to) ? to.length : String(to).split(',').filter(Boolean).length;
  await incrementDailyEmailCount(Math.max(1, recipientCount));
  return true;
}

async function sendSafetyNotificationEmail(subject, body) {
  if (!subject || !body) return false;
  const recipients = await getSafetyNotifyEmails();
  if (!recipients.length) {
    console.warn('sendSafetyNotificationEmail: ไม่มีอีเมลปลายทางที่ตั้งค่าไว้');
    return false;
  }
  try {
    return await sendEmail({
      to: recipients.join(','),
      subject,
      text: body
    });
  } catch (err) {
    console.error('ส่งอีเมลแจ้งเตือน จป. ไม่สำเร็จ:', err.message);
    return false;
  }
}

module.exports = {
  getEmailNotificationSettings,
  isEmailNotifyEnabled,
  getSafetyNotifyEmails,
  getEmailQuotaStatus,
  sendEmail,
  sendSafetyNotificationEmail
};

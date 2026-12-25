'use strict';

const {
  DEFAULT_LINE_NOTIFY_SETTINGS,
  DEFAULT_EMAIL_NOTIFY_SETTINGS,
  DEFAULT_TEAMS_NOTIFY_SETTINGS,
  DEFAULT_PENDING_REMINDER_TIME,
  resolveBaseUrl,
  getSafetyReviewUrl,
  getSecurityUrl
} = require('../config');
const { getDb, COLLECTIONS } = require('../firebase');
const { getRefFolderUrl } = require('../drive');
const {
  getLineNotificationSettings,
  isLineNotifyEnabled,
  getLineQuotaStatus,
  sendLineTextMessage
} = require('../line');
const {
  getEmailNotificationSettings,
  isEmailNotifyEnabled,
  getSafetyNotifyEmails,
  getEmailQuotaStatus,
  sendSafetyNotificationEmail,
  sendEmail
} = require('../mailer');
const {
  validateTeamsWebhookUrl,
  getTeamsNotificationSettings,
  getTeamsWebhookUrl,
  getTeamsStatus,
  isTeamsNotifyEnabled,
  sendTeamsMessage
} = require('../teams');
const {
  addDays,
  formatDateBangkok,
  normalizeDateStr,
  formatDateDisplayDMY,
  formatDateRangeDMY,
  cleanWorkerName,
  cleanPhone,
  normalizeEmailList
} = require('../utils');
const { isSafetyAccount, isAdminAccount } = require('./auth');
const { fetchAllRequestsOrdered } = require('./requests');

function normalizeReminderTimeStr(raw) {
  const s = String(raw || '').trim();
  const m = s.match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const hh = parseInt(m[1], 10);
  const mm = parseInt(m[2], 10);
  if (isNaN(hh) || isNaN(mm) || hh < 0 || hh > 23 || mm < 0 || mm > 59) return null;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

function timeStrToMinutes(hhmm) {
  const norm = normalizeReminderTimeStr(hhmm);
  if (!norm) return null;
  const [h, m] = norm.split(':').map((x) => parseInt(x, 10));
  return h * 60 + m;
}

async function getPendingReminderTime() {
  try {
    const db = getDb();
    const doc = await db.collection(COLLECTIONS.APP_SETTINGS).doc('notify_schedule').get();
    if (doc.exists) {
      const norm = normalizeReminderTimeStr((doc.data() || {}).pendingReminderTime);
      if (norm) return norm;
    }
  } catch (e) {
    console.warn('getPendingReminderTime error:', e.message);
  }
  return DEFAULT_PENDING_REMINDER_TIME || '12:00';
}

async function savePendingReminderTime(adminUser, timeInput) {
  const userKey =
    typeof adminUser === 'object' && adminUser ? adminUser.username || adminUser.phone : adminUser;
  if (!(await isAdminAccount(userKey))) {
    return {
      success: false,
      error: 'ปฏิเสธการดำเนินการ: อนุญาตเฉพาะบัญชีผู้ดูแลระบบ (Admin) เท่านั้น'
    };
  }
  const normalized = normalizeReminderTimeStr(timeInput);
  if (!normalized) {
    return {
      success: false,
      error: 'รูปแบบเวลาไม่ถูกต้อง กรุณาระบุเวลาในรูปแบบ HH:MM (เช่น 12:00 หรือ 10:30)'
    };
  }
  const db = getDb();
  await db
    .collection(COLLECTIONS.APP_SETTINGS)
    .doc('notify_schedule')
    .set({ pendingReminderTime: normalized, updatedAtMs: Date.now() }, { merge: true });
  return { success: true, pendingReminderTime: normalized };
}

async function getSafetyLineDashboardData(safetyUser) {
  const userKey =
    typeof safetyUser === 'object' && safetyUser ? safetyUser.username || safetyUser.phone : safetyUser;
  if (!(await isSafetyAccount(userKey))) {
    return {
      success: false,
      error: 'ปฏิเสธการเข้าถึง: อนุญาตเฉพาะเจ้าหน้าที่ความปลอดภัย (Safety) หรือ Admin เท่านั้น'
    };
  }
  const isAdmin = await isAdminAccount(userKey);
  const [quota, emailQuota, teamsStatus, pendingReminderTime] = await Promise.all([
    getLineQuotaStatus(),
    getEmailQuotaStatus(),
    getTeamsStatus(),
    getPendingReminderTime()
  ]);
  const result = { success: true, isAdmin, quota, emailQuota, teamsStatus, pendingReminderTime };

  if (isAdmin) {
    const [settings, emailSettings, emailRecipients, teamsSettings, teamsWebhookUrl] = await Promise.all([
      getLineNotificationSettings(),
      getEmailNotificationSettings(),
      getSafetyNotifyEmails(),
      getTeamsNotificationSettings(),
      getTeamsWebhookUrl()
    ]);
    result.settings = settings;
    result.emailSettings = emailSettings;
    result.emailRecipients = emailRecipients;
    result.teamsSettings = teamsSettings;
    result.teamsWebhookUrl = teamsWebhookUrl;
  }
  return result;
}

async function saveEmailNotificationSettings(adminUser, newSettings) {
  const userKey =
    typeof adminUser === 'object' && adminUser ? adminUser.username || adminUser.phone : adminUser;
  if (!(await isAdminAccount(userKey))) {
    return {
      success: false,
      error: 'ปฏิเสธการดำเนินการ: อนุญาตเฉพาะบัญชีผู้ดูแลระบบ (Admin) เท่านั้น'
    };
  }
  const current = await getEmailNotificationSettings();
  const updated = {};
  for (const k of Object.keys(DEFAULT_EMAIL_NOTIFY_SETTINGS)) {
    updated[k] = newSettings && typeof newSettings[k] === 'boolean' ? newSettings[k] : current[k];
  }
  const db = getDb();
  await db.collection(COLLECTIONS.APP_SETTINGS).doc('email_notify').set(updated, { merge: true });
  return { success: true, settings: updated };
}

async function saveSafetyNotifyEmails(adminUser, emailsInput) {
  const userKey =
    typeof adminUser === 'object' && adminUser ? adminUser.username || adminUser.phone : adminUser;
  if (!(await isAdminAccount(userKey))) {
    return {
      success: false,
      error: 'ปฏิเสธการดำเนินการ: อนุญาตเฉพาะบัญชีผู้ดูแลระบบ (Admin) เท่านั้น'
    };
  }
  try {
    const cleaned = normalizeEmailList(emailsInput);
    const db = getDb();
    await db
      .collection(COLLECTIONS.APP_SETTINGS)
      .doc('safety_emails')
      .set({ emails: cleaned }, { merge: true });
    return { success: true, emails: cleaned };
  } catch (err) {
    return { success: false, error: err.message };
  }
}

async function saveLineNotificationSettings(adminUser, newSettings) {
  const userKey =
    typeof adminUser === 'object' && adminUser ? adminUser.username || adminUser.phone : adminUser;
  if (!(await isAdminAccount(userKey))) {
    return {
      success: false,
      error: 'ปฏิเสธการดำเนินการ: อนุญาตเฉพาะบัญชีผู้ดูแลระบบ (Admin) เท่านั้น'
    };
  }
  const current = await getLineNotificationSettings();
  const updated = {};
  for (const k of Object.keys(DEFAULT_LINE_NOTIFY_SETTINGS)) {
    updated[k] = newSettings && typeof newSettings[k] === 'boolean' ? newSettings[k] : current[k];
  }
  const db = getDb();
  await db.collection(COLLECTIONS.APP_SETTINGS).doc('line_notify').set(updated, { merge: true });
  return { success: true, settings: updated };
}

async function saveTeamsNotificationSettings(adminUser, newSettings) {
  const userKey =
    typeof adminUser === 'object' && adminUser ? adminUser.username || adminUser.phone : adminUser;
  if (!(await isAdminAccount(userKey))) {
    return {
      success: false,
      error: 'ปฏิเสธการดำเนินการ: อนุญาตเฉพาะบัญชีผู้ดูแลระบบ (Admin) เท่านั้น'
    };
  }
  const current = await getTeamsNotificationSettings();
  const updated = {};
  for (const k of Object.keys(DEFAULT_TEAMS_NOTIFY_SETTINGS)) {
    updated[k] = newSettings && typeof newSettings[k] === 'boolean' ? newSettings[k] : current[k];
  }
  const db = getDb();
  await db.collection(COLLECTIONS.APP_SETTINGS).doc('teams_notify').set(updated, { merge: true });
  return { success: true, settings: updated };
}

async function saveTeamsWebhookUrl(adminUser, rawWebhookUrl) {
  const userKey =
    typeof adminUser === 'object' && adminUser ? adminUser.username || adminUser.phone : adminUser;
  if (!(await isAdminAccount(userKey))) {
    return {
      success: false,
      error: 'ปฏิเสธการดำเนินการ: อนุญาตเฉพาะบัญชีผู้ดูแลระบบ (Admin) เท่านั้น'
    };
  }
  const check = validateTeamsWebhookUrl(rawWebhookUrl);
  if (!check.valid) {
    return { success: false, error: check.error };
  }
  const db = getDb();
  await db
    .collection(COLLECTIONS.APP_SETTINGS)
    .doc('teams_notify')
    .set({ webhookUrl: check.url, updatedAtMs: Date.now() }, { merge: true });
  const teamsStatus = await getTeamsStatus();
  return {
    success: true,
    webhookUrl: check.url,
    teamsStatus
  };
}

async function testTeamsNotification(adminUser, overrideWebhookUrl, ctx) {
  const userKey =
    typeof adminUser === 'object' && adminUser ? adminUser.username || adminUser.phone : adminUser;
  if (!(await isAdminAccount(userKey))) {
    return {
      success: false,
      error: 'ปฏิเสธการดำเนินการ: อนุญาตเฉพาะบัญชีผู้ดูแลระบบ (Admin) เท่านั้น'
    };
  }
  const targetUrl = String(overrideWebhookUrl || '').trim() || (await getTeamsWebhookUrl());
  if (!targetUrl) {
    return {
      success: false,
      error: 'กรุณากรอกและบันทึก Microsoft Teams Webhook URL ก่อนทดสอบการส่ง'
    };
  }
  const nowStr = formatDateBangkok(new Date(), 'dd-MM-yyyy HH:mm:ss');
  const baseUrl = (ctx && ctx.baseUrl) || resolveBaseUrl(ctx && ctx.req);
  const res = await sendTeamsMessage(
    {
      title: '🧪 [ทดสอบการเชื่อมต่อ Microsoft Teams สำเร็จ]',
      text:
        'ระบบ E-Permit เชื่อมต่อกับ Microsoft Teams Group Chat เรียบร้อยแล้ว\n' +
        `⏰ เวลาทดสอบ: ${nowStr}\n` +
        'การแจ้งเตือนหัวข้อที่เปิดใช้งานไว้จะถูกส่งเข้ากลุ่มนี้โดยอัตโนมัติ',
      accentColor: 'Good',
      actionUrl: `${baseUrl}/`,
      actionTitle: '🔗 เปิดระบบ E-Permit'
    },
    targetUrl
  );
  if (!res.success) {
    return { success: false, error: res.error || 'ไม่สามารถส่งข้อความทดสอบไปยัง Microsoft Teams ได้' };
  }
  return { success: true, message: 'ส่งข้อความทดสอบเข้า Microsoft Teams Group Chat เรียบร้อยแล้ว' };
}

/**
 * แจ้งเตือนคำขอค้างรอ จป. ตรวจสอบสำหรับวันพรุ่งนี้ (ปรับเวลาได้ในตั้งค่า แจ้งเตือนคำขอค้าง ค่าเริ่มต้น 12:00 น. ICT)
 */
async function checkAndNotifyPendingWorkPermits(specificDateStr, isManualTest, ctx) {
  const [sendLine, sendEmailFlag, sendTeams, pendingReminderTime] = await Promise.all([
    isLineNotifyEnabled('dailyPendingReminder'),
    isEmailNotifyEnabled('dailyPendingReminder'),
    isTeamsNotifyEnabled('dailyPendingReminder'),
    getPendingReminderTime()
  ]);
  if (!sendLine && !sendEmailFlag && !sendTeams) {
    return {
      success: true,
      count: 0,
      targetDate: specificDateStr || '',
      notified: false,
      disabled: true,
      scheduledTimeICT: pendingReminderTime,
      message: 'ปิดการแจ้งเตือนคำขอค้างทั้ง LINE, อีเมล และ Microsoft Teams ไว้'
    };
  }

  const now = new Date();
  const nowTimeICT = formatDateBangkok(now, 'HH:mm');
  const tomorrow = addDays(now, 1);
  const targetDateStr = specificDateStr
    ? String(specificDateStr).trim()
    : formatDateBangkok(tomorrow, 'yyyy-MM-dd');
  const todayStr = formatDateBangkok(now, 'yyyy-MM-dd');

  // กรณีเรียกจาก Cron อัตโนมัติ ให้ตรวจสอบว่าถึงเวลาที่ Admin ตั้งค่าไว้หรือยัง (เผื่อคลาดเคลื่อน 2 นาที)
  if (!isManualTest && ctx && ctx.isCron && !ctx.forceSchedule) {
    const nowMins = timeStrToMinutes(nowTimeICT);
    const targetMins = timeStrToMinutes(pendingReminderTime);
    if (nowMins != null && targetMins != null && nowMins + 2 < targetMins) {
      return {
        success: true,
        count: 0,
        targetDate: targetDateStr,
        notified: false,
        skippedBeforeScheduledTime: true,
        currentTimeICT: nowTimeICT,
        scheduledTimeICT: pendingReminderTime
      };
    }
  }

  const db = getDb();
  const cacheRef = db.collection(COLLECTIONS.APP_SETTINGS).doc('runtime_cache');
  const reminderKey = 'daily_pending_' + todayStr;

  if (!isManualTest) {
    const cacheSnap = await cacheRef.get();
    if (cacheSnap.exists && (cacheSnap.data() || {})[reminderKey]) {
      return { success: true, count: 0, targetDate: targetDateStr, notified: false, alreadySentToday: true };
    }
  }

  const allDocs = await fetchAllRequestsOrdered();
  if (!allDocs.length) {
    return { success: true, count: 0, targetDate: targetDateStr, message: 'ไม่มีข้อมูลคำขอในระบบ' };
  }

  const approvedStatuses = ['อนุญาตเข้าทำงาน', 'อนุมัติเข้าทำงาน', 'ไม่อนุมัติ', 'ปิดงาน'];
  const pendingRequests = [];

  for (const doc of allDocs) {
    const ref = String(doc.ref || '').trim();
    if (!ref) continue;
    const rowWorkDateStr = normalizeDateStr(doc.workDate);
    if (rowWorkDateStr !== targetDateStr) continue;

    const status = String(doc.status || 'รอตรวจสอบ').trim();
    if (approvedStatuses.includes(status)) continue;

    const rowEndDateStr = normalizeDateStr(doc.workEndDate);
    const dateRange = formatDateRangeDMY(rowWorkDateStr, rowEndDateStr);
    const contractor = String(doc.contractor || '-').trim();
    const contact = cleanWorkerName(doc.contact || '-');
    const phone = doc.phone ? cleanPhone(doc.phone) : '';
    const contactText = contact ? (phone ? `${contact} (${phone})` : contact) : phone || '-';
    const location = String(doc.location || '').trim();
    const desc = String(doc.description || '-').trim();

    let folderUrl = '';
    try {
      folderUrl = await getRefFolderUrl(ref);
    } catch (_e) {}

    pendingRequests.push({
      ref,
      contractor,
      contactText,
      location,
      description: desc,
      dateRange,
      status: status || 'รอตรวจสอบ',
      folderUrl
    });
  }

  if (pendingRequests.length === 0) {
    return { success: true, count: 0, targetDate: targetDateStr, notified: false };
  }

  const displayDate = formatDateDisplayDMY(targetDateStr);
  const baseUrl = (ctx && ctx.baseUrl) || resolveBaseUrl(ctx && ctx.req);

  let msg =
    '⏰ [แจ้งเตือนล่วงหน้า 1 วัน: คำขอรอ จป. ตรวจสอบ]\n' +
    '--------------------------------\n' +
    `⚠️ มีคำขออนุญาตเข้าทำงานในวันพรุ่งนี้ (${displayDate}) ที่ยังไม่ได้รับการอนุมัติจาก จป. ทั้งหมด ${pendingRequests.length} รายการ:\n\n`;

  let emailMsg = 'มีคำขอเข้าทำงานในวันพรุ่งนี้ ที่ยังไม่ได้รับการรีวิวและอนุมัติ\n';

  for (let k = 0; k < pendingRequests.length; k++) {
    const item = pendingRequests[k];
    const locText = item.location ? `\n   📍 สถานที่: ${item.location}` : '';
    const folderText = item.folderUrl ? `\n   📂 เปิดดูไฟล์: ${item.folderUrl}` : '';
    const reviewUrl = getSafetyReviewUrl(item.ref, baseUrl);

    msg +=
      `${k + 1}. 🔖 ${item.ref} (${item.contractor})\n` +
      `   👤 ผู้ประสานงาน: ${item.contactText}${locText}\n` +
      `   🔧 งาน: ${item.description}\n` +
      `   📌 สถานะ: ${item.status}${folderText}\n\n`;

    emailMsg +=
      `${k > 0 ? '\n' : ''}` +
      `เลขที่คำขอ: ${item.ref}\n` +
      `ผู้รับเหมา: ${item.contractor}\n` +
      `ช่วงเวลาเข้าปฏิบัติงาน: ${item.dateRange || displayDate}\n` +
      `🔗 เปิดหน้าตรวจสอบและจัดการคำขอ: ${reviewUrl}\n`;
  }

  msg +=
    '--------------------------------\n' +
    'กรุณาเข้าสู่ระบบ e-Work Permit เพื่อตรวจสอบและพิจารณาคำขอ\n' +
    `🔗 ${baseUrl}/`;

  if (sendLine) await sendLineTextMessage(msg.trim());
  if (sendTeams) {
    await sendTeamsMessage({
      title: `⏰ แจ้งเตือนคำขอค้าง (${pendingReminderTime} น.) — รอ จป. ตรวจสอบ ${pendingRequests.length} รายการ`,
      text: msg.trim(),
      accentColor: 'Warning',
      actionUrl: `${baseUrl}/`,
      actionTitle: '🔗 เปิดระบบ E-Permit เพื่อตรวจสอบ'
    });
  }
  if (sendEmailFlag) {
    await sendSafetyNotificationEmail(
      `[แจ้งเตือนคำขอค้าง ${pendingReminderTime} น.] รอ จป. ตรวจสอบ ${pendingRequests.length} รายการ (${displayDate})`,
      emailMsg.trim()
    );
  }

  if (!isManualTest) {
    try {
      await cacheRef.set({ [reminderKey]: new Date().toISOString() }, { merge: true });
    } catch (_e) {}
  }

  return {
    success: true,
    count: pendingRequests.length,
    targetDate: targetDateStr,
    notified: true,
    refs: pendingRequests.map((p) => p.ref)
  };
}

async function testPendingRequestsReminder(targetDateStr, ctx) {
  return await checkAndNotifyPendingWorkPermits(targetDateStr, true, ctx);
}

/**
 * สรุปคำขอที่ได้รับอนุญาตเข้าทำงานวันพรุ่งนี้ (รันอัตโนมัติเวลา 16:00 น. ICT / 09:00 UTC)
 */
async function checkAndNotifyTomorrowApprovedPermits(specificDateStr, isManualTest, ctx) {
  const [sendLine, sendEmailFlag, sendTeams] = await Promise.all([
    isLineNotifyEnabled('tomorrowApprovedSummary'),
    isEmailNotifyEnabled('tomorrowApprovedSummary'),
    isTeamsNotifyEnabled('tomorrowApprovedSummary')
  ]);
  if (!sendLine && !sendEmailFlag && !sendTeams) {
    return {
      success: true,
      count: 0,
      targetDate: specificDateStr || '',
      notified: false,
      disabled: true,
      message: 'ปิดการแจ้งเตือนสรุปคำขอวันพรุ่งนี้ทั้ง LINE, อีเมล และ Microsoft Teams ไว้'
    };
  }

  const now = new Date();
  const tomorrow = addDays(now, 1);
  const targetDateStr = specificDateStr
    ? String(specificDateStr).trim()
    : formatDateBangkok(tomorrow, 'yyyy-MM-dd');
  const todayStr = formatDateBangkok(now, 'yyyy-MM-dd');

  const db = getDb();
  const cacheRef = db.collection(COLLECTIONS.APP_SETTINGS).doc('runtime_cache');
  const reminderKey = 'daily_approved_' + todayStr;

  if (!isManualTest) {
    const cacheSnap = await cacheRef.get();
    if (cacheSnap.exists && (cacheSnap.data() || {})[reminderKey]) {
      return { success: true, count: 0, targetDate: targetDateStr, notified: false, alreadySentToday: true };
    }
  }

  const allDocs = await fetchAllRequestsOrdered();
  if (!allDocs.length) {
    return { success: true, count: 0, targetDate: targetDateStr, message: 'ไม่มีข้อมูลคำขอในระบบ' };
  }

  const approvedRequests = [];
  for (const doc of allDocs) {
    const ref = String(doc.ref || '').trim();
    if (!ref) continue;
    const status = String(doc.status || '').trim();
    if (status !== 'อนุมัติเข้าทำงาน' && status !== 'อนุญาตเข้าทำงาน') continue;

    const rowStartDateStr = normalizeDateStr(doc.workDate);
    const rowEndDateStr = normalizeDateStr(doc.workEndDate) || rowStartDateStr;
    if (!rowStartDateStr) continue;
    if (targetDateStr < rowStartDateStr || targetDateStr > rowEndDateStr) continue;

    approvedRequests.push({
      ref,
      contractor: String(doc.contractor || '-').trim()
    });
  }

  if (approvedRequests.length === 0) {
    return {
      success: true,
      count: 0,
      targetDate: targetDateStr,
      notified: false,
      message: 'ไม่มีคำขอที่ได้รับการอนุญาตเข้าทำงานในวันพรุ่งนี้ (ไม่ต้องแจ้งเตือน)'
    };
  }

  const baseUrl = (ctx && ctx.baseUrl) || resolveBaseUrl(ctx && ctx.req);
  const secUrl = getSecurityUrl(baseUrl);

  let msg = '📋 [สรุปคำขอที่ได้รับอนุญาตเข้าทำงานวันพรุ่งนี้]\n';
  for (let k = 0; k < approvedRequests.length; k++) {
    msg += `${k + 1}. ${approvedRequests[k].ref}, ${approvedRequests[k].contractor}\n`;
  }
  msg += `\nอย่าลืมแจ้งรปภ.\n${secUrl}`;

  if (sendLine) await sendLineTextMessage(msg.trim());
  if (sendTeams) {
    await sendTeamsMessage({
      title: `📋 สรุปคำขอที่ได้รับอนุญาตเข้าทำงานวันพรุ่งนี้ (${approvedRequests.length} รายการ)`,
      text: msg.trim(),
      accentColor: 'Good',
      actionUrl: secUrl,
      actionTitle: '👮‍♂️ เปิดหน้าตรวจสอบสำหรับ รปภ.'
    });
  }
  if (sendEmailFlag) {
    await sendSafetyNotificationEmail(
      `[สรุปคำขอวันพรุ่งนี้ (แจ้ง รปภ.) 16:00 น.] อนุมัติแล้ว ${approvedRequests.length} รายการ`,
      msg.trim()
    );
  }

  if (!isManualTest) {
    try {
      await cacheRef.set({ [reminderKey]: new Date().toISOString() }, { merge: true });
    } catch (_e) {}
  }

  return {
    success: true,
    count: approvedRequests.length,
    targetDate: targetDateStr,
    notified: true,
    refs: approvedRequests.map((p) => p.ref)
  };
}

async function testTomorrowApprovedReminder(targetDateStr, ctx) {
  return await checkAndNotifyTomorrowApprovedPermits(targetDateStr, true, ctx);
}

async function sendContractorSystemInfoEmail(rawEmails, customSubject, customBody, ctx) {
  try {
    if (!rawEmails || typeof rawEmails !== 'string') {
      return { success: false, error: 'กรุณาระบุอีเมลผู้รับเหมา' };
    }
    const emailList = rawEmails
      .split(/[,;\s]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    const validEmails = [];
    emailList.forEach((email) => {
      if (emailRegex.test(email) && !validEmails.includes(email)) {
        validEmails.push(email);
      }
    });
    if (validEmails.length === 0) {
      return { success: false, error: 'ไม่พบที่อยู่อีเมลที่ถูกต้องในการจัดส่ง' };
    }

    const baseUrl = (ctx && ctx.baseUrl) || resolveBaseUrl(ctx && ctx.req);
    const defaultSubject = 'แจ้งช่องทางการขออนุญาตเข้าทำงานสำหรับผู้รับเหมาผ่านระบบออนไลน์ (e-Work Permit)';
    const defaultBody =
      'เรียน ผู้รับเหมาทุกท่าน\n\n' +
      'บริษัท โทโฮกุ โซลูชั่นส์ จำกัด ขอแจ้งให้ทราบว่า ทางบริษัทฯ ได้นำระบบการขออนุญาตเข้าทำงานสำหรับผู้รับเหมาผ่านระบบออนไลน์ (e-Work Permit) มาใช้งาน เพื่อเพิ่มความสะดวก รวดเร็ว และลดขั้นตอนด้านเอกสาร\n\n' +
      'ดังนั้น ขอความร่วมมือผู้รับเหมาทุกท่านดำเนินการยื่นขออนุญาตเข้าทำงาน รวมถึงดาวน์โหลดเอกสารที่เกี่ยวข้องผ่านระบบออนไลน์ได้ที่เว็บไซต์ด้านล่างนี้:\n' +
      `${baseUrl}/\n\n` +
      'หากมีข้อสงสัยเกี่ยวกับขั้นตอนการใช้งานระบบ หรือพบปัญหาในการเข้าระบบ สามารถติดต่อสอบถามได้ที่แผนกความปลอดภัย (Safety Unit) \n\n' +
      'ขอขอบคุณในความร่วมมือเป็นอย่างยิ่ง\n' +
      '________________________________________\n' +
      'อีเมลแจ้งอัตโนมัติโดยระบบ ห้ามตอบกลับอีเมลฉบับนี้ หากต้องการติดต่อเจ้าหน้าที่ความปลอดภัย โทร 035-330-990 (ต่อ 136 หน่วยงานความปลอดภัย) หรืออีเมล: jirawan.wongbuddee@tohokusolutions.com, sakulrat.kham-in@tohokusolutions.com';

    const subject =
      customSubject && typeof customSubject === 'string' && customSubject.trim()
        ? customSubject.trim()
        : defaultSubject;
    const body =
      customBody && typeof customBody === 'string' && customBody.trim()
        ? customBody.trim()
        : defaultBody;

    let formattedHtml = body
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;')
      .replace(
        /(https?:\/\/[^\s<]+)/g,
        '<a href="$1" target="_blank" style="color:#0284c7; text-decoration:underline; font-weight:600;">$1</a>'
      )
      .replace(
        /([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/g,
        '<a href="mailto:$1" style="color:#0284c7; text-decoration:underline;">$1</a>'
      )
      .replace(/\n/g, '<br>');

    const urlMatch = body.match(/https?:\/\/[^\s<]+/);
    const ctaHref = urlMatch ? urlMatch[0] : `${baseUrl}/`;
    const ctaButtonHtml =
      '<div style="text-align:center; margin:22px 0;">' +
      `<a href="${ctaHref}" target="_blank" style="display:inline-block; background:linear-gradient(135deg, #0284c7, #2563eb); color:#ffffff; font-weight:700; text-decoration:none; padding:13px 26px; border-radius:8px; font-size:15px; box-shadow:0 4px 10px rgba(37,99,235,0.25);">🔗 เข้าสู่ระบบ e-Work Permit</a>` +
      '</div>';

    const htmlBody =
      '<div style="font-family:\'Sarabun\', -apple-system, BlinkMacSystemFont, \'Segoe UI\', Roboto, Helvetica, Arial, sans-serif; max-width:620px; margin:0 auto; background-color:#ffffff; border:1px solid #e2e8f0; border-radius:12px; overflow:hidden; box-shadow:0 4px 12px rgba(0,0,0,0.06);">' +
      '<div style="background:linear-gradient(135deg, #0284c7, #1e40af); padding:24px 20px; text-align:center; color:#ffffff;">' +
      '<h2 style="margin:0 0 6px 0; font-size:20px; font-weight:700; letter-spacing:0.3px;">บริษัท โทโฮกุ โซลูชั่นส์ จำกัด</h2>' +
      '<div style="font-size:14px; opacity:0.95;">ระบบขออนุญาตเข้าทำงานออนไลน์ (e-Work Permit)</div>' +
      '</div>' +
      '<div style="padding:26px 22px; color:#334155; font-size:15px; line-height:1.75;">' +
      `<div>${formattedHtml}</div>` +
      ctaButtonHtml +
      '</div></div>';

    let sentCount = 0;
    const errors = [];
    for (const recipient of validEmails) {
      try {
        const sent = await sendEmail({ to: recipient, subject, text: body, html: htmlBody });
        if (!sent) throw new Error('ยังไม่ได้ตั้งค่า SMTP_USER / SMTP_PASS');
        sentCount++;
      } catch (e) {
        errors.push(`${recipient}: ${e.message}`);
      }
    }

    if (sentCount === 0 && errors.length > 0) {
      return { success: false, error: 'ส่งอีเมลไม่สำเร็จ: ' + errors.join(', ') };
    }

    let msg = 'ส่งอีเมลแจ้งข้อมูลระบบเรียบร้อยแล้ว ' + sentCount + ' รายการ';
    if (errors.length > 0) msg += ' (ไม่สำเร็จ ' + errors.length + ' รายการ)';

    return { success: true, sentCount, message: msg, failedRecipients: errors };
  } catch (err) {
    return { success: false, error: 'เกิดข้อผิดพลาดในการส่งอีเมล: ' + err.message };
  }
}

module.exports = {
  normalizeReminderTimeStr,
  timeStrToMinutes,
  getPendingReminderTime,
  savePendingReminderTime,
  getSafetyLineDashboardData,
  saveEmailNotificationSettings,
  saveSafetyNotifyEmails,
  saveLineNotificationSettings,
  saveTeamsNotificationSettings,
  saveTeamsWebhookUrl,
  testTeamsNotification,
  checkAndNotifyPendingWorkPermits,
  testPendingRequestsReminder,
  checkAndNotifyTomorrowApprovedPermits,
  testTomorrowApprovedReminder,
  sendContractorSystemInfoEmail
};

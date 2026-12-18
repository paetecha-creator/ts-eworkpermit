'use strict';

const { getDb, COLLECTIONS } = require('../firebase');
const { cleanPhone, cleanPassword, formatDateTimeDisplay } = require('../utils');
const { isAdminAccount, getAllAccounts } = require('./auth');
const { getHomeNoticeSettings, getFooterContactSettings } = require('./bootstrap');

async function getAdminDashboardData(adminUser) {
  try {
    const userKey =
      typeof adminUser === 'object' && adminUser ? adminUser.username || adminUser.phone : adminUser;
    if (!(await isAdminAccount(userKey))) {
      return {
        success: false,
        error: 'ปฏิเสธการเข้าถึง: บัญชีนี้ไม่มีสิทธิ์ผู้ดูแลระบบ (อนุญาตเฉพาะบัญชี Role = "Admin")'
      };
    }

    const db = getDb();
    const [logSnap, allAccounts, homeNotice, footerContact] = await Promise.all([
      db.collection(COLLECTIONS.LOGIN_LOGS).orderBy('createdAtMs', 'desc').limit(1000).get(),
      getAllAccounts(),
      getHomeNoticeSettings(),
      getFooterContactSettings()
    ]);

    const loginLogs = [];
    logSnap.forEach((doc) => {
      const r = doc.data() || {};
      if (!r.timestamp && !r.user) return;
      loginLogs.push({
        timestamp: formatDateTimeDisplay(r.timestamp || ''),
        user: String(r.user || '').trim(),
        role: String(r.role || '').trim(),
        contact: String(r.contact || '').trim(),
        company: String(r.company || '').trim(),
        status: String(r.status || '').trim()
      });
    });

    const accounts = allAccounts
      .filter((a) => a && a.user)
      .map((a) => {
        const rawUser = String(a.user || '').trim();
        const rawPass = cleanPassword(a.password);
        let finalPass = rawPass;
        if (
          /^[1-9]\d{8}$/.test(rawPass) &&
          (cleanPhone(rawUser) === '0' + rawPass || rawUser.replace(/^0+/, '') === rawPass)
        ) {
          finalPass = '0' + rawPass;
        }
        return {
          user: cleanPhone(rawUser) || rawUser,
          password: finalPass,
          role: String(a.role || '').trim(),
          company: String(a.company || '').trim(),
          contact: String(a.contact || '').trim(),
          phone: cleanPhone(a.phone) || String(a.phone || '').trim(),
          email: String(a.email || '').trim()
        };
      });

    return {
      success: true,
      loginLogs,
      accounts,
      homeNotice,
      footerContact
    };
  } catch (err) {
    return {
      success: false,
      error: 'เกิดข้อผิดพลาดในการโหลดข้อมูลผู้ดูแลระบบ: ' + err.message
    };
  }
}

module.exports = {
  getAdminDashboardData
};

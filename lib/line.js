'use strict';

const { CONFIG, DEFAULT_LINE_NOTIFY_SETTINGS } = require('./config');
const { getDb, COLLECTIONS } = require('./firebase');

async function getLineNotificationSettings() {
  const result = { ...DEFAULT_LINE_NOTIFY_SETTINGS };
  try {
    const db = getDb();
    const doc = await db.collection(COLLECTIONS.APP_SETTINGS).doc('line_notify').get();
    if (doc.exists) {
      const data = doc.data() || {};
      const legacyNewOrEdit = typeof data.newOrEditRequest === 'boolean' ? data.newOrEditRequest : undefined;
      for (const k of Object.keys(DEFAULT_LINE_NOTIFY_SETTINGS)) {
        if (typeof data[k] === 'boolean') {
          result[k] = data[k];
        } else if ((k === 'newRequest' || k === 'editRequest') && typeof legacyNewOrEdit === 'boolean') {
          result[k] = legacyNewOrEdit;
        }
      }
    }
  } catch (e) {
    console.warn('getLineNotificationSettings error:', e.message);
  }
  return result;
}

async function isLineNotifyEnabled(topicKey) {
  const settings = await getLineNotificationSettings();
  return settings[topicKey] !== false;
}

async function getLineQuotaStatus() {
  const token = process.env.LINE_CHANNEL_ACCESS_TOKEN || CONFIG.LINE_CHANNEL_ACCESS_TOKEN;
  if (!token) {
    return { success: false, error: 'ยังไม่ได้ตั้งค่า LINE_CHANNEL_ACCESS_TOKEN' };
  }
  try {
    const headers = { Authorization: 'Bearer ' + token };
    const [qRes, cRes] = await Promise.all([
      fetch('https://api.line.me/v2/bot/message/quota', { method: 'GET', headers }),
      fetch('https://api.line.me/v2/bot/message/quota/consumption', { method: 'GET', headers })
    ]);

    if (!qRes.ok || !cRes.ok) {
      return {
        success: false,
        error: `LINE API ตอบกลับ HTTP ${qRes.status}/${cRes.status}`
      };
    }

    const qJson = (await qRes.json()) || {};
    const cJson = (await cRes.json()) || {};
    const used = Number(cJson.totalUsage || 0);
    const type = String(qJson.type || 'limited');
    if (type === 'limited') {
      const limit = Number(qJson.value || 300);
      const remaining = Math.max(0, limit - used);
      return { success: true, type, limit, used, remaining };
    }
    return { success: true, type, limit: null, used, remaining: null };
  } catch (err) {
    return { success: false, error: err.message };
  }
}

async function sendLineTextMessage(text) {
  const token = process.env.LINE_CHANNEL_ACCESS_TOKEN || CONFIG.LINE_CHANNEL_ACCESS_TOKEN;
  const groupId = process.env.LINE_GROUP_ID || CONFIG.LINE_GROUP_ID;
  if (!token || !groupId || !text) return;

  try {
    const res = await fetch('https://api.line.me/v2/bot/message/push', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + token
      },
      body: JSON.stringify({
        to: groupId,
        messages: [{ type: 'text', text }]
      })
    });
    if (!res.ok) {
      const body = await res.text();
      console.error(`Line Push Error (${res.status}): ${body}`);
    }
  } catch (err) {
    console.error('ส่งข้อความ Line ไม่สำเร็จ:', err.message);
  }
}

module.exports = {
  getLineNotificationSettings,
  isLineNotifyEnabled,
  getLineQuotaStatus,
  sendLineTextMessage
};

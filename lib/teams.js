'use strict';

const { DEFAULT_TEAMS_NOTIFY_SETTINGS } = require('./config');
const { getDb, COLLECTIONS } = require('./firebase');

/**
 * ตรวจสอบความถูกต้องของ Microsoft Teams Workflow / Incoming Webhook URL
 * อนุญาตเฉพาะ HTTPS เพื่อป้องกัน SSRF (และอนุญาตค่าว่างเมื่อต้องการล้าง/ปิดการเชื่อมต่อ)
 */
function validateTeamsWebhookUrl(rawUrl) {
  const s = String(rawUrl || '').trim();
  if (!s) return { valid: true, url: '' };
  try {
    const parsed = new URL(s);
    if (parsed.protocol !== 'https:') {
      return { valid: false, error: 'Webhook URL ต้องขึ้นต้นด้วย https:// เท่านั้น' };
    }
    const host = (parsed.hostname || '').toLowerCase();
    if (
      !host ||
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
    ) {
      return { valid: false, error: 'ไม่อนุญาตให้ใช้ Webhook URL ที่ชี้ไปยังเครือข่ายภายใน' };
    }
    return { valid: true, url: s };
  } catch (_e) {
    return { valid: false, error: 'รูปแบบ Webhook URL ไม่ถูกต้อง กรุณาคัดลอก URL เต็มจาก Microsoft Teams Workflows' };
  }
}

function maskWebhookUrl(url) {
  const s = String(url || '').trim();
  if (!s) return '';
  try {
    const u = new URL(s);
    const tail = s.length > 14 ? s.slice(-8) : '';
    return `${u.origin}/...${tail}`;
  } catch (_e) {
    return s.slice(0, 20) + '...';
  }
}

async function getTeamsConfigDoc() {
  try {
    const db = getDb();
    const doc = await db.collection(COLLECTIONS.APP_SETTINGS).doc('teams_notify').get();
    if (doc.exists) return doc.data() || {};
  } catch (e) {
    console.warn('getTeamsConfigDoc error:', e.message);
  }
  return {};
}

async function getTeamsNotificationSettings() {
  const result = { ...DEFAULT_TEAMS_NOTIFY_SETTINGS };
  const data = await getTeamsConfigDoc();
  for (const k of Object.keys(DEFAULT_TEAMS_NOTIFY_SETTINGS)) {
    if (typeof data[k] === 'boolean') {
      result[k] = data[k];
    }
  }
  return result;
}

async function getTeamsWebhookUrl() {
  const data = await getTeamsConfigDoc();
  const dbUrl = String(data.webhookUrl || '').trim();
  if (dbUrl) return dbUrl;
  return String(process.env.TEAMS_WEBHOOK_URL || '').trim();
}

async function getTeamsStatus() {
  try {
    const data = await getTeamsConfigDoc();
    const dbUrl = String(data.webhookUrl || '').trim();
    const envUrl = String(process.env.TEAMS_WEBHOOK_URL || '').trim();
    const activeUrl = dbUrl || envUrl;
    const source = dbUrl ? 'firestore' : envUrl ? 'env' : 'none';
    return {
      success: true,
      configured: !!activeUrl,
      source,
      maskedUrl: maskWebhookUrl(activeUrl)
    };
  } catch (err) {
    return { success: false, configured: false, source: 'none', error: err.message };
  }
}

async function isTeamsNotifyEnabled(topicKey) {
  const [url, settings] = await Promise.all([getTeamsWebhookUrl(), getTeamsNotificationSettings()]);
  if (!url) return false;
  return settings[topicKey] !== false;
}

/**
 * สร้าง Adaptive Card v1.4 มาตรฐานสำหรับ Microsoft Teams Workflows
 * ("Post to a chat when a webhook request is received" / Channel Workflows / Incoming Webhooks)
 */
function buildTeamsAdaptiveCardPayload(input) {
  const opts = typeof input === 'string' ? { text: input } : input || {};
  const title = String(opts.title || '').trim();
  const rawText = String(opts.text || '').trim();
  const mdText = rawText.replace(/\r?\n/g, '  \n');
  const accentColor = String(opts.accentColor || 'Accent').trim();
  const actionUrl = String(opts.actionUrl || '').trim();
  const actionTitle = String(opts.actionTitle || '🔗 เปิดระบบ E-Permit').trim();

  const body = [];
  if (title) {
    body.push({
      type: 'TextBlock',
      text: title,
      weight: 'Bolder',
      size: 'Medium',
      wrap: true,
      color: accentColor
    });
  }
  if (mdText) {
    body.push({
      type: 'TextBlock',
      text: mdText,
      wrap: true,
      spacing: title ? 'Small' : 'None'
    });
  }

  const card = {
    $schema: 'http://adaptivecards.io/schemas/adaptive-card.json',
    type: 'AdaptiveCard',
    version: '1.4',
    body
  };

  if (actionUrl && /^https?:\/\//i.test(actionUrl)) {
    card.actions = [
      {
        type: 'Action.OpenUrl',
        title: actionTitle,
        url: actionUrl
      }
    ];
  }

  return {
    type: 'message',
    attachments: [
      {
        contentType: 'application/vnd.microsoft.card.adaptive',
        contentUrl: null,
        content: card
      }
    ]
  };
}

async function sendTeamsMessage(input, overrideWebhookUrl) {
  const url = String(overrideWebhookUrl || (await getTeamsWebhookUrl()) || '').trim();
  if (!url) {
    return { success: false, skipped: true, error: 'ยังไม่ได้ตั้งค่า Microsoft Teams Webhook URL' };
  }
  const check = validateTeamsWebhookUrl(url);
  if (!check.valid) {
    console.error('Teams Webhook URL invalid:', check.error);
    return { success: false, error: check.error };
  }

  const payload = buildTeamsAdaptiveCardPayload(input);
  try {
    const res = await fetch(check.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(payload)
    });
    if (!res.ok) {
      const respText = await res.text();
      console.error(`Teams Webhook Error (${res.status}): ${respText.slice(0, 240)}`);
      return {
        success: false,
        status: res.status,
        error: `Microsoft Teams ตอบกลับ HTTP ${res.status}: ${respText.slice(0, 160)}`
      };
    }
    return { success: true, status: res.status };
  } catch (err) {
    console.error('ส่งข้อความ Microsoft Teams ไม่สำเร็จ:', err.message);
    return { success: false, error: err.message };
  }
}

module.exports = {
  validateTeamsWebhookUrl,
  maskWebhookUrl,
  getTeamsNotificationSettings,
  getTeamsWebhookUrl,
  getTeamsStatus,
  isTeamsNotifyEnabled,
  buildTeamsAdaptiveCardPayload,
  sendTeamsMessage
};

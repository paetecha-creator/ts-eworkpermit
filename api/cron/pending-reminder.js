'use strict';

require('dotenv').config();

const { resolveBaseUrl } = require('../../lib/config');
const { checkAndNotifyPendingWorkPermits } = require('../../lib/services/notifications');

/**
 * Cron Job: แจ้งเตือนคำขอเข้าทำงานวันพรุ่งนี้ที่ยังรอ จป. ตรวจสอบ
 * รองรับเวลาที่ตั้งค่าได้ในหน้า Admin (ค่าเริ่มต้น 12:00 น. เวลาประเทศไทย)
 * - Vercel Cron ปกติยิงตาม vercel.json (05:00 UTC = 12:00 ICT)
 * - หากตั้งเวลาอื่น สามารถให้ Cron ภายนอก (เช่น cron-job.org ทุก 15-30 นาที) ยิงมาที่ endpoint นี้ได้ทันที
 */
module.exports = async function handler(req, res) {
  if (process.env.CRON_SECRET) {
    const authHeader = req.headers.authorization || '';
    const querySecret = (req.query && req.query.secret) || '';
    if (authHeader !== `Bearer ${process.env.CRON_SECRET}` && querySecret !== process.env.CRON_SECRET) {
      res.status(401).json({ ok: false, error: 'Unauthorized' });
      return;
    }
  }

  try {
    const forceSchedule = Boolean(req.query && (req.query.force === '1' || req.query.force === 'true'));
    const result = await checkAndNotifyPendingWorkPermits(null, false, {
      req,
      baseUrl: resolveBaseUrl(req),
      isCron: true,
      forceSchedule
    });
    res.status(200).json({ ok: true, result });
  } catch (err) {
    console.error('[Cron pending-reminder error]', err);
    res.status(500).json({ ok: false, error: err.message });
  }
};

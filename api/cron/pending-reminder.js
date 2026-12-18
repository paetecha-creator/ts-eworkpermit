'use strict';

require('dotenv').config();

const { resolveBaseUrl } = require('../../lib/config');
const { checkAndNotifyPendingWorkPermits } = require('../../lib/services/notifications');

/**
 * Vercel Cron Job: รันทุกวันเวลา 05:00 UTC (= 12:00 น. เวลาประเทศไทย)
 * แจ้งเตือนคำขอเข้าทำงานวันพรุ่งนี้ที่ยังรอ จป. ตรวจสอบ
 */
module.exports = async function handler(req, res) {
  if (process.env.CRON_SECRET) {
    const authHeader = req.headers.authorization || '';
    if (authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
      res.status(401).json({ ok: false, error: 'Unauthorized' });
      return;
    }
  }

  try {
    const result = await checkAndNotifyPendingWorkPermits(null, false, {
      req,
      baseUrl: resolveBaseUrl(req)
    });
    res.status(200).json({ ok: true, result });
  } catch (err) {
    console.error('[Cron pending-reminder error]', err);
    res.status(500).json({ ok: false, error: err.message });
  }
};

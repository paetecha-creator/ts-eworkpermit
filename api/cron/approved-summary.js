'use strict';

require('dotenv').config();

const { resolveBaseUrl } = require('../../lib/config');
const { checkAndNotifyTomorrowApprovedPermits } = require('../../lib/services/notifications');

/**
 * Vercel Cron Job: รันทุกวันเวลา 09:00 UTC (= 16:00 น. เวลาประเทศไทย)
 * สรุปรายการคำขอที่ได้รับอนุญาตเข้าทำงานวันพรุ่งนี้ (แจ้ง รปภ.)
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
    const result = await checkAndNotifyTomorrowApprovedPermits(null, false, {
      req,
      baseUrl: resolveBaseUrl(req)
    });
    res.status(200).json({ ok: true, result });
  } catch (err) {
    console.error('[Cron approved-summary error]', err);
    res.status(500).json({ ok: false, error: err.message });
  }
};

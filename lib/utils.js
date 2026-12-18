'use strict';

const { CONFIG } = require('./config');

/**
 * ฟังก์ชันช่วยจัดการวันที่ (อิงเวลา Asia/Bangkok / UTC+7), เบอร์โทร, รหัสผ่าน, และชื่อผู้ปฏิบัติงาน
 */

const BANGKOK_PARTS_FMT = new Intl.DateTimeFormat('en-GB', {
  timeZone: CONFIG.TIMEZONE || 'Asia/Bangkok',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false
});

function getBangkokParts(dateInput) {
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput || Date.now());
  if (isNaN(d.getTime())) return null;
  const parts = {};
  for (const p of BANGKOK_PARTS_FMT.formatToParts(d)) {
    parts[p.type] = p.value;
  }
  let yearNum = parseInt(parts.year, 10);
  if (yearNum > 2400) yearNum -= 543;
  const hour = parts.hour === '24' ? '00' : parts.hour;
  return {
    yyyy: String(yearNum).padStart(4, '0'),
    yy: String(yearNum).slice(-2),
    MM: parts.month,
    dd: parts.day,
    HH: hour,
    mm: parts.minute,
    ss: parts.second
  };
}

function formatDateBangkok(dateInput, pattern) {
  const p = getBangkokParts(dateInput || new Date());
  if (!p) return '';
  return pattern
    .replace(/yyyy/g, p.yyyy)
    .replace(/yy/g, p.yy)
    .replace(/MM/g, p.MM)
    .replace(/dd/g, p.dd)
    .replace(/HH/g, p.HH)
    .replace(/mm/g, p.mm)
    .replace(/ss/g, p.ss);
}

function addDays(date, n) {
  const d = new Date(date.getTime());
  d.setUTCDate(d.getUTCDate() + n);
  return d;
}

function formatBytes(bytes) {
  const num = Number(bytes || 0);
  if (!num || num === 0) return '0 Bytes';
  const k = 1024;
  const sizes = ['Bytes', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(num) / Math.log(k));
  return parseFloat((num / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
}

function cleanPassword(val) {
  if (val === null || val === undefined) return '';
  return String(val).trim().replace(/^'/, '');
}

function cleanPhone(val) {
  if (val === null || val === undefined) return '';
  let s = String(val).trim().replace(/^'/, '').replace(/[-\s]/g, '');
  if (/^[1-9]\d{8}$/.test(s)) {
    s = '0' + s;
  }
  return s;
}

function cleanWorkerName(val) {
  if (!val) return '';
  let s = String(val).trim();
  const prefixRegex = /^(นาย|นางสาว|นาง|น\.ส\.|นส\.|ด\.ช\.|ด\.ญ\.|mr\.|mrs\.|ms\.|miss|mr|mrs|ms)\s*[\.\s]*/gi;
  while (prefixRegex.test(s)) {
    s = s.replace(prefixRegex, '').trim();
  }
  s = s.replace(/[\.\,\-\_\:\;\/\\\|]+/g, ' ');
  s = s.replace(/\s+/g, ' ').trim();
  s = s.replace(/^[\.\,\-\_\:\;\/\\\|\*\#\@\!\?\(\)\[\]\{\}\+\=]+/g, '').trim();
  s = s.replace(/[\.\,\-\_\:\;\/\\\|\*\#\@\!\?\(\)\[\]\{\}\+\=]+$/g, '').trim();
  s = s.replace(/\s+/g, ' ').trim();
  return s;
}

function getWorkerComparisonKey(val) {
  const norm = cleanWorkerName(val);
  return norm.toLowerCase().replace(/[\s\.\,\-_]/g, '');
}

function normalizeDateStr(val) {
  if (!val) return '';
  if (val instanceof Date) {
    if (isNaN(val.getTime())) return '';
    return formatDateBangkok(val, 'yyyy-MM-dd');
  }
  const s = String(val).trim();
  if (!s) return '';
  const m = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (m) {
    let y = parseInt(m[1], 10);
    if (y > 2400) y -= 543;
    const mo = ('0' + m[2]).slice(-2);
    const d = ('0' + m[3]).slice(-2);
    return `${y}-${mo}-${d}`;
  }
  const m2 = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/);
  if (m2) {
    let y = parseInt(m2[3], 10);
    if (y > 2400) y -= 543;
    const d = ('0' + m2[1]).slice(-2);
    const mo = ('0' + m2[2]).slice(-2);
    return `${y}-${mo}-${d}`;
  }
  return s;
}

function formatDateDisplayDMY(val) {
  if (!val) return '';
  if (val instanceof Date) {
    return formatDateDisplayDMY(normalizeDateStr(val));
  }
  const str = String(val).trim();
  if (!str) return '';
  return str.replace(/(^|[^\d])(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?=[^\d]|$)/g, (match, prefix, yStr, mStr, dStr) => {
    let y = parseInt(yStr, 10);
    const m = parseInt(mStr, 10);
    const d = parseInt(dStr, 10);
    if (m < 1 || m > 12 || d < 1 || d > 31) return match;
    if (y > 2400) y -= 543;
    return prefix + ('0' + d).slice(-2) + '-' + ('0' + m).slice(-2) + '-' + y;
  });
}

function formatDateRangeDMY(startVal, endVal) {
  const s = formatDateDisplayDMY(startVal);
  const e = formatDateDisplayDMY(endVal);
  if (s && e && e !== s) return `${s} ถึง ${e}`;
  return s || e || '';
}

function formatDateTimeDisplay(val) {
  if (!val) return '';
  if (val instanceof Date) {
    return formatDateBangkok(val, 'dd-MM-yyyy HH:mm:ss');
  }
  return formatDateDisplayDMY(val);
}

function formatDateOnly(val) {
  if (!val) return '';
  if (val instanceof Date) {
    return formatDateBangkok(val, 'yyyy-MM-dd');
  }
  return String(val).trim().split('T')[0];
}

function parseTrainingDate(val) {
  if (!val) return null;
  if (val instanceof Date) {
    return isNaN(val.getTime()) ? null : val;
  }
  const s = String(val).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) {
    const p = s.split('T')[0].split('-');
    let y = parseInt(p[0], 10);
    if (y > 2400) y -= 543;
    return new Date(Date.UTC(y, parseInt(p[1], 10) - 1, parseInt(p[2], 10), 12, 0, 0));
  }
  if (/^\d{1,2}\/\d{1,2}\/\d{4}/.test(s)) {
    const p = s.split('/');
    const d1 = parseInt(p[0], 10);
    const m1 = parseInt(p[1], 10);
    let y1 = parseInt(p[2], 10);
    if (y1 > 2400) y1 -= 543;
    if (d1 > 12) {
      return new Date(Date.UTC(y1, m1 - 1, d1, 12, 0, 0));
    }
    return new Date(Date.UTC(y1, d1 - 1, m1, 12, 0, 0));
  }
  if (/^\d{1,2}-\d{1,2}-\d{4}/.test(s)) {
    const p = s.split('-');
    const d1 = parseInt(p[0], 10);
    const m1 = parseInt(p[1], 10);
    let y1 = parseInt(p[2], 10);
    if (y1 > 2400) y1 -= 543;
    return new Date(Date.UTC(y1, m1 - 1, d1, 12, 0, 0));
  }
  const parsed = new Date(s);
  return isNaN(parsed.getTime()) ? null : parsed;
}

function checkQuizExpiry(val, todayStrOverride) {
  const d = parseTrainingDate(val);
  if (!d) {
    return { isExpired: false, expiryDateStr: '', trainingDateStr: formatDateOnly(val) };
  }
  const trainingDateStr = formatDateBangkok(d, 'yyyy-MM-dd');
  const exp = new Date(d.getTime());
  exp.setUTCFullYear(exp.getUTCFullYear() + 1);
  const expiryDateStr = formatDateBangkok(exp, 'yyyy-MM-dd');
  const nowStr = todayStrOverride || formatDateBangkok(new Date(), 'yyyy-MM-dd');
  const isExpired = nowStr > expiryDateStr;

  return {
    isExpired,
    expiryDateStr,
    trainingDateStr
  };
}

function normalizeEmailList(emailsInput) {
  const rawList = Array.isArray(emailsInput)
    ? emailsInput
    : String(emailsInput || '').split(/[\n,;]+/);
  const cleaned = [];
  const seen = {};
  const emailRe = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  for (let i = 0; i < rawList.length; i++) {
    const item = String(rawList[i] || '').trim();
    if (!item) continue;
    if (!emailRe.test(item)) {
      throw new Error('รูปแบบอีเมลไม่ถูกต้อง: ' + item);
    }
    const lower = item.toLowerCase();
    if (!seen[lower]) {
      seen[lower] = true;
      cleaned.push(item);
    }
  }
  return cleaned;
}

function parseRequestSeqNum(ref) {
  const s = String(ref || '').trim().toUpperCase();
  const m = s.match(/^WP\d{6}-(\d+)$/);
  return m ? (parseInt(m[1], 10) || 0) : 0;
}

function formatRequestRefCode(dateObj, seqNum) {
  const prefix = 'WP' + formatDateBangkok(dateObj || new Date(), 'yyMMdd') + '-';
  const seqStr = seqNum < 1000 ? ('000' + seqNum).slice(-3) : String(seqNum);
  return prefix + seqStr;
}

module.exports = {
  formatDateBangkok,
  addDays,
  formatBytes,
  cleanPassword,
  cleanPhone,
  cleanWorkerName,
  getWorkerComparisonKey,
  normalizeDateStr,
  formatDateDisplayDMY,
  formatDateRangeDMY,
  formatDateTimeDisplay,
  formatDateOnly,
  parseTrainingDate,
  checkQuizExpiry,
  normalizeEmailList,
  parseRequestSeqNum,
  formatRequestRefCode
};

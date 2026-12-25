'use strict';

/**
 * ค่าตั้งต้นและแค็ตตาล็อกเอกสารของระบบ e-Work Permit
 * เทียบเท่า CONFIG, DOCS, WORK_TYPES ใน รหัส.js เดิม
 */

const CONFIG = {
  COMPANY: 'บริษัท โทโฮกุ โซลูชั่นส์ จำกัด',
  SYSTEM_TITLE: 'ขออนุญาตเข้าทำงานในพื้นที่บริษัท (ผู้รับเหมา)',
  JOB_TITLE: 'ขออนุญาตเข้าทำงานในพื้นที่บริษัท (ผู้รับเหมา)',
  DOC_FOLDER_ID: process.env.GOOGLE_DOC_FOLDER_ID || '18QEZfDavEA81ZLfbwjJMu8SCBKZLs44Z',
  SOURCE_SHEET_ID: process.env.GOOGLE_SOURCE_SHEET_ID || '1q4kNGbC1K9fVIXAOB_CxXfAJhQToNyG_AlMWXi9N9_k',
  PDF_TEMPLATE_ID: process.env.GOOGLE_PDF_TEMPLATE_ID || '1h0T5BXA83q7VfFJ8OAiJLuXROXkOQolR',
  SAFETY_EMAIL: process.env.SAFETY_DEFAULT_EMAIL || 'paetecha@gmail.com',
  EXAM_URL:
    'https://forms.cloud.microsoft/pages/responsepage.aspx?id=wuB8WO2tjUu9FTdihX7aVBPIsm6uDFBOm4VwSk-y1KxUMFRXQ1dQREc2SkUzV1BNR0pQUjNHMklPQy4u&origin=lprLink&route=shorturl',
  PASS_TEXT: '90% (24 ข้อ) ขึ้นไป',
  MIN_DAYS_AHEAD: 2,
  COMPANY_PHONE: '035-330-990 (ต่อ 136 หน่วยงานความปลอดภัย)',
  CONTRACTOR_EMAIL_FOOTER:
    '\n\n--------------------------------------------------\nอีเมลแจ้งอัตโนมัติ ห้ามตอบกลับอีเมลฉบับนี้ หากต้องการติดต่อเจ้าหน้าที่ความปลอดภัย โทร 035-330-990 (ต่อ 136 หน่วยงานความปลอดภัย) หรืออีเมล: jirawan.wongbuddee@tohokusolutions.com, sakulrat.kham-in@tohokusolutions.com',
  LINE_CHANNEL_ACCESS_TOKEN: process.env.LINE_CHANNEL_ACCESS_TOKEN || '',
  LINE_GROUP_ID: process.env.LINE_GROUP_ID || 'C90a3208715bcc9e2df1e6e4dd4a1b6e6',
  SELF_TRAINING_URL:
    process.env.GOOGLE_SELF_TRAINING_URL ||
    'https://drive.google.com/file/d/1l14FEQTqyMWGmVg_LA32914GMgRWUP0_/view?usp=drive_link',
  SELF_TRAINING_FILE_ID: process.env.GOOGLE_SELF_TRAINING_FILE_ID || '1l14FEQTqyMWGmVg_LA32914GMgRWUP0_',
  TIMEZONE: process.env.TIMEZONE || 'Asia/Bangkok'
};

const DOCS = [
  {
    code: 'F-HSE-012',
    key: 'always',
    name: 'การวิเคราะห์งานเพื่อความปลอดภัย (JSA)',
    detail: 'ประเมินความเสี่ยงในขั้นตอนการทำงาน ผู้รับเหมาต้องจัดทำทุกกรณีที่เข้าปฏิบัติงาน',
    notes: []
  },
  {
    code: 'F-HSE-013',
    key: 'hot',
    name: 'ใบอนุญาตทำงานที่ก่อให้เกิดประกายไฟ (Hot Work Permit)',
    detail:
      'งานเชื่อม ตัด เจียร ที่ทำให้เกิดความร้อนหรือประกายไฟ\n**กรณีทำงาน Hot Work ติดต่อกันหลายวัน จะต้องแยกเอกสารF-HSE-013เป็นวันละ 1 ฉบับ เช่น ผู้รับเหมาต้องการเข้าทำงาน 3 วัน จะต้องแนบเอกสาร F-HSE-013 ทั้งหมด 3 ฉบับ**',
    notes: [
      'อุปกรณ์ที่นำมาใช้ต้องพร้อมใช้งานและปลอดภัย',
      'เตรียมถังดับเพลิงอย่างน้อย 1 ถัง',
      'เตรียมผ้ากันสะเก็ดไฟ',
      'เตรียม PPE ตามความเสี่ยง เช่น หมวกนิรภัย หน้ากาก ถุงมือ รองเท้านิรภัย'
    ]
  },
  {
    code: 'F-HSE-014',
    key: 'height',
    name: 'ใบอนุญาตทำงานที่สูง (Work at Height Permit)',
    detail: 'งานที่สูงตั้งแต่ 2 เมตรขึ้นไป หรือใช้นั่งร้าน/บันได',
    notes: [
      'อุปกรณ์ที่นำมาใช้ต้องพร้อมใช้งานและปลอดภัย',
      'เตรียม PPE ตามความเสี่ยง เช่น หมวกนิรภัย เข็มขัดนิรภัย รองเท้านิรภัย',
      'แนบใบรับรองแพทย์ (ไม่เป็นโรคลมชัก โรคระบบหัวใจ โรคกลัวความสูง หรือโรคหลอดเลือด)'
    ]
  },
  {
    code: 'F-HSE-015',
    key: 'crane',
    name: 'ใบอนุญาตขอใช้รถเครน ปั้นจั่นยกของ (Crane Permit)',
    detail: 'งานที่ใช้รถเครน รถกระเช้า',
    notes: [
      'ผู้ขับรถต้องมีใบขับขี่ตามประเภทรถ (ท.1 – ท.4)',
      'ผู้บังคับเครน/ผู้ยึดเกาะวัสดุ ต้องผ่านการอบรมและมีใบรับรองตามกฎหมาย',
      'แนบเอกสารตรวจสอบเครนที่รับรองโดยวิศวกรที่ได้รับการรับรองจากกรมโรงงาน',
      'ตรวจเช็กรถเครนและอุปกรณ์ช่วยยกให้พร้อมใช้งานและปลอดภัย',
      'แนบเอกสารที่เกี่ยวข้องกับรถบรรทุกที่ใช้ขนย้ายเครื่องจักร'
    ]
  },
  {
    code: 'F-HSE-009',
    key: 'confined',
    name: 'ใบอนุญาตทำงานเสี่ยงอันตรายในที่อับอากาศ (Confined Space Work Permit)',
    detail: 'งานเกี่ยวกับที่อับอากาศ',
    notes: [
      'เตรียมเครื่องเติมอากาศและเครื่องวัดอากาศ',
      'แนบเอกสารอบรมหลักสูตรผู้อนุญาต ผู้ควบคุมงาน ผู้ช่วยเหลือ และผู้ปฏิบัติงานในที่อับอากาศ',
      'เตรียม PPE ตามความเสี่ยง',
      'แนบใบรับรองแพทย์สำหรับทำงานในที่อับอากาศ (อายุไม่เกิน 1 เดือน)'
    ]
  },
  {
    code: 'F-HSE-016',
    key: 'excavation',
    name: 'ใบอนุญาตทำงานขุดเจาะ (Excavation Work Permit)',
    detail: 'งานขุดเจาะลึกตั้งแต่ 15 เซนติเมตร (6 นิ้ว) ขึ้นไป',
    notes: [
      'เครื่องจักรต้องผ่านการตรวจสอบและรับรองประจำปีตามกฎหมาย',
      'แนบเอกสารอบรมความปลอดภัยการใช้รถขุด/แบคโฮ',
      'การขุดดินและนำออก ต้องแจ้งเป็นหนังสือล่วงหน้า 3-5 วัน ระบุปริมาณดิน ทะเบียนรถขน และวันที่ขน',
      'เศษวัสดุอื่น ใช้เอกสารขอนำวัสดุออกนอกพื้นที่ ยื่น รปภ. บริเวณทางออก',
      'ห้ามระบายน้ำจากการขุดเจาะลงรางระบายน้ำฝนส่วนกลางโดยเด็ดขาด'
    ]
  },
  {
    code: 'F-HSE-017',
    key: 'cold',
    name: 'ใบอนุญาตทำงานทั่วไป ไม่มีความร้อน (Cold Work Permit)',
    detail: 'ใช้เมื่องานไม่เข้าข่ายประเภทเสี่ยงข้างต้น',
    notes: []
  }
];

const WORK_TYPES = [
  { key: 'hot', label: 'งานที่ก่อให้เกิดประกายไฟ (Hot Work)' },
  { key: 'height', label: 'งานที่สูง ตั้งแต่ 2 เมตรขึ้นไป (Work at Height)' },
  { key: 'crane', label: 'งานใช้รถเครน / รถกระเช้า (Crane Work)' },
  { key: 'confined', label: 'งานในที่อับอากาศ (Confined Space Work)' },
  { key: 'excavation', label: 'งานขุดเจาะ ลึกตั้งแต่ 15 ซม. (Excavation Work)' }
];

const REQUEST_HEADERS = [
  'เวลาที่ส่ง',
  'เลขที่คำขอ',
  'บริษัทผู้รับเหมา',
  'ผู้ประสานงาน',
  'โทรศัพท์',
  'อีเมล',
  'วันที่เข้าทำงาน',
  'ถึงวันที่',
  'รายละเอียดงาน',
  'ประเภทงานเสี่ยง',
  'เอกสารที่ต้องแนบ',
  'สถานะ',
  'หมายเหตุจาก จป.',
  'Note',
  'รายชื่อผู้ผ่านการอบรม',
  'สถานที่ทำงาน',
  'วันที่อนุมัติ',
  'Note รปภ.'
];

const DEFAULT_LINE_NOTIFY_SETTINGS = {
  newRequest: true,
  editRequest: true,
  additionalFiles: true,
  safetyApproved: true,
  contractorDownloaded: true,
  dailyPendingReminder: true,
  tomorrowApprovedSummary: true
};

const DEFAULT_EMAIL_NOTIFY_SETTINGS = {
  newRequest: true,
  editRequest: true,
  additionalFiles: true,
  safetyApproved: true,
  contractorDownloaded: true,
  dailyPendingReminder: true,
  tomorrowApprovedSummary: true
};

const DEFAULT_TEAMS_NOTIFY_SETTINGS = {
  newRequest: true,
  editRequest: true,
  additionalFiles: true,
  safetyApproved: true,
  contractorDownloaded: true,
  dailyPendingReminder: true,
  tomorrowApprovedSummary: true
};

const DEFAULT_PENDING_REMINDER_TIME = '12:00';

const DEFAULT_HOME_NOTICE = {
  enabled: true,
  title: 'ประกาศข้อกำหนดความปลอดภัยในการปฏิบัติงาน',
  message:
    'ผู้รับเหมาทุกท่านต้องสวมใส่เสื้อสะท้อนแสง (Safety Vest) และ PPE ที่เหมาะสมกับลักษณะงานตลอดระยะเวลาที่ปฏิบัติงานภายในพื้นที่บริษัทฯ'
};

const DEFAULT_FOOTER_CONTACT = {
  title: 'ช่องทางติดต่อหน่วยงานความปลอดภัย — บริษัท โทโฮกุ โซลูชั่นส์ จำกัด',
  phoneLabel: 'เบอร์โทรศัพท์บริษัท:',
  phoneValue: '035-330-990 (ต่อ 136 หน่วยงานความปลอดภัย)',
  contact1Label: 'จป.วิชาชีพ ขิม:',
  contact1Value: 'sakulrat.kham-in@tohokusolutions.com',
  contact2Label: 'จป.วิชาชีพ แก้ว:',
  contact2Value: 'jirawan.wongbuddee@tohokusolutions.com',
  contact3Label: '',
  contact3Value: ''
};

function resolveBaseUrl(req) {
  if (process.env.APP_BASE_URL) {
    return String(process.env.APP_BASE_URL).replace(/\/+$/, '');
  }
  if (req && req.headers) {
    const proto = req.headers['x-forwarded-proto'] || 'https';
    const host = req.headers['x-forwarded-host'] || req.headers.host;
    if (host) return `${proto}://${host}`.replace(/\/+$/, '');
  }
  if (process.env.VERCEL_PROJECT_PRODUCTION_URL) {
    return `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`.replace(/\/+$/, '');
  }
  if (process.env.VERCEL_URL) {
    return `https://${process.env.VERCEL_URL}`.replace(/\/+$/, '');
  }
  return 'http://localhost:3000';
}

function getSafetyReviewUrl(ref, baseUrl) {
  const base = (baseUrl || resolveBaseUrl()).replace(/\/+$/, '');
  if (!ref) return `${base}/?tab=safety`;
  return `${base}/?tab=safety&ref=${encodeURIComponent(String(ref).trim())}`;
}

function getSecurityUrl(baseUrl) {
  if (process.env.SECURITY_SHORT_URL) {
    return String(process.env.SECURITY_SHORT_URL).trim();
  }
  const base = (baseUrl || resolveBaseUrl()).replace(/\/+$/, '');
  return `${base}/?page=security`;
}

module.exports = {
  CONFIG,
  DOCS,
  WORK_TYPES,
  REQUEST_HEADERS,
  DEFAULT_LINE_NOTIFY_SETTINGS,
  DEFAULT_EMAIL_NOTIFY_SETTINGS,
  DEFAULT_TEAMS_NOTIFY_SETTINGS,
  DEFAULT_PENDING_REMINDER_TIME,
  DEFAULT_HOME_NOTICE,
  DEFAULT_FOOTER_CONTACT,
  resolveBaseUrl,
  getSafetyReviewUrl,
  getSecurityUrl
};

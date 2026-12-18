/**
 * (ทางเลือกเพิ่มเติม) สคริปต์ Export ข้อมูลทั้งหมดจาก Google Sheet + ScriptProperties เดิมเป็นไฟล์ seed-data.json
 * ใช้กรณีต้องการย้ายค่าการตั้งค่า ScriptProperties (เช่น ข้อความป๊อบอัพ, อีเมล จป., สวิตช์ LINE/Email, เลขที่คำขอที่เคยลบ) มาครบ 100%
 *
 * วิธีใช้:
 * 1. คัดลอกโค้ดไฟล์นี้ไปวางชั่วคราวใน Google Apps Script Editor ของโปรเจคเดิม (หรือสร้างไฟล์ใหม่ชื่อ ExportSeed.gs)
 * 2. กดรันฟังก์ชัน exportAllSheetDataToDriveJson()
 * 3. ดูลิงก์ดาวน์โหลดไฟล์ seed-data.json ใน Execution Log
 * 4. นำไฟล์ seed-data.json มาวางไว้ในโฟลเดอร์ vercel-app/ แล้วรัน: npm run migrate:json
 */
function exportAllSheetDataToDriveJson() {
  var ss = SpreadsheetApp.openById('1q4kNGbC1K9fVIXAOB_CxXfAJhQToNyG_AlMWXi9N9_k');
  var tz = Session.getScriptTimeZone() || 'Asia/Bangkok';

  function readSheet(name) {
    var sh = ss.getSheetByName(name);
    if (!sh || sh.getLastRow() < 1) return [];
    var vals = sh.getDataRange().getValues();
    return vals.map(function (row) {
      return row.map(function (cell) {
        if (cell instanceof Date) {
          return Utilities.formatDate(cell, tz, 'yyyy-MM-dd HH:mm:ss');
        }
        return cell === null || cell === undefined ? '' : String(cell);
      });
    });
  }

  var props = PropertiesService.getScriptProperties().getProperties();
  var payload = {
    exportedAt: new Date().toISOString(),
    sheets: {
      Requests: readSheet('Requests'),
      Account: readSheet('Account'),
      LoginLogs: readSheet('ประวัติการเข้าระบบ'),
      QuizQuestions: readSheet('แบบทดสอบ'),
      QuizRecords: readSheet('บันทึกการทำแบบทดสอบ')
    },
    properties: {
      HIDE_CLOSED_IN_ALL: props.HIDE_CLOSED_IN_ALL || 'false',
      HOME_NOTICE_ENABLED: props.HOME_NOTICE_ENABLED || '',
      HOME_NOTICE_TITLE: props.HOME_NOTICE_TITLE || '',
      HOME_NOTICE_MESSAGE: props.HOME_NOTICE_MESSAGE || '',
      FOOTER_CONTACT_SETTINGS: props.FOOTER_CONTACT_SETTINGS || '',
      LINE_NOTIFY_SETTINGS_JSON: props.LINE_NOTIFY_SETTINGS_JSON || '',
      EMAIL_NOTIFY_SETTINGS_JSON: props.EMAIL_NOTIFY_SETTINGS_JSON || '',
      SAFETY_NOTIFY_EMAILS_JSON: props.SAFETY_NOTIFY_EMAILS_JSON || '',
      LAST_REQUEST_SEQ_NUM: props.LAST_REQUEST_SEQ_NUM || '',
      DELETED_REQUEST_REFS: props.DELETED_REQUEST_REFS || '',
      ISSUED_REQUEST_REFS: props.ISSUED_REQUEST_REFS || ''
    }
  };

  var fileName = 'seed-data.json';
  var file = DriveApp.createFile(fileName, JSON.stringify(payload, null, 2), MimeType.PLAIN_TEXT);
  Logger.log('✅ Export สำเร็จ! ดาวน์โหลดไฟล์ seed-data.json ได้ที่:');
  Logger.log(file.getUrl());
}

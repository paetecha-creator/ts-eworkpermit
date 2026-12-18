'use strict';

/**
 * สคริปต์แปลง Index.html (Google Apps Script) -> public/index.html (สำหรับ Vercel)
 * ใช้งาน: node scripts/sync-frontend.js
 */
const fs = require('fs');
const path = require('path');

const sourcePath = path.resolve(__dirname, '..', '..', 'Index.html');
const destPath = path.resolve(__dirname, '..', 'public', 'index.html');

if (!fs.existsSync(sourcePath)) {
  console.error('ไม่พบไฟล์ต้นฉบับ:', sourcePath);
  process.exit(1);
}

let html = fs.readFileSync(sourcePath, 'utf8');

// 1. แทรก /gas-bridge.js ใน <head>
const titleMarker = '</title>';
if (!html.includes(titleMarker)) {
  throw new Error('ไม่พบแท็ก </title> ใน Index.html');
}
html = html.replace(titleMarker, `${titleMarker}\n<script src="/gas-bridge.js"></script>`);

// 2. แทนที่ GAS Template tags (<?= ... ?>) ด้วย window.__VERCEL_INIT__
const replacements = [
  [
    'window.INITIAL_TAB = "<?= initialTab ?>";',
    'window.INITIAL_TAB = (window.__VERCEL_INIT__ && window.__VERCEL_INIT__.initialTab) || "";'
  ],
  [
    'window.INITIAL_SAFETY_REF = "<?= initialSafetyRef ?>";',
    'window.INITIAL_SAFETY_REF = (window.__VERCEL_INIT__ && window.__VERCEL_INIT__.initialSafetyRef) || "";'
  ],
  [
    'window.IS_QUIZ_MODE = ("<?= isQuizMode ?>" === "true");',
    'window.IS_QUIZ_MODE = Boolean(window.__VERCEL_INIT__ && window.__VERCEL_INIT__.isQuizMode);'
  ],
  [
    'window.IS_QUIZ_RESULTS_MODE = ("<?= isQuizResultsMode ?>" === "true");',
    'window.IS_QUIZ_RESULTS_MODE = Boolean(window.__VERCEL_INIT__ && window.__VERCEL_INIT__.isQuizResultsMode);'
  ],
  [
    'window.IS_SECURITY_MODE = ("<?= isSecurityMode ?>" === "true");',
    'window.IS_SECURITY_MODE = Boolean(window.__VERCEL_INIT__ && window.__VERCEL_INIT__.isSecurityMode);'
  ],
  [
    "return 'https:' + '/' + '/script.google.com/macros/s/AKfycbzIGFkQgbtj-yU0tG-c8fPaJlW6COdmxfgT7jZyHwM0zJrp3FZINlA_b9ec3Wx8SFv8/exec?page=quiz-results';",
    "return (window.location.origin || '') + '/?page=quiz-results';"
  ],
  [
    "return 'https:' + '/' + '/script.google.com/macros/s/AKfycbzIGFkQgbtj-yU0tG-c8fPaJlW6COdmxfgT7jZyHwM0zJrp3FZINlA_b9ec3Wx8SFv8/exec?page=quiz';",
    "return (window.location.origin || '') + '/?page=quiz';"
  ]
];

for (const [from, to] of replacements) {
  if (!html.includes(from)) {
    throw new Error('ไม่พบข้อความที่คาดไว้ใน Index.html: ' + from);
  }
  html = html.replace(from, to);
}

// 3. ปรับลิงก์ใน DEFAULT_CONTRACTOR_EMAIL_BODY ให้ดึงจากโดเมนปัจจุบันบน Vercel อัตโนมัติ
html = html.replace(
  /const DEFAULT_CONTRACTOR_EMAIL_BODY =\s*`([\s\S]*?)https:\/\/ts-eworkpermit\.netlify\.app\/([\s\S]*?)`;/,
  (match, p1, p2) => `const DEFAULT_CONTRACTOR_EMAIL_BODY = \`${p1}\${window.location.origin}/${p2}\`;`
);

// 4. ปรับค่าเริ่มต้นใน textarea ของ modal ส่งอีเมลเมื่อเปิดหน้าเว็บให้ตรงกับโดเมนปัจจุบัน
const bodyEndMarker = '</body>';
const autoFixUrlScript = `<script>
document.addEventListener('DOMContentLoaded', function() {
  try {
    var ta = document.getElementById('contractorNotifyEmailBody');
    if (ta && ta.value && ta.value.indexOf('https://ts-eworkpermit.netlify.app/') !== -1) {
      ta.value = ta.value.replace('https://ts-eworkpermit.netlify.app/', window.location.origin + '/');
    }
  } catch (e) {}
});
</script>\n</body>`;
html = html.replace(bodyEndMarker, autoFixUrlScript);

// ตรวจสอบว่าไม่เหลือ GAS template tag ค้างอยู่
if (html.includes('<?=')) {
  const idx = html.indexOf('<?=');
  throw new Error('ยังมีแท็ก <?= ค้างอยู่: ' + html.slice(Math.max(0, idx - 30), idx + 40));
}

fs.mkdirSync(path.dirname(destPath), { recursive: true });
fs.writeFileSync(destPath, html, 'utf8');
console.log('✓ สร้าง public/index.html สำเร็จ (' + html.length + ' ตัวอักษร)');

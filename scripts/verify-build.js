'use strict';

/**
 * สคริปต์ตรวจสอบความสมบูรณ์ของโปรเจคก่อน Push ขึ้น GitHub / Vercel
 * - ตรวจ Syntax ของไฟล์ JS ทั้งหมด และ <script> ใน public/index.html
 * - ตรวจว่าทุกฟังก์ชันที่ public/index.html เรียกผ่าน google.script.run มีอยู่ใน api/rpc.js ครบ 100%
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.resolve(__dirname, '..');

function walkJs(dir) {
  let out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.vercel') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out = out.concat(walkJs(full));
    else if (entry.name.endsWith('.js')) out.push(full);
  }
  return out;
}

let hasError = false;

console.log('1) ตรวจสอบ JavaScript syntax ทุกไฟล์...');
const jsFiles = walkJs(root);
for (const file of jsFiles) {
  try {
    const code = fs.readFileSync(file, 'utf8');
    new vm.Script(code, { filename: file });
  } catch (err) {
    hasError = true;
    console.error('  ❌ Syntax error in', path.relative(root, file), ':', err.message);
  }
}
console.log(`   ✅ ผ่าน ${jsFiles.length} ไฟล์`);

console.log('2) ตรวจสอบ <script> blocks ใน public/index.html...');
const htmlPath = path.join(root, 'public', 'index.html');
const html = fs.readFileSync(htmlPath, 'utf8');
if (html.includes('<?=')) {
  hasError = true;
  console.error('  ❌ พบ GAS template tag (<?=) ค้างอยู่ใน public/index.html');
}
if (!html.includes('/gas-bridge.js')) {
  hasError = true;
  console.error('  ❌ ไม่พบการโหลด /gas-bridge.js ใน public/index.html');
}
const scriptRegex = /<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi;
let match;
let blockCount = 0;
while ((match = scriptRegex.exec(html)) !== null) {
  blockCount++;
  try {
    new vm.Script(match[1], { filename: `public/index.html#script-${blockCount}` });
  } catch (err) {
    hasError = true;
    console.error(`  ❌ Syntax error in public/index.html script block #${blockCount}:`, err.message);
  }
}
console.log(`   ✅ ผ่าน ${blockCount} inline <script> blocks`);

console.log('3) ตรวจสอบความครบถ้วนของ RPC methods ใน api/rpc.js เทียบกับ public/index.html...');
const rpcSource = fs.readFileSync(path.join(root, 'api', 'rpc.js'), 'utf8');
const rpcMethods = new Set([...rpcSource.matchAll(/^\s{4}([a-zA-Z0-9_]+)\s*:/gm)].map((m) => m[1]));

const htmlLines = html.split(/\r?\n/);
const calledMethods = new Set();
for (let i = 0; i < htmlLines.length; i++) {
  if (htmlLines[i].includes('google.script.run')) {
    const chunk = htmlLines.slice(i, i + 75);
    const hit = chunk.find(
      (l) => /^\s*\.[a-zA-Z0-9_]+\s*\(/.test(l) && !/with(Success|Failure|UserObject)/.test(l)
    );
    if (hit) {
      const m = hit.match(/^\s*\.([a-zA-Z0-9_]+)\s*\(/);
      if (m) calledMethods.add(m[1]);
    }
  }
}

const missing = [...calledMethods].filter((m) => !rpcMethods.has(m));
if (missing.length) {
  hasError = true;
  console.error('  ❌ พบฟังก์ชันที่หน้าเว็บเรียกแต่ไม่มีใน api/rpc.js:', missing);
} else {
  console.log(`   ✅ ครบทุกฟังก์ชัน (${calledMethods.size} เมธอดที่หน้าเว็บเรียก / ${rpcMethods.size} เมธอดใน api/rpc.js)`);
}

console.log('4) ทดสอบ require โมดูลหลัก...');
try {
  require(path.join(root, 'api', 'rpc.js'));
  require(path.join(root, 'api', 'drive-upload.js'));
  require(path.join(root, 'api', 'health.js'));
  require(path.join(root, 'api', 'cron', 'pending-reminder.js'));
  require(path.join(root, 'api', 'cron', 'approved-summary.js'));
  console.log('   ✅ โหลดโมดูล API ทั้งหมดสำเร็จ');
} catch (err) {
  hasError = true;
  console.error('  ❌ โหลดโมดูลไม่สำเร็จ:', err.message);
}

if (hasError) {
  console.error('\n❌ การตรวจสอบพบข้อผิดพลาด');
  process.exit(1);
}
console.log('\n🎉 ตรวจสอบผ่านครบทุกขั้นตอน พร้อม Deploy ขึ้น GitHub -> Vercel!');

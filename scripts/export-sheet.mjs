/**
 * Export current data from Google Sheets into lib/initial-seed.json
 * Usage: npm run export-sheet
 * Optional env: SPREADSHEET_ID=<your-sheet-id>
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SPREADSHEET_ID = process.env.SPREADSHEET_ID || '1-NJM5nSDxET53RDL-X6mOy4wemPamSgY5LFKCS98HuI';
const OUTPUT_PATH = path.resolve(__dirname, '../lib/initial-seed.json');

function cellToString(c) {
  if (!c) return '';
  if (c.f !== undefined && c.f !== null && String(c.f) !== '') return String(c.f);
  if (c.v !== undefined && c.v !== null) return String(c.v);
  return '';
}

async function fetchSheetRows(sheetName) {
  const url = `https://docs.google.com/spreadsheets/d/${SPREADSHEET_ID}/gviz/tq?tqx=out:json&headers=0&sheet=${encodeURIComponent(sheetName)}`;
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} while fetching tab "${sheetName}"`);
  }
  const text = await res.text();
  const match = text.match(/google\.visualization\.Query\.setResponse\(([\s\S]+)\);?\s*$/);
  if (!match) {
    throw new Error(`Could not parse Google Visualization response for "${sheetName}". Ensure the sheet is shared as Viewer (Anyone with link).`);
  }
  const json = JSON.parse(match[1]);
  if (json.status !== 'ok') {
    throw new Error(`Sheet "${sheetName}" error: ${JSON.stringify(json.errors)}`);
  }
  return (json.table.rows || []).map(row => (row.c || []).map(cellToString));
}

function normalizeIsoDateTime(val) {
  const s = String(val || '').trim();
  if (!s) return '';
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(s)) return s.slice(0, 16);
  const m = s.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})/);
  if (m) return `${m[1]}T${m[2]}`;
  return s;
}

function toBool(v) {
  return v === true || String(v || '').trim().toLowerCase() === 'true';
}

async function main() {
  console.log(`Fetching live data from Google Sheet: ${SPREADSHEET_ID} ...`);

  const [
    configRows,
    contactRows,
    areaRows,
    measureRows,
    logRows,
    hotlineRows,
    critRows,
    flowRows,
    fileRows
  ] = await Promise.all([
    fetchSheetRows('Config'),
    fetchSheetRows('EmergencyContacts'),
    fetchSheetRows('WorkAreas'),
    fetchSheetRows('SafetyMeasures'),
    fetchSheetRows('InspectionLogs'),
    fetchSheetRows('Hotlines'),
    fetchSheetRows('Critical Equipment'),
    fetchSheetRows('HolidayFlowchart'),
    fetchSheetRows('DownloadFiles')
  ]);

  // 1. Config
  const settings = {};
  for (let i = 1; i < configRows.length; i++) {
    const k = String(configRows[i][0] || '').trim();
    if (!k) continue;
    const rawVal = String(configRows[i][1] || '').trim();
    if (k === 'inspectionOpenAt' || k === 'inspectionCloseAt') {
      settings[k] = normalizeIsoDateTime(rawVal);
    } else if (k === 'inspectionWindowEnabled') {
      settings[k] = rawVal.toLowerCase() === 'true' ? 'true' : 'false';
    } else {
      settings[k] = rawVal;
    }
  }

  // 2. SafetyMeasures
  const measures = [];
  for (let i = 1; i < measureRows.length; i++) {
    const r = measureRows[i];
    const id = String(r[0] || '').trim();
    const title = String(r[3] || '').trim();
    if (!id && !title) continue;
    measures.push({
      id: id || `MSR-${String(i).padStart(3, '0')}`,
      order: Number(r[1]) || i,
      category: String(r[2] || 'ทั่วไป').trim(),
      title,
      description: String(r[4] || '').trim(),
      required: toBool(r[5]),
      active: toBool(r[6])
    });
  }
  measures.sort((a, b) => a.order - b.order);
  const activeMeasureCount = Math.max(1, measures.filter(m => m.active).length);

  // 3. EmergencyContacts
  const contacts = [];
  for (let i = 1; i < contactRows.length; i++) {
    const r = contactRows[i];
    const id = String(r[0] || '').trim();
    const fullName = String(r[4] || '').trim();
    if (!id && !fullName) continue;
    contacts.push({
      id: id || `CNT-${String(i).padStart(3, '0')}`,
      priority: Number(r[1]) || i,
      groupType: String(r[2] || 'network').trim(),
      levelLabel: String(r[3] || '').trim(),
      fullName,
      role: String(r[5] || '').trim(),
      department: String(r[6] || '').trim(),
      ext: String(r[7] || '').trim(),
      zone: String(r[8] || '').trim(),
      phone: String(r[9] || '').trim(),
      email: String(r[10] || '').trim(),
      lineId: String(r[11] || '').trim(),
      availability: String(r[12] || '').trim(),
      note: String(r[13] || '').trim(),
      updatedAt: String(r[14] || '').trim()
    });
  }
  contacts.sort((a, b) => a.priority - b.priority);

  // 4. WorkAreas (preserve exact Sheet row order via `order`)
  const areas = [];
  for (let i = 1; i < areaRows.length; i++) {
    const r = areaRows[i];
    const id = String(r[0] || '').trim();
    const areaName = String(r[2] || '').trim();
    if (!id && !areaName) continue;
    let parsedChecklist = {};
    try {
      if (r[15]) parsedChecklist = JSON.parse(String(r[15]));
    } catch {
      parsedChecklist = {};
    }
    areas.push({
      id: id || `AREA-${i}`,
      order: areas.length + 1,
      areaCode: String(r[1] || '').trim(),
      areaName,
      building: String(r[3] || '').trim(),
      department: String(r[4] || '').trim(),
      ownerName: String(r[5] || '').trim(),
      ownerPhone: String(r[6] || '').trim(),
      ownerEmail: String(r[7] || '').trim(),
      riskLevel: String(r[8] || 'medium').trim(),
      status: String(r[9] || 'pending').trim(),
      passedCount: Number(r[10]) || 0,
      totalCount: Number(r[11]) || activeMeasureCount,
      lastInspector: String(r[12] || '').trim(),
      lastCheckedAt: String(r[13] || '').trim(),
      lastNote: String(r[14] || '').trim(),
      lastChecklist: parsedChecklist
    });
  }

  // 5. InspectionLogs
  const logs = [];
  for (let i = 1; i < logRows.length; i++) {
    const r = logRows[i];
    const logId = String(r[0] || '').trim();
    if (!logId) continue;
    let checklist = {};
    try {
      if (r[12]) checklist = JSON.parse(String(r[12]));
    } catch {
      checklist = {};
    }
    logs.push({
      logId,
      timestamp: String(r[1] || '').trim(),
      cycleName: String(r[2] || '').trim(),
      areaId: String(r[3] || '').trim(),
      areaCode: String(r[4] || '').trim(),
      areaName: String(r[5] || '').trim(),
      inspectorName: String(r[6] || '').trim(),
      inspectorEmail: String(r[7] || '').trim(),
      status: String(r[8] || '').trim(),
      passedCount: Number(r[9]) || 0,
      totalCount: Number(r[10]) || 0,
      note: String(r[11] || '').trim(),
      checklist,
      createdAtMs: Date.parse(String(r[1] || '').replace(' ', 'T') + '+07:00') || (Date.now() + i)
    });
  }

  // 6. Hotlines
  const hotlines = [];
  for (let i = 1; i < hotlineRows.length; i++) {
    const r = hotlineRows[i];
    const id = String(r[0] || '').trim();
    const nameTh = String(r[4] || '').trim();
    if (!id && !nameTh) continue;
    hotlines.push({
      id: id || `HOT-${String(i).padStart(2, '0')}`,
      order: Number(r[1]) || i,
      category: String(r[2] || 'other').trim(),
      nameEn: String(r[3] || '').trim(),
      nameTh,
      phonePrimary: String(r[5] || '').trim(),
      phoneSecondary: String(r[6] || '').trim(),
      note: String(r[7] || '').trim()
    });
  }
  hotlines.sort((a, b) => a.order - b.order);

  // 7. Critical Equipment
  let critHeaderIdx = -1;
  for (let i = 0; i < Math.min(10, critRows.length); i++) {
    if (String(critRows[i][0] || '').trim() === 'No.' && String(critRows[i][1] || '').trim() === 'Name') {
      critHeaderIdx = i;
      break;
    }
  }
  const criticalEquipment = [];
  if (critHeaderIdx >= 0) {
    let rowNum = 5;
    for (let i = critHeaderIdx + 1; i < critRows.length; i++) {
      const r = critRows[i];
      const noVal = String(r[0] || '').trim();
      const nameVal = String(r[1] || '').trim();
      if (noVal === 'ตัวอย่าง' || !nameVal) continue;
      let rawPhone = String(r[6] || '').trim();
      if (/^[689]\d{8}$/.test(rawPhone)) rawPhone = '0' + rawPhone;
      const pinX = r[8] !== '' && !isNaN(Number(r[8])) ? Number(r[8]) : null;
      const pinY = r[9] !== '' && !isNaN(Number(r[9])) ? Number(r[9]) : null;
      criticalEquipment.push({
        rowNumber: rowNum++,
        no: noVal || String(criticalEquipment.length + 1),
        name: nameVal,
        qty: r[2] === '' ? 1 : (Number(r[2]) || 1),
        inCharge: String(r[3] || '').trim(),
        pic: String(r[4] || '').trim(),
        photoUrl: String(r[5] || '').trim(),
        picPhone: rawPhone,
        location: String(r[7] || '').trim(),
        pinX,
        pinY
      });
    }
  }

  // 8. HolidayFlowchart
  const holidayFlowchart = [];
  for (let i = 1; i < flowRows.length; i++) {
    const r = flowRows[i];
    const id = String(r[0] || '').trim();
    const cardTitle = String(r[5] || '').trim();
    if (!id && !cardTitle) continue;
    holidayFlowchart.push({
      id: id || `FLW-${String(i).padStart(2, '0')}`,
      branchOrder: Number(r[1]) || 1,
      branchTitle: String(r[2] || '').trim(),
      branchTheme: String(r[3] || 'blue').trim(),
      cardOrder: Number(r[4]) || 1,
      cardTitle,
      cardTheme: String(r[6] || 'green').trim(),
      contentLines: String(r[7] || '').trim(),
      actionLink: String(r[8] || '').trim(),
      actionLabel: String(r[9] || '').trim(),
      actionUrl: String(r[10] || '').trim()
    });
  }
  holidayFlowchart.sort((a, b) => (a.branchOrder - b.branchOrder) || (a.cardOrder - b.cardOrder));

  // 9. DownloadFiles
  const downloadFiles = [];
  for (let i = 1; i < fileRows.length; i++) {
    const r = fileRows[i];
    const id = String(r[0] || '').trim();
    const title = String(r[1] || '').trim();
    if (!id && !title) continue;
    const upRaw = String(r[9] || '').trim();
    const upDisplay = normalizeIsoDateTime(upRaw).replace('T', ' ') || upRaw;
    downloadFiles.push({
      id: id || `DOC-${i}`,
      title,
      description: String(r[2] || '').trim(),
      fileName: String(r[3] || '').trim(),
      mimeType: String(r[4] || '').trim(),
      fileSize: String(r[5] || '').trim(),
      downloadUrl: String(r[6] || '').trim(),
      viewUrl: String(r[7] || '').trim(),
      driveFileId: String(r[8] || '').trim(),
      uploadedAt: upDisplay,
      createdAtMs: Date.parse(upRaw.replace(' ', 'T') + '+07:00') || (Date.now() + i)
    });
  }

  const seed = {
    exportedAt: new Date().toISOString(),
    sourceSpreadsheetId: SPREADSHEET_ID,
    settings,
    contacts,
    areas,
    measures,
    logs,
    hotlines,
    criticalEquipment,
    holidayFlowchart,
    downloadFiles
  };

  fs.mkdirSync(path.dirname(OUTPUT_PATH), { recursive: true });
  fs.writeFileSync(OUTPUT_PATH, JSON.stringify(seed, null, 2), 'utf8');

  console.log('Exported initial-seed.json successfully!');
  console.log({
    settingsKeys: Object.keys(settings).length,
    contacts: contacts.length,
    areas: areas.length,
    measures: measures.length,
    logs: logs.length,
    hotlines: hotlines.length,
    criticalEquipment: criticalEquipment.length,
    holidayFlowchart: holidayFlowchart.length,
    downloadFiles: downloadFiles.length
  });
}

main().catch(err => {
  console.error('Export failed:', err);
  process.exit(1);
});

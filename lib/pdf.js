'use strict';

const { Readable } = require('stream');
const { CONFIG } = require('./config');
const { getGoogleAuth, getDriveClient, getSheetsClient } = require('./drive');
const { formatDateDisplayDMY, cleanWorkerName, formatDateBangkok } = require('./utils');

/**
 * สร้างไฟล์ PDF รายชื่อผู้ปฏิบัติงานที่ผ่านการอบรมความปลอดภัย (แบบฟอร์ม F-HSE-075)
 * ใช้เทมเพลตต้นฉบับจาก Google Sheets ID เดิมใน Google Drive เพื่อให้รูปแบบ PDF เหมือนต้นฉบับ 100%
 */
async function generateWorkersPdf(workers, meta) {
  let copyId = null;
  const drive = getDriveClient();

  try {
    if (!workers || !Array.isArray(workers) || !workers.length) {
      return { success: false, error: 'ไม่พบข้อมูลรายชื่อผู้ปฏิบัติงานสำหรับสร้างเอกสาร PDF' };
    }

    meta = meta || {};
    const company = String(meta.company || '').trim();
    const contact = String(meta.contact || '').trim();
    const workDate = formatDateDisplayDMY(String(meta.workDate || '').trim());
    const trainingDate = formatDateDisplayDMY(
      String(meta.trainingDate || (workers[0] && workers[0].date) || '').trim()
    );
    const desc = String(meta.description || '').trim();
    const department = String(meta.department || '').trim();

    const templateId = CONFIG.PDF_TEMPLATE_ID || '1h0T5BXA83q7VfFJ8OAiJLuXROXkOQolR';
    // บังคับแปลงสำเนาไฟล์เทมเพลต (กรณีต้นฉบับเป็น Excel .xlsx) ให้เป็น Google Sheets ทันที
    // เพื่อให้ Google Sheets API v4 แก้ไขเซลล์และ Export เป็น PDF ได้โดยไม่ติด Error "must not be an Office file"
    const copied = await drive.files.copy({
      fileId: templateId,
      requestBody: {
        name: 'TEMP_F-HSE-075_' + Date.now(),
        mimeType: 'application/vnd.google-apps.spreadsheet'
      },
      fields: 'id,mimeType',
      supportsAllDrives: true
    });
    copyId = copied.data.id;

    // เผื่อกรณี Drive คัดลอกแล้วยังไม่แปลงเป็น Google Sheets ให้ดาวน์โหลดแล้วอัปโหลดแปลงเป็น Google Sheets โดยตรง
    if (copied.data.mimeType !== 'application/vnd.google-apps.spreadsheet') {
      const origCopyId = copyId;
      try {
        const mediaRes = await drive.files.get(
          { fileId: templateId, alt: 'media', supportsAllDrives: true },
          { responseType: 'arraybuffer' }
        );
        const imported = await drive.files.create({
          requestBody: {
            name: 'TEMP_F-HSE-075_' + Date.now(),
            mimeType: 'application/vnd.google-apps.spreadsheet'
          },
          media: {
            mimeType:
              copied.data.mimeType ||
              'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            body: Readable.from(Buffer.from(mediaRes.data))
          },
          fields: 'id,mimeType',
          supportsAllDrives: true
        });
        copyId = imported.data.id;
      } finally {
        try {
          await drive.files.update({
            fileId: origCopyId,
            requestBody: { trashed: true },
            supportsAllDrives: true
          });
        } catch (_e) {}
      }
    }

    const sheets = getSheetsClient();
    const ssMeta = await sheets.spreadsheets.get({
      spreadsheetId: copyId,
      fields: 'sheets(properties(sheetId,title,gridProperties))'
    });
    const allSheets = (ssMeta.data && ssMeta.data.sheets) || [];
    const targetSheet =
      allSheets.find((s) => s.properties && s.properties.title === 'F-HSE-075-B') || allSheets[0];
    if (!targetSheet || !targetSheet.properties) {
      throw new Error('ไม่พบชีตแบบฟอร์ม F-HSE-075-B ในไฟล์เทมเพลต');
    }
    const sheetId = targetSheet.properties.sheetId;
    const sheetTitle = targetSheet.properties.title;
    const currentRowCount =
      (targetSheet.properties.gridProperties && targetSheet.properties.gridProperties.rowCount) || 40;
    const escapedTitle = `'${sheetTitle.replace(/'/g, "''")}'`;

    let compDisplay = company;
    if (compDisplay.startsWith('บริษัท')) {
      compDisplay = compDisplay.replace(/^บริษัท\s*/, '');
    }

    const targetFontSize = (meta && meta.fontSize) ? Number(meta.fontSize) : 13;
    const tableEndRow = Math.max(37, 9 + workers.length);
    const footerRow = tableEndRow + 3; // 1-based row number

    // ขยายจำนวนแถวล่วงหน้าหากชีตเทมเพลตมีแถวน้อยกว่า footerRow
    if (footerRow > currentRowCount) {
      await sheets.spreadsheets.batchUpdate({
        spreadsheetId: copyId,
        requestBody: {
          requests: [
            {
              appendDimension: {
                sheetId,
                dimension: 'ROWS',
                length: footerRow - currentRowCount + 2
              }
            }
          ]
        }
      });
    }

    const valueUpdates = [];
    if (compDisplay) valueUpdates.push({ range: `${escapedTitle}!B5`, values: [[compDisplay]] });
    if (trainingDate) valueUpdates.push({ range: `${escapedTitle}!E5`, values: [[trainingDate]] });
    if (workDate) valueUpdates.push({ range: `${escapedTitle}!C6`, values: [[workDate]] });
    if (contact) valueUpdates.push({ range: `${escapedTitle}!E6`, values: [[cleanWorkerName(contact)]] });
    valueUpdates.push({ range: `${escapedTitle}!C7`, values: [[department || '-']] });

    for (let i = 0; i < workers.length; i++) {
      const rowNum = 10 + i;
      const w = workers[i];
      valueUpdates.push({ range: `${escapedTitle}!A${rowNum}`, values: [[i + 1]] });
      valueUpdates.push({ range: `${escapedTitle}!B${rowNum}`, values: [[cleanWorkerName(w.name || '')]] });
      valueUpdates.push({ range: `${escapedTitle}!D${rowNum}`, values: [[w.job || desc || '']] });
      valueUpdates.push({ range: `${escapedTitle}!E${rowNum}`, values: [['ผ่านเกณฑ์']] });
    }

    valueUpdates.push({ range: `${escapedTitle}!B${footerRow}`, values: [['TOHOKU SOLUTIONS Co.,Ltd.']] });
    valueUpdates.push({ range: `${escapedTitle}!F${footerRow}`, values: [['F-HSE-075-B']] });

    await sheets.spreadsheets.values.batchUpdate({
      spreadsheetId: copyId,
      requestBody: {
        valueInputOption: 'RAW',
        data: valueUpdates
      }
    });

    const formatRequests = [
      // ขยายความกว้างคอลัมน์ B เป็น 120px
      {
        updateDimensionProperties: {
          range: { sheetId, dimension: 'COLUMNS', startIndex: 1, endIndex: 2 },
          properties: { pixelSize: 120 },
          fields: 'pixelSize'
        }
      },
      // จัดตำแหน่ง C7 กึ่งกลาง
      {
        repeatCell: {
          range: { sheetId, startRowIndex: 6, endRowIndex: 7, startColumnIndex: 2, endColumnIndex: 3 },
          cell: { userEnteredFormat: { horizontalAlignment: 'CENTER' } },
          fields: 'userEnteredFormat.horizontalAlignment'
        }
      },
      // จัดตำแหน่งแถวรายชื่อผู้ปฏิบัติงาน
      {
        repeatCell: {
          range: { sheetId, startRowIndex: 9, endRowIndex: 9 + workers.length, startColumnIndex: 0, endColumnIndex: 1 },
          cell: { userEnteredFormat: { horizontalAlignment: 'CENTER' } },
          fields: 'userEnteredFormat.horizontalAlignment'
        }
      },
      {
        repeatCell: {
          range: { sheetId, startRowIndex: 9, endRowIndex: 9 + workers.length, startColumnIndex: 1, endColumnIndex: 2 },
          cell: { userEnteredFormat: { horizontalAlignment: 'LEFT' } },
          fields: 'userEnteredFormat.horizontalAlignment'
        }
      },
      {
        repeatCell: {
          range: { sheetId, startRowIndex: 9, endRowIndex: 9 + workers.length, startColumnIndex: 3, endColumnIndex: 4 },
          cell: { userEnteredFormat: { horizontalAlignment: 'LEFT' } },
          fields: 'userEnteredFormat.horizontalAlignment'
        }
      },
      {
        repeatCell: {
          range: { sheetId, startRowIndex: 9, endRowIndex: 9 + workers.length, startColumnIndex: 4, endColumnIndex: 5 },
          cell: { userEnteredFormat: { horizontalAlignment: 'CENTER' } },
          fields: 'userEnteredFormat.horizontalAlignment'
        }
      },
      // ฟอนต์ BrowalliaUPC ทั้งตาราง
      {
        repeatCell: {
          range: { sheetId, startRowIndex: 3, endRowIndex: tableEndRow, startColumnIndex: 0, endColumnIndex: 6 },
          cell: {
            userEnteredFormat: {
              textFormat: { fontFamily: 'BrowalliaUPC', fontSize: targetFontSize }
            }
          },
          fields: 'userEnteredFormat.textFormat.fontFamily,userEnteredFormat.textFormat.fontSize'
        }
      },
      // แยก Merge เดิมและล้างกรอบ/พื้นหลังแถวท้ายกระดาษ
      {
        unmergeCells: {
          range: { sheetId, startRowIndex: footerRow - 1, endRowIndex: footerRow, startColumnIndex: 0, endColumnIndex: 6 }
        }
      },
      {
        updateBorders: {
          range: { sheetId, startRowIndex: footerRow - 1, endRowIndex: footerRow, startColumnIndex: 0, endColumnIndex: 6 },
          top: { style: 'NONE' },
          bottom: { style: 'NONE' },
          left: { style: 'NONE' },
          right: { style: 'NONE' },
          innerHorizontal: { style: 'NONE' },
          innerVertical: { style: 'NONE' }
        }
      },
      {
        repeatCell: {
          range: { sheetId, startRowIndex: footerRow - 1, endRowIndex: footerRow, startColumnIndex: 0, endColumnIndex: 6 },
          cell: { userEnteredFormat: { backgroundColorStyle: { rgbColor: { red: 1, green: 1, blue: 1 } } } },
          fields: 'userEnteredFormat.backgroundColorStyle'
        }
      },
      // Merge B..E แถวท้ายกระดาษและจัดฟอนต์ 11
      {
        mergeCells: {
          range: { sheetId, startRowIndex: footerRow - 1, endRowIndex: footerRow, startColumnIndex: 1, endColumnIndex: 5 },
          mergeType: 'MERGE_ALL'
        }
      },
      {
        repeatCell: {
          range: { sheetId, startRowIndex: footerRow - 1, endRowIndex: footerRow, startColumnIndex: 1, endColumnIndex: 5 },
          cell: {
            userEnteredFormat: {
              horizontalAlignment: 'CENTER',
              textFormat: { fontFamily: 'BrowalliaUPC', fontSize: 11 }
            }
          },
          fields: 'userEnteredFormat.horizontalAlignment,userEnteredFormat.textFormat.fontFamily,userEnteredFormat.textFormat.fontSize'
        }
      },
      {
        repeatCell: {
          range: { sheetId, startRowIndex: footerRow - 1, endRowIndex: footerRow, startColumnIndex: 5, endColumnIndex: 6 },
          cell: {
            userEnteredFormat: {
              horizontalAlignment: 'RIGHT',
              textFormat: { fontFamily: 'BrowalliaUPC', fontSize: 11 }
            }
          },
          fields: 'userEnteredFormat.horizontalAlignment,userEnteredFormat.textFormat.fontFamily,userEnteredFormat.textFormat.fontSize'
        }
      }
    ];

    await sheets.spreadsheets.batchUpdate({
      spreadsheetId: copyId,
      requestBody: { requests: formatRequests }
    });

    const auth = getGoogleAuth();
    const tokenRes = await auth.getAccessToken();
    const accessToken = typeof tokenRes === 'string' ? tokenRes : tokenRes && tokenRes.token;

    const exportUrl =
      `https://docs.google.com/spreadsheets/d/${copyId}/export?` +
      'exportFormat=pdf&format=pdf&size=A4&portrait=true&fitw=true&gridlines=false&printtitle=false&sheetnames=false&fzr=false' +
      `&gid=${sheetId}`;

    const pdfRes = await fetch(exportUrl, {
      headers: { Authorization: `Bearer ${accessToken}` }
    });

    if (!pdfRes.ok) {
      return {
        success: false,
        error: `ไม่สามารถแปลงเอกสารเป็น PDF ได้ (HTTP ${pdfRes.status})`
      };
    }

    const pdfBuf = Buffer.from(await pdfRes.arrayBuffer());
    const compClean = (company || 'ผู้รับเหมา').replace(/[^a-zA-Z0-9_\u0E00-\u0E7F-]/g, '');
    const dateStr = formatDateBangkok(new Date(), 'yyyy-MM-dd');
    const fileName = `F-HSE-075_ใบบันทึกการฝึกอบรมความปลอดภัย_${compClean}_${dateStr}.pdf`;

    return {
      success: true,
      fileName,
      base64: pdfBuf.toString('base64')
    };
  } catch (err) {
    return {
      success: false,
      error: 'เกิดข้อผิดพลาดในการสร้างไฟล์ PDF: ' + err.message
    };
  } finally {
    if (copyId) {
      try {
        await drive.files.update({
          fileId: copyId,
          requestBody: { trashed: true },
          supportsAllDrives: true
        });
      } catch (_e) {}
    }
  }
}

module.exports = {
  generateWorkersPdf
};

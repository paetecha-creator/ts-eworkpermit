/**
 * GAS-to-Vercel Bridge (window.google.script.run & window.google.script.url)
 * ทำให้หน้าเว็บ Index.html เดิมทำงานบน Vercel + Firebase + Google Drive ได้ 100% เหมือนเดิม
 * พร้อมรองรับการอัปโหลดไฟล์ขนาดใหญ่เกิน 4.5 MB (ขีดจำกัด Vercel Serverless) โดยอัตโนมัติ
 */
(function () {
  'use strict';

  const MAX_SAFE_RPC_BYTES = 3_200_000; // เผื่อระยะปลอดภัยจาก 4.5 MB limit ของ Vercel
  const DIRECT_UPLOAD_THRESHOLD = 2_400_000; // ~1.8 MB binary (~2.4 MB base64)
  let activeRpcCount = 0;
  let progressDelayTimer = null;

  function beginRpcProgress() {
    activeRpcCount++;
    if (activeRpcCount === 1) {
      clearTimeout(progressDelayTimer);
      progressDelayTimer = setTimeout(() => {
        if (activeRpcCount > 0 && window.__appRouteProgress && window.__appRouteProgress.start) {
          window.__appRouteProgress.start();
        }
      }, 140);
    }
  }

  function endRpcProgress() {
    activeRpcCount = Math.max(0, activeRpcCount - 1);
    if (activeRpcCount === 0) {
      clearTimeout(progressDelayTimer);
      if (window.__appRouteProgress && window.__appRouteProgress.done) {
        window.__appRouteProgress.done();
      }
    }
  }

  async function callRpc(method, args) {
    beginRpcProgress();
    try {
      const res = await fetch('/api/rpc', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ method, args })
      });

      const contentType = res.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) {
        const text = await res.text();
        throw new Error(
          res.status === 413
            ? 'ขนาดไฟล์ที่ส่งมีขนาดใหญ่เกินกำหนด กรุณาลองอัปโหลดทีละไฟล์'
            : `เซิร์ฟเวอร์ตอบกลับผิดพลาด (HTTP ${res.status}): ${text.slice(0, 180)}`
        );
      }

      const json = await res.json();
      if (!res.ok || !json || json.ok === false) {
        throw new Error((json && json.error) || `เกิดข้อผิดพลาดจากเซิร์ฟเวอร์ (HTTP ${res.status})`);
      }
      return json.data;
    } finally {
      endRpcProgress();
    }
  }

  function base64ToBlob(base64, mimeType) {
    const binStr = atob(base64);
    const len = binStr.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
      bytes[i] = binStr.charCodeAt(i);
    }
    return new Blob([bytes], { type: mimeType || 'application/octet-stream' });
  }

  async function uploadSingleFileSmart(ref, fileObj) {
    if (!fileObj || !fileObj.base64) return null;

    // กรณีไฟล์ขนาดเล็ก: อัปโหลดผ่าน /api/rpc ตามปกติ (ไม่ส่งแจ้งเตือนระหว่างทาง)
    if (fileObj.base64.length < DIRECT_UPLOAD_THRESHOLD) {
      const res = await callRpc('uploadAdditionalFiles', [
        ref,
        [fileObj],
        { __suppressNotify: true }
      ]);
      const uploaded = res && Array.isArray(res.files) && res.files[0] ? res.files[0] : null;
      return {
        file: uploaded,
        folderUrl: (res && res.folderUrl) || ''
      };
    }

    // กรณีไฟล์ขนาดใหญ่: ขอ Resumable Upload Session URL แล้วอัปโหลดตรงไป Google Drive
    const sessRes = await fetch('/api/drive-upload', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ref,
        fileName: fileObj.name || 'attachment',
        mimeType: fileObj.mime || 'application/octet-stream'
      })
    });
    const sessJson = await sessRes.json();
    if (!sessRes.ok || !sessJson || !sessJson.ok || !sessJson.data || !sessJson.data.uploadUrl) {
      throw new Error(
        (sessJson && sessJson.error) || 'ไม่สามารถเริ่มการอัปโหลดไฟล์ขนาดใหญ่ไปยัง Google Drive ได้'
      );
    }

    const { uploadUrl, folderUrl } = sessJson.data;
    const blob = base64ToBlob(fileObj.base64, fileObj.mime);

    const putRes = await fetch(uploadUrl, {
      method: 'PUT',
      headers: {
        'Content-Type': fileObj.mime || 'application/octet-stream'
      },
      body: blob
    });

    if (!putRes.ok) {
      const errText = await putRes.text();
      throw new Error(`อัปโหลดไฟล์ ${fileObj.name} ไป Google Drive ไม่สำเร็จ (HTTP ${putRes.status}): ${errText.slice(0, 150)}`);
    }

    const driveMeta = await putRes.json();
    return {
      file: {
        id: driveMeta.id,
        name: driveMeta.name || fileObj.name,
        size: `${Math.round(blob.size / 1024)} KB`,
        url: driveMeta.webViewLink || `https://drive.google.com/file/d/${driveMeta.id}/view`
      },
      folderUrl: folderUrl || ''
    };
  }

  async function invokeMethod(method, args) {
    // ตรวจสอบขนาด Payload สำหรับ submitRequest และ uploadAdditionalFiles
    if (method === 'submitRequest' && args[0] && Array.isArray(args[0].files) && args[0].files.length > 0) {
      const payloadSize = JSON.stringify({ method, args }).length;
      if (payloadSize > MAX_SAFE_RPC_BYTES) {
        const orig = args[0];
        const files = orig.files.slice();
        const metaPayload = Object.assign({}, orig, { files: [], __deferNotify: true });

        // 1. สร้าง/อัปเดตข้อมูลคำขอใน Firebase ก่อน
        const submitRes = await callRpc('submitRequest', [metaPayload]);
        if (submitRes && submitRes.duplicateBlocked) {
          return submitRes;
        }
        const ref = submitRes.ref;

        // 2. อัปโหลดไฟล์ทีละไฟล์เข้าโฟลเดอร์ Google Drive เดิม
        let folderUrl = '';
        let uploadedCount = 0;
        for (let i = 0; i < files.length; i++) {
          const up = await uploadSingleFileSmart(ref, files[i]);
          if (up) {
            uploadedCount++;
            if (up.folderUrl) folderUrl = up.folderUrl;
          }
        }

        // 3. ส่งอีเมลและ LINE แจ้งเตือนหลังอัปโหลดครบ
        await callRpc('__finalizeSubmitNotifications', [
          ref,
          metaPayload,
          !!submitRes.isEdit,
          uploadedCount,
          folderUrl
        ]);

        return submitRes;
      }
    }

    if (method === 'uploadAdditionalFiles' && args[0] && Array.isArray(args[1]) && args[1].length > 0) {
      const payloadSize = JSON.stringify({ method, args }).length;
      if (payloadSize > MAX_SAFE_RPC_BYTES) {
        const ref = args[0];
        const files = args[1];
        const options = args[2] && typeof args[2] === 'object' ? Object.assign({}, args[2]) : {};

        let folderUrl = '';
        const uploadedFiles = [];
        for (let i = 0; i < files.length; i++) {
          const up = await uploadSingleFileSmart(ref, files[i]);
          if (up) {
            if (up.file) uploadedFiles.push(up.file);
            if (up.folderUrl) folderUrl = up.folderUrl;
          }
        }

        const finalOpts = Object.assign({}, options, {
          __overrideCount: uploadedFiles.length,
          __folderUrl: folderUrl
        });
        const finalRes = await callRpc('uploadAdditionalFiles', [ref, [], finalOpts]);
        finalRes.files = uploadedFiles;
        finalRes.count = uploadedFiles.length;
        return finalRes;
      }
    }

    return await callRpc(method, args);
  }

  function createRunner(state) {
    const runnerState = state || {
      onSuccess: null,
      onFailure: null,
      userObject: undefined
    };

    return new Proxy(
      {},
      {
        get(_target, prop) {
          if (prop === 'withSuccessHandler') {
            return function (fn) {
              return createRunner(Object.assign({}, runnerState, { onSuccess: fn }));
            };
          }
          if (prop === 'withFailureHandler') {
            return function (fn) {
              return createRunner(Object.assign({}, runnerState, { onFailure: fn }));
            };
          }
          if (prop === 'withUserObject') {
            return function (obj) {
              return createRunner(Object.assign({}, runnerState, { userObject: obj }));
            };
          }
          if (typeof prop !== 'string') return undefined;

          return function (...args) {
            invokeMethod(prop, args)
              .then((result) => {
                if (typeof runnerState.onSuccess === 'function') {
                  runnerState.onSuccess(result, runnerState.userObject);
                }
              })
              .catch((err) => {
                const errorObj = err instanceof Error ? err : new Error(String(err || 'Unknown error'));
                if (typeof runnerState.onFailure === 'function') {
                  runnerState.onFailure(errorObj, runnerState.userObject);
                } else {
                  console.error('[google.script.run]', prop, errorObj);
                }
              });
          };
        }
      }
    );
  }

  // กำหนดค่า URL Parameters แทน Template tags ของ Google Apps Script (<?= ... ?>)
  const sp = new URLSearchParams(window.location.search || '');
  const paramMap = {};
  const paramsMap = {};
  sp.forEach((value, key) => {
    if (!(key in paramMap)) paramMap[key] = value;
    if (!paramsMap[key]) paramsMap[key] = [];
    paramsMap[key].push(value);
  });

  const isQuizMode = sp.get('page') === 'quiz' || sp.get('tab') === 'quiz' || sp.get('mode') === 'quiz';
  const isQuizResultsMode =
    sp.get('page') === 'quiz-results' ||
    sp.get('tab') === 'quiz-results' ||
    sp.get('mode') === 'quiz-results';
  const isSecurityMode =
    sp.get('page') === 'security' || sp.get('tab') === 'security' || sp.get('tab') === 'tab-security';
  const initialSafetyRef = String(sp.get('ref') || '').trim();

  let initialTab = '';
  if (isQuizMode) initialTab = 'tab-training';
  else if (isQuizResultsMode) initialTab = 'tab-safety-quiz';
  else if (isSecurityMode) initialTab = 'tab-security';
  else initialTab = sp.get('tab') || (initialSafetyRef ? 'tab-safety' : '');

  window.__VERCEL_INIT__ = {
    initialTab,
    initialSafetyRef,
    isQuizMode,
    isQuizResultsMode,
    isSecurityMode
  };

  if (isQuizMode) {
    document.title = 'แบบทดสอบกฎระเบียบความปลอดภัยออนไลน์ – บริษัท โทโฮกุ โซลูชั่นส์ จำกัด';
  } else if (isQuizResultsMode) {
    document.title = 'ผลการทำแบบทดสอบความปลอดภัยออนไลน์ – บริษัท โทโฮกุ โซลูชั่นส์ จำกัด';
  } else if (isSecurityMode) {
    document.title = 'ตรวจสอบผู้รับเหมาเข้าทำงาน (สำหรับ รปภ.) – บริษัท โทโฮกุ โซลูชั่นส์ จำกัด';
  }

  window.google = window.google || {};
  window.google.script = window.google.script || {};
  window.google.script.run = createRunner();
  window.google.script.url = {
    getLocation: function (callback) {
      if (typeof callback === 'function') {
        callback({
          hash: (window.location.hash || '').replace(/^#/, ''),
          parameter: paramMap,
          parameters: paramsMap
        });
      }
    }
  };
})();

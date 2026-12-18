
  // =========================================================================
  // Application State
  // =========================================================================
  const AppState = {
    settings: {},
    contacts: [],
    areas: [],
    measures: [],
    hotlines: [],
    criticalEquipment: [],
    holidayFlowchart: [],
    downloadFiles: [],
    inspectionWindow: { enabled: false, state: 'always_open', isOpen: true, openAt: '', closeAt: '' },
    logs: [],
    currentUserEmail: '',
    activeView: 'dashboard',
    activeContactSubtab: 'network',
    activeAdminSubtab: 'contacts',
    contactGroupFilter: 'all',
    areaFilter: 'all',
    areaDeptFilter: 'all',
    selectedAreaId: null,
    draftChecklist: {},
    draftIssueDetails: {},
    draftSignoff: { name: '', email: '', note: '' },
    isBusy: false,

    // Admin PIN Session State (Database info is ONLY populated when unlocked!)
    adminUnlocked: false,
    adminPin: '',
    adminDbInfo: null,
    pinBuffer: '',
    pinVerifying: false,

    // Change PIN Numpad Flow State
    changePinStep: 1,
    changePinFirst: '',
    changePinBuffer: '',

    // Critical Equipment Photo Upload & Layout Pin State
    eqPhotoDataUrl: '',
    eqExistingPhotoUrl: '',
    eqKeepExistingPhoto: false,
    eqDraftPinX: null,
    eqDraftPinY: null,
    eqPinUpdated: false,
    eqEditingRow: 0,
    layoutSelectedRow: null,
    layoutMapSrc: '',
    layoutMapPromise: null,

    // Language & Dynamic Translation Cache
    lang: 'th',
    dynamicTranslations: {},
    translationsLoaded: false
  };

  const VIEW_TITLES = {
    dashboard: 'ภาพรวมความปลอดภัย (Tohoku Solutions)',
    contacts: 'ติดต่อฉุกเฉิน & แผนผัง ERT',
    safety: 'ตรวจสอบความปลอดภัยพื้นที่',
    critical: 'เครื่องมือ / เครื่องจักรที่เปิดตลอดเวลา',
    admin: 'ระบบแอดมิน & ฐานข้อมูล'
  };

  // =========================================================================
  // GAS RPC Wrapper (with Local Preview Fallback)
  // =========================================================================
  function isGasEnvironment() {
    return true;
  }

  async function gasRun(fnName, ...args) {
    const res = await fetch('/api/rpc', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fn: fnName, args })
    });
    let json = null;
    try {
      json = await res.json();
    } catch (parseErr) {
      throw new Error('เซิร์ฟเวอร์ตอบกลับไม่ถูกต้อง (HTTP ' + res.status + ')');
    }
    if (!res.ok || !json || !json.ok) {
      throw new Error((json && json.error) ? json.error : ('Request failed (HTTP ' + res.status + ')'));
    }
    return json.result;
  }

  // =========================================================================
  // Utilities
  // =========================================================================
  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function escapeJsStr(str) {
    return escapeHtml(
      String(str == null ? '' : str)
        .replace(/\\/g, '\\\\')
        .replace(/'/g, "\\'")
        .replace(/\r?\n/g, ' ')
    );
  }

  function isHttpUrl(url) {
    const low = String(url || '').trim().toLowerCase();
    return low.indexOf('https://') === 0 || low.indexOf('http://') === 0;
  }

  function isSafeFileHref(url) {
    const raw = String(url || '').trim();
    return isHttpUrl(raw) || raw.indexOf('/api/file?') === 0;
  }

  function sanitizeTelHref(phone) {
    const cleaned = String(phone || '').replace(/[^\d+]/g, '');
    return cleaned ? `tel:${cleaned}` : '#';
  }

  function buildMailtoHref(email, subject) {
    const cleanEmail = String(email || '').trim();
    if (!cleanEmail) return '#';
    const subj = encodeURIComponent(subject || '[Tohoku Solutions ERT] แจ้งเหตุฉุกเฉิน / ประสานงานความปลอดภัย');
    return `mailto:${cleanEmail}?subject=${subj}`;
  }

  let _busyCountdownTimer = null;

  function setBusy(busy, message, estimatedSeconds) {
    AppState.isBusy = busy;
    const overlay = document.getElementById('loadingOverlay');
    if (!overlay) return;

    if (_busyCountdownTimer) {
      clearInterval(_busyCountdownTimer);
      _busyCountdownTimer = null;
    }

    const msgEl = document.getElementById('loadingMessage');
    const prefixEl = document.getElementById('loadingCountdownPrefix');
    const numEl = document.getElementById('loadingCountdownNum');
    const unitEl = document.getElementById('loadingCountdownUnit');
    const barEl = document.getElementById('loadingProgressBar');

    if (busy) {
      const en = (typeof isEn === 'function') && isEn();
      const totalSec = Math.max(2, Number(estimatedSeconds) || 5);
      let remaining = totalSec;

      if (msgEl && message) msgEl.textContent = message;
      if (prefixEl) prefixEl.textContent = en ? 'Please wait' : 'กรุณารอสักครู่';
      if (numEl) {
        numEl.style.display = 'inline-flex';
        numEl.textContent = String(remaining);
      }
      if (unitEl) {
        unitEl.style.display = 'inline';
        unitEl.textContent = en ? 'sec' : 'วินาที';
      }
      if (barEl) barEl.style.width = '18%';

      overlay.classList.remove('hidden');

      _busyCountdownTimer = setInterval(() => {
        remaining -= 1;
        if (remaining >= 1) {
          if (numEl) numEl.textContent = String(remaining);
          if (barEl) {
            const pct = Math.min(92, Math.round(18 + ((totalSec - remaining) / totalSec) * 74));
            barEl.style.width = pct + '%';
          }
        } else {
          if (prefixEl) prefixEl.textContent = en ? 'Almost done...' : 'ใกล้เสร็จแล้ว...';
          if (numEl) numEl.style.display = 'none';
          if (unitEl) unitEl.style.display = 'none';
          if (barEl) barEl.style.width = '94%';
        }
      }, 1000);
    } else {
      if (barEl) barEl.style.width = '100%';
      overlay.classList.add('hidden');
    }
  }

  function showToast(message, type = 'info') {
    const container = document.getElementById('toastContainer');
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    const iconName = type === 'success' ? 'check-circle-2' : type === 'error' ? 'alert-circle' : 'info';
    toast.innerHTML = `<span class="toast-icon-badge"><i data-lucide="${iconName}" style="width:15px;height:15px;"></i></span><span style="flex:1;line-height:1.45;">${escapeHtml(message)}</span>`;
    container.appendChild(toast);
    refreshIcons();
    setTimeout(() => {
      toast.style.opacity = '0';
      toast.style.transform = 'translateX(12px)';
      toast.style.transition = 'all 0.2s ease';
      setTimeout(() => toast.remove(), 220);
    }, 3400);
  }

  // =========================================================================
  // Custom Styled Popup Dialogs (Zero Native Browser alert/confirm)
  // =========================================================================
  let _activeDialogResolver = null;

  function openCustomDialog({
    variant = 'primary',
    icon = 'info',
    title = 'ยืนยันการทำรายการ',
    message = '',
    highlight = '',
    receiptRows = null,
    confirmText = 'ยืนยัน',
    cancelText = 'ยกเลิก',
    showCancel = true
  }) {
    return new Promise((resolve) => {
      if (_activeDialogResolver) {
        _activeDialogResolver(false);
        _activeDialogResolver = null;
      }

      const modal = document.getElementById('customDialogModal');
      const iconRing = document.getElementById('customDialogIconRing');
      const titleEl = document.getElementById('customDialogTitle');
      const msgEl = document.getElementById('customDialogMessage');
      const hiEl = document.getElementById('customDialogHighlight');
      const receiptEl = document.getElementById('customDialogReceipt');
      const cancelBtn = document.getElementById('customDialogCancelBtn');
      const confirmBtn = document.getElementById('customDialogConfirmBtn');
      const closeXBtn = document.getElementById('customDialogCloseBtn');

      iconRing.className = `dialog-icon-ring ${variant}`;
      iconRing.innerHTML = `<i data-lucide="${escapeHtml(icon)}" style="width:26px;height:26px;"></i>`;
      titleEl.textContent = title;
      msgEl.textContent = message;

      if (highlight) {
        hiEl.textContent = highlight;
        hiEl.style.display = 'block';
      } else {
        hiEl.style.display = 'none';
      }

      if (Array.isArray(receiptRows) && receiptRows.length > 0) {
        receiptEl.innerHTML = receiptRows.map(([k, v]) => `
          <div class="dialog-receipt-row">
            <span>${escapeHtml(k)}</span>
            <span>${escapeHtml(v)}</span>
          </div>
        `).join('');
        receiptEl.style.display = 'flex';
      } else {
        receiptEl.style.display = 'none';
      }

      cancelBtn.style.display = showCancel ? 'inline-flex' : 'none';
      cancelBtn.textContent = cancelText;

      const btnClass = variant === 'danger'
        ? 'btn-danger'
        : variant === 'success'
          ? 'btn-success'
          : 'btn-primary';
      confirmBtn.className = `btn ${btnClass}`;
      confirmBtn.textContent = confirmText;

      const finish = (result) => {
        modal.classList.remove('open');
        confirmBtn.onclick = null;
        cancelBtn.onclick = null;
        if (closeXBtn) closeXBtn.onclick = null;
        _activeDialogResolver = null;
        resolve(result);
      };

      _activeDialogResolver = finish;
      confirmBtn.onclick = () => finish(true);
      cancelBtn.onclick = () => finish(false);
      if (closeXBtn) closeXBtn.onclick = () => finish(false);

      modal.classList.add('open');
      refreshIcons();
      setTimeout(() => confirmBtn.focus(), 40);
    });
  }

  function showConfirmDialog(options) {
    return openCustomDialog(Object.assign({ showCancel: true }, options));
  }

  function showResultDialog(options) {
    return openCustomDialog(Object.assign({
      showCancel: false,
      confirmText: 'รับทราบ',
      variant: 'success',
      icon: 'check-circle-2'
    }, options));
  }

  function copyText(text, label) {
    const value = String(text || '').trim();
    if (!value) return;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(value)
        .then(() => showToast(`คัดลอก${label || 'ข้อมูล'} "${value}" แล้ว`, 'success'))
        .catch(() => fallbackCopy(value, label));
    } else {
      fallbackCopy(value, label);
    }
  }

  function fallbackCopy(value, label) {
    const ta = document.createElement('textarea');
    ta.value = value;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand('copy');
      showToast(`คัดลอก${label || 'ข้อมูล'} "${value}" แล้ว`, 'success');
    } catch (e) {
      showToast('ไม่สามารถคัดลอกได้อัตโนมัติ', 'error');
    }
    ta.remove();
  }

  function refreshIcons() {
    if (typeof lucide !== 'undefined' && lucide.createIcons) {
      lucide.createIcons();
    }
  }

  function getStatusBadgeHtml(status) {
    if (status === 'confirmed') {
      return `<span class="badge badge-confirmed"><i data-lucide="check-circle-2" style="width:12px;height:12px;"></i>${escapeHtml(t('badgeConfirmed'))}</span>`;
    }
    if (status === 'issue') {
      return `<span class="badge badge-issue"><i data-lucide="alert-triangle" style="width:12px;height:12px;"></i>${escapeHtml(t('badgeIssue'))}</span>`;
    }
    return `<span class="badge badge-pending"><i data-lucide="clock" style="width:12px;height:12px;"></i>${escapeHtml(t('badgePending'))}</span>`;
  }

  function getRiskBadgeHtml(risk) {
    if (risk === 'high') return `<span class="badge badge-issue">${escapeHtml(t('riskHigh'))}</span>`;
    if (risk === 'low') return `<span class="badge badge-neutral">${escapeHtml(t('riskLow'))}</span>`;
    return `<span class="badge badge-primary">${escapeHtml(t('riskMed'))}</span>`;
  }

  function getGroupBadgeHtml(groupType) {
    if (groupType === 'safety') return '<span class="badge badge-issue">SAFETY UNIT</span>';
    if (groupType === 'executive') return '<span class="badge badge-primary">MD / SVI</span>';
    return `<span class="badge badge-neutral">${escapeHtml(t('groupErt'))}</span>`;
  }

  // =========================================================================
  // Initialization & Session Restore
  // (Popups can ONLY be closed via their explicit X / action buttons — clicking outside never closes them)
  // =========================================================================
  function initApp() {
    initLanguage();
    refreshIcons();
    window.addEventListener('load', refreshIcons);
    loadInitialData();

    // Keyboard digit support for Numpad PIN entry (Escape intentionally does NOT close popups)
    document.addEventListener('keydown', (e) => {
      const changeModal = document.getElementById('changePinModal');
      if (changeModal && changeModal.classList.contains('open')) {
        if (/^[0-9]$/.test(e.key)) {
          e.preventDefault();
          pressChangePinDigit(e.key);
        } else if (e.key === 'Backspace') {
          e.preventDefault();
          backspaceChangePinDigit();
        }
        return;
      }

      if (AppState.activeView === 'admin' && !AppState.adminUnlocked && !document.querySelector('.modal-backdrop.open')) {
        if (/^[0-9]$/.test(e.key)) {
          e.preventDefault();
          pressPinDigit(e.key);
        } else if (e.key === 'Backspace') {
          e.preventDefault();
          backspacePinDigit();
        }
      }
    });
  }

  async function loadInitialData() {
    setBusy(true, isEn() ? 'Loading Tohoku Solutions data...' : 'กำลังโหลดข้อมูล Tohoku Solutions...', 4);
    try {
      const data = await gasRun('getInitialData', false);
      applyData(data);
      if (AppState.lang === 'en') {
        await ensureEnglishTranslationsLoaded(false);
      }
      setBusy(false);

      // Silently restore Admin session in background (does not block homepage display!)
      const savedPin = sessionStorage.getItem('tohoku_admin_pin');
      if (savedPin && /^\d{6}$/.test(savedPin)) {
        gasRun('verifyAdminPin', savedPin)
          .then(authRes => {
            if (authRes && authRes.valid) {
              setAdminUnlockedState(savedPin, authRes);
            } else {
              sessionStorage.removeItem('tohoku_admin_pin');
            }
          })
          .catch(() => {});
      }
    } catch (err) {
      console.error(err);
      setBusy(false);
      showToast('ไม่สามารถโหลดข้อมูลได้: ' + (err.message || err), 'error');
    }
  }

  async function refreshAllData() {
    setBusy(true, isEn() ? 'Syncing latest data...' : 'กำลังซิงค์ข้อมูลล่าสุด...', 5);
    try {
      AppState.translationsLoaded = false;
      const data = await gasRun('getInitialData', true);
      applyData(data);
      if (AppState.lang === 'en') {
        await ensureEnglishTranslationsLoaded(false);
      }
      showToast(isEn() ? 'Latest data synced successfully' : 'อัพเดตข้อมูลล่าสุดเรียบร้อยแล้ว', 'success');
    } catch (err) {
      showToast('รีเฟรชไม่สำเร็จ: ' + (err.message || err), 'error');
    } finally {
      setBusy(false);
    }
  }

  function applyData(data) {
    if (!data) return;
    AppState.settings = data.settings || {};
    AppState.contacts = data.contacts || [];
    AppState.areas = data.areas || [];
    AppState.measures = data.measures || [];
    AppState.hotlines = data.hotlines || [];
    AppState.criticalEquipment = data.criticalEquipment || [];
    AppState.holidayFlowchart = data.holidayFlowchart || [];
    AppState.downloadFiles = data.downloadFiles || [];
    AppState.inspectionWindow = data.inspectionWindow || { enabled: false, state: 'always_open', isOpen: true, openAt: '', closeAt: '' };
    AppState.logs = data.logs || [];
    AppState.currentUserEmail = data.currentUserEmail || '';

    const lineLinkEl = document.getElementById('ertLineGroupLink');
    if (lineLinkEl) lineLinkEl.href = getLineGroupUrl();

    const orgName = AppState.settings.orgName || 'TOHOKU SOLUTIONS Co., Ltd.';
    const rawCycle = AppState.settings.cycleName || 'มาตรการความปลอดภัยและเครือข่ายฉุกเฉิน ERT';
    const cycleName = tr(rawCycle);
    const revised = AppState.settings.revisedDate || '03 APR 2026';

    document.getElementById('topbarCycleText').textContent = `${orgName} · ${cycleName}`;
    const mobSub = document.getElementById('mobileCycleSub');
    if (mobSub) mobSub.textContent = t('brandSub');
    const sidebarRevEl = document.getElementById('sidebarRevisedText');
    if (sidebarRevEl) sidebarRevEl.textContent = `Revised: ${revised}`;
    const flwRevEl = document.getElementById('flowchartRevisedBadge');
    if (flwRevEl) flwRevEl.textContent = `Issued by SAFETY UNIT · ${revised}`;
    document.getElementById('bannerCycleTitle').textContent = `${orgName} · ${cycleName}`;
    document.getElementById('bannerEmergencyNote').textContent = tr(
      AppState.settings.emergencyNote || 'พบเหตุฉุกเฉิน: ประเมินสถานการณ์ สวม PPE ระงับเหตุเบื้องต้น และแจ้ง SAFETY UNIT (Ext. 136) ทันที'
    );

    const confirmedCount = AppState.areas.filter(a => a.status === 'confirmed').length;
    document.getElementById('navContactCount').textContent = AppState.contacts.length;
    document.getElementById('navAreaProgress').textContent = `${confirmedCount}/${AppState.areas.length}`;
    const navCritEl = document.getElementById('navCriticalCount');
    if (navCritEl) navCritEl.textContent = AppState.criticalEquipment.length;

    // Primary emergency quick call button (Priority #1 Safety Unit)
    const primaryBtn = document.getElementById('primaryEmergencyCallBtn');
    const primaryBtnText = document.getElementById('primaryEmergencyCallText');
    const firstWithPhone = AppState.contacts.find(c => c.groupType === 'safety' && c.phone) || AppState.contacts.find(c => c.phone);
    if (firstWithPhone) {
      primaryBtn.href = sanitizeTelHref(firstWithPhone.phone);
      primaryBtnText.textContent = isEn() ? `Call SAFETY: ${firstWithPhone.phone}` : `โทรด่วน SAFETY: ${firstWithPhone.phone}`;
    } else {
      primaryBtn.href = 'tel:191';
      primaryBtnText.textContent = isEn() ? 'Emergency 191' : 'โทรฉุกเฉิน 191';
    }

    if (AppState.selectedAreaId && !AppState.areas.some(a => a.id === AppState.selectedAreaId)) {
      AppState.selectedAreaId = null;
    }

    populateDeptSuggestions();
    renderAllViews();
  }

  function populateDeptSuggestions() {
    const dl = document.getElementById('deptSuggestions');
    if (!dl) return;
    const seen = {};
    const options = [];
    (AppState.areas || []).forEach(a => {
      const code = String(a.areaCode || '').trim();
      const dept = String(a.department || '').trim();
      const name = String(a.areaName || '').trim();
      if (code && !seen[code.toUpperCase()]) {
        seen[code.toUpperCase()] = true;
        options.push({
          value: code,
          label: dept && dept.toUpperCase() !== code.toUpperCase() ? `${dept} · ${name}` : name
        });
      }
      if (dept && !seen[dept.toUpperCase()]) {
        seen[dept.toUpperCase()] = true;
        options.push({ value: dept, label: dept });
      }
    });
    dl.innerHTML = options.map(o =>
      `<option value="${escapeHtml(o.value)}">${escapeHtml(o.label)}</option>`
    ).join('');
  }

  function renderAllViews() {
    renderDashboard();
    renderContactsView();
    renderFlowchartView();
    renderHotlinesView();
    renderSafetyView();
    renderCriticalEquipmentView();
    renderAdminView();
    refreshIcons();
  }

  // =========================================================================
  // Navigation & Sub-tabs
  // =========================================================================
  function switchView(viewName) {
    AppState.activeView = viewName;

    document.querySelectorAll('.view-section').forEach(el => {
      el.classList.toggle('active', el.id === `view-${viewName}`);
    });

    document.querySelectorAll('.nav-item, .mobile-nav-btn').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.view === viewName);
    });

    document.getElementById('topbarTitle').textContent = getViewTitle(viewName);
    if (viewName === 'admin' && !AppState.adminUnlocked) {
      clearPinInput();
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
    refreshIcons();

    if (viewName === 'safety' && isInspectionWindowLocked()) {
      showSafetyClosedPopup();
    }
  }

  function switchContactSubtab(tab) {
    AppState.activeContactSubtab = tab;
    document.querySelectorAll('[data-contacttab]').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.contacttab === tab);
    });
    ['network', 'flowchart', 'hotlines'].forEach(id => {
      document.getElementById(`contacttab-${id}`)?.classList.toggle('active', id === tab);
    });
    refreshIcons();
  }

  function getLineGroupUrl() {
    return (AppState.settings && AppState.settings.lineGroupUrl) ? AppState.settings.lineGroupUrl : 'https://line.me/ti/g/3rMqa9aCUX';
  }

  function copyLineGroupUrl() {
    copyText(getLineGroupUrl(), 'ลิงก์กลุ่ม LINE ');
  }

  function openAdminFlowchartTab() {
    switchView('admin');
    if (AppState.adminUnlocked) {
      switchAdminSubtab('flowchart');
    }
  }

  function switchAdminSubtab(subtab) {
    AppState.activeAdminSubtab = subtab;
    document.querySelectorAll('[data-admintab]').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.admintab === subtab);
    });
    ['contacts', 'flowchart', 'areas', 'measures', 'files', 'logs', 'settings'].forEach(id => {
      document.getElementById(`admintab-${id}`)?.classList.toggle('active', id === subtab);
    });
    refreshIcons();
  }

  function openAreaForInspection(areaId) {
    switchView('safety');
    selectArea(areaId, true);
  }

  function openCriticalEquipmentTab() {
    switchView('critical');
  }

  // =========================================================================
  // 6-DIGIT NUMPAD PIN LOGIN (Instant Auto-Unlock on 6th Digit)
  // =========================================================================
  function pressPinDigit(digit) {
    if (AppState.pinVerifying || AppState.adminUnlocked) return;
    if (AppState.pinBuffer.length >= 6) return;

    AppState.pinBuffer += String(digit);
    updatePinDotsUI('normal');

    if (AppState.pinBuffer.length === 6) {
      verifyEnteredPin();
    }
  }

  function backspacePinDigit() {
    if (AppState.pinVerifying || AppState.adminUnlocked) return;
    if (!AppState.pinBuffer.length) return;
    AppState.pinBuffer = AppState.pinBuffer.slice(0, -1);
    updatePinDotsUI('normal');
  }

  function clearPinInput() {
    if (AppState.pinVerifying) return;
    AppState.pinBuffer = '';
    updatePinDotsUI('normal');
    const msg = document.getElementById('pinStatusMsg');
    if (msg) {
      msg.className = 'pin-status-msg';
      msg.textContent = 'กรุณากดรหัส PIN 6 หลัก';
    }
    const icon = document.getElementById('pinLockIcon');
    if (icon) icon.className = 'pin-lock-icon';
  }

  function updatePinDotsUI(mode) {
    const container = document.getElementById('pinDotsContainer');
    if (!container) return;
    const dots = container.querySelectorAll('.pin-dot');
    dots.forEach((dot, idx) => {
      dot.className = 'pin-dot';
      if (idx < AppState.pinBuffer.length) {
        dot.classList.add(mode === 'error' ? 'error' : mode === 'success' ? 'success' : 'filled');
      }
    });
  }

  async function verifyEnteredPin() {
    AppState.pinVerifying = true;
    const enteredPin = AppState.pinBuffer;
    const msg = document.getElementById('pinStatusMsg');
    const dotsWrap = document.getElementById('pinDotsContainer');
    const icon = document.getElementById('pinLockIcon');

    msg.className = 'pin-status-msg';
    msg.textContent = 'กำลังตรวจสอบรหัส PIN...';

    try {
      const res = await gasRun('verifyAdminPin', enteredPin);
      if (res && res.valid) {
        updatePinDotsUI('success');
        if (icon) icon.className = 'pin-lock-icon success';
        msg.className = 'pin-status-msg success';
        msg.textContent = 'รหัส PIN ถูกต้อง · กำลังเข้าสู่ระบบแอดมิน...';

        setTimeout(() => {
          AppState.pinVerifying = false;
          AppState.pinBuffer = '';
          sessionStorage.setItem('tohoku_admin_pin', enteredPin);
          setAdminUnlockedState(enteredPin, res);
          showToast('เข้าสู่ระบบแอดมินเรียบร้อยแล้ว', 'success');
        }, 280);
      } else {
        updatePinDotsUI('error');
        if (icon) icon.className = 'pin-lock-icon error';
        msg.className = 'pin-status-msg error';
        msg.textContent = 'รหัส PIN ไม่ถูกต้อง กรุณาลองใหม่อีกครั้ง';
        dotsWrap.classList.remove('shake');
        void dotsWrap.offsetWidth;
        dotsWrap.classList.add('shake');

        setTimeout(() => {
          AppState.pinVerifying = false;
          AppState.pinBuffer = '';
          updatePinDotsUI('normal');
          if (icon) icon.className = 'pin-lock-icon';
        }, 620);
      }
    } catch (err) {
      AppState.pinVerifying = false;
      AppState.pinBuffer = '';
      updatePinDotsUI('normal');
      showToast('ตรวจสอบ PIN ไม่สำเร็จ: ' + (err.message || err), 'error');
    }
  }




  function setAdminUnlockedState(pin, dbInfo) {
    AppState.adminUnlocked = true;
    AppState.adminPin = pin;
    AppState.adminDbInfo = dbInfo;
    updateAdminIndicators();
    renderDashboard();
    renderContactsView();
    renderCriticalEquipmentView();
    renderAdminView();
    refreshIcons();
  }

  function lockAdminSession() {
    AppState.adminUnlocked = false;
    AppState.adminPin = '';
    AppState.adminDbInfo = null;
    AppState.pinBuffer = '';
    sessionStorage.removeItem('tohoku_admin_pin');
    updateAdminIndicators();
    renderDashboard();
    renderContactsView();
    renderCriticalEquipmentView();
    renderAdminView();
    clearPinInput();
    showToast('ล็อกออกจากระบบแอดมินแล้ว', 'info');
    refreshIcons();
  }

  function updateAdminIndicators() {
    const link = document.getElementById('footerAdminLink');
    const icon = document.getElementById('footerAdminIcon');
    const txt = document.getElementById('footerAdminText');
    if (txt) txt.textContent = t('footerAdmin');
    if (AppState.adminUnlocked) {
      if (link) link.classList.add('unlocked');
      if (icon) icon.setAttribute('data-lucide', 'unlock');
    } else {
      if (link) link.classList.remove('unlocked');
      if (icon) icon.setAttribute('data-lucide', 'lock');
    }
  }

  // =========================================================================
  // CHANGE PIN WITH NUMPAD MODAL & RESET PIN TO DEFAULT (122333)
  // =========================================================================
  function openChangePinModal() {
    resetChangePinFlow();
    document.getElementById('changePinModal').classList.add('open');
    refreshIcons();
  }

  function resetChangePinFlow() {
    AppState.changePinStep = 1;
    AppState.changePinFirst = '';
    AppState.changePinBuffer = '';
    document.getElementById('changePinStepSub').textContent = 'ขั้นตอนที่ 1/2 · กรอกรหัส PIN ใหม่ 6 หลัก';
    const msg = document.getElementById('changePinMsg');
    msg.className = 'pin-status-msg';
    msg.textContent = 'กดรหัส PIN ใหม่ 6 หลักที่ต้องการตั้ง';
    updateChangePinDotsUI('normal');
  }

  function updateChangePinDotsUI(mode) {
    const container = document.getElementById('changePinDots');
    if (!container) return;
    container.querySelectorAll('.pin-dot').forEach((dot, idx) => {
      dot.className = 'pin-dot';
      if (idx < AppState.changePinBuffer.length) {
        dot.classList.add(mode === 'error' ? 'error' : mode === 'success' ? 'success' : 'filled');
      }
    });
  }

  function pressChangePinDigit(digit) {
    if (AppState.changePinBuffer.length >= 6) return;
    AppState.changePinBuffer += String(digit);
    updateChangePinDotsUI('normal');

    if (AppState.changePinBuffer.length === 6) {
      if (AppState.changePinStep === 1) {
        AppState.changePinFirst = AppState.changePinBuffer;
        AppState.changePinStep = 2;
        setTimeout(() => {
          AppState.changePinBuffer = '';
          updateChangePinDotsUI('normal');
          document.getElementById('changePinStepSub').textContent = 'ขั้นตอนที่ 2/2 · ยืนยันรหัส PIN ใหม่อีกครั้ง';
          const msg = document.getElementById('changePinMsg');
          msg.className = 'pin-status-msg';
          msg.textContent = 'กรอกรหัส PIN ใหม่ 6 หลักซ้ำอีกครั้งเพื่อยืนยัน';
        }, 160);
      } else {
        const confirmPin = AppState.changePinBuffer;
        if (confirmPin !== AppState.changePinFirst) {
          updateChangePinDotsUI('error');
          const dotsWrap = document.getElementById('changePinDots');
          dotsWrap.classList.remove('shake');
          void dotsWrap.offsetWidth;
          dotsWrap.classList.add('shake');
          const msg = document.getElementById('changePinMsg');
          msg.className = 'pin-status-msg error';
          msg.textContent = 'รหัส PIN ทั้งสองครั้งไม่ตรงกัน กรุณาลองใหม่';
          setTimeout(() => resetChangePinFlow(), 700);
        } else {
          submitNewAdminPin(confirmPin);
        }
      }
    }
  }

  function backspaceChangePinDigit() {
    if (!AppState.changePinBuffer.length) return;
    AppState.changePinBuffer = AppState.changePinBuffer.slice(0, -1);
    updateChangePinDotsUI('normal');
  }

  async function submitNewAdminPin(newPin) {
    updateChangePinDotsUI('success');
    const msg = document.getElementById('changePinMsg');
    msg.className = 'pin-status-msg success';
    msg.textContent = 'กำลังบันทึกรหัส PIN ใหม่...';

    try {
      await gasRun('changeAdminPin', AppState.adminPin, newPin);
      AppState.adminPin = newPin;
      sessionStorage.setItem('tohoku_admin_pin', newPin);
      closeModal('changePinModal');
      await showResultDialog({
        variant: 'success',
        icon: 'key-round',
        title: 'เปลี่ยนรหัส PIN เรียบร้อยแล้ว',
        message: 'รหัส PIN ใหม่ถูกบันทึกในระบบแล้ว สามารถใช้รหัสใหม่เข้าสู่ระบบแอดมินได้ทันที',
        confirmText: 'เรียบร้อย'
      });
    } catch (err) {
      closeModal('changePinModal');
      showToast('เปลี่ยนรหัส PIN ไม่สำเร็จ: ' + (err.message || err), 'error');
    }
  }

  async function handleResetPinToDefault() {
    const ok = await showConfirmDialog({
      variant: 'warning',
      icon: 'rotate-ccw',
      title: 'รีเซ็ตรหัส PIN เป็นค่าเริ่มต้น',
      message: 'ต้องการรีเซ็ตรหัส PIN สำหรับเข้าสู่ระบบแอดมินกลับไปเป็นค่าเริ่มต้นใช่หรือไม่?',
      highlight: 'รหัส PIN ค่าเริ่มต้น: 122333',
      confirmText: 'ยืนยันรีเซ็ต PIN',
      cancelText: 'ยกเลิก'
    });
    if (!ok) return;

    setBusy(true, 'กำลังรีเซ็ตรหัส PIN...');
    try {
      await gasRun('resetAdminPin', AppState.adminPin);
      AppState.adminPin = '122333';
      sessionStorage.setItem('tohoku_admin_pin', '122333');
      setBusy(false);
      await showResultDialog({
        variant: 'success',
        icon: 'check-circle-2',
        title: 'รีเซ็ตรหัส PIN สำเร็จ',
        message: 'รหัส PIN แอดมินถูกตั้งกลับเป็นค่าเริ่มต้นเรียบร้อยแล้ว',
        highlight: 'รหัส PIN ปัจจุบัน: 122333',
        confirmText: 'รับทราบ'
      });
    } catch (err) {
      setBusy(false);
      showToast('รีเซ็ต PIN ไม่สำเร็จ: ' + (err.message || err), 'error');
    }
  }

  // =========================================================================
  // VIEW 1: DASHBOARD & HOLIDAY SAFETY FLOWCHART RENDERING
  // =========================================================================
  function renderHolidayFlowchart() {
    const container = document.getElementById('dashboardHolidayFlowchart');
    if (!container) return;

    const editBtn = document.getElementById('dashEditFlowchartBtn');
    if (editBtn) {
      editBtn.style.display = AppState.adminUnlocked ? 'inline-flex' : 'none';
    }

    const titleEn = AppState.settings.flowchartTitleEn || 'Safety measures during the long holiday';
    const titleTh = AppState.settings.flowchartTitleTh || 'มาตรการความปลอดภัยช่วงวันหยุดยาว';

    // Group cards by branchOrder (1, 2, 3...)
    const branchMap = {};
    const branchOrderList = [];
    AppState.holidayFlowchart.forEach(item => {
      const key = `${item.branchOrder}`;
      if (!branchMap[key]) {
        branchMap[key] = {
          branchOrder: item.branchOrder,
          branchTitle: item.branchTitle,
          items: []
        };
        branchOrderList.push(key);
      }
      branchMap[key].items.push(item);
    });

    const formatLineHtml = (line) => {
      const displayLine = tr(line);
      const safe = escapeHtml(displayLine);
      const low = String(line || '').toLowerCase();
      const isAccent = ['ภายใน', 'apr-', 'dec-', 'ความผิดวินัยร้ายแรง', 'attachment', 'within', 'deadline'].some(k => low.indexOf(k) !== -1);
      if (isAccent) {
        return `<div class="hf-line-accent">${safe}</div>`;
      }
      return `<div>${safe}</div>`;
    };

    const actionButtonHtml = (card) => {
      const actionLink = card.actionLink || '';
      const rawCustom = String(card.actionLabel || '').trim();
      const customLabel = rawCustom ? tr(rawCustom) : '';
      if (actionLink === 'critical') {
        const lbl = customLabel || (isEn() ? 'Register Critical Equipment (24/7)' : 'แจ้งเครื่องจักรเปิดตลอด (Critical Equipment)');
        return `<button type="button" class="hf-action-btn" onclick="openCriticalEquipmentTab()"><i data-lucide="cpu" style="width:13px;height:13px;"></i><span>${escapeHtml(lbl)}</span></button>`;
      }
      if (actionLink === 'ert') {
        const lbl = customLabel || (isEn() ? 'Open ERT Emergency Flowchart' : 'เปิดแผนผังติดต่อฉุกเฉิน ERT');
        return `<button type="button" class="hf-action-btn" style="color:#b91c1c; border-color:#fecaca;" onclick="switchView('contacts'); switchContactSubtab('flowchart');"><i data-lucide="phone-call" style="width:13px;height:13px;"></i><span>${escapeHtml(lbl)}</span></button>`;
      }
      if (actionLink === 'safety') {
        const lbl = customLabel || (isEn() ? 'Confirm Area Safety' : 'ตรวจยืนยันความปลอดภัยพื้นที่');
        return `<button type="button" class="hf-action-btn" onclick="switchView('safety');"><i data-lucide="clipboard-check" style="width:13px;height:13px;"></i><span>${escapeHtml(lbl)}</span></button>`;
      }
      if (actionLink === 'external') {
        const url = String(card.actionUrl || '').trim();
        if (!isHttpUrl(url)) return '';
        const lbl = customLabel || (isEn() ? 'Open External Link' : 'เปิดลิงก์ภายนอก');
        return `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer" class="hf-action-btn"><i data-lucide="external-link" style="width:13px;height:13px;"></i><span>${escapeHtml(lbl)}</span></a>`;
      }
      return '';
    };

    container.innerHTML = `
      <div class="hf-root-node">
        <div class="hf-root-en">${escapeHtml(titleEn)}</div>
        ${isEn() ? '' : `<div class="hf-root-th">${escapeHtml(titleTh)}</div>`}
      </div>
      <div class="hf-tree-stem"></div>
      <div class="hf-tree-bar"></div>
      <div class="hf-branches-grid">
        ${branchOrderList.map(k => {
          const b = branchMap[k];
          return `
            <div class="hf-branch-col">
              <div class="hf-branch-drop"></div>
              <div class="hf-branch-pill">${escapeHtml(tr(b.branchTitle))}</div>
              <div class="hf-cards-stack">
                ${b.items.map(card => {
                  const lines = String(card.contentLines || '').split(/\r?\n/).filter(l => l.trim() !== '');
                  return `
                    <div class="hf-item-card hf-theme-${escapeHtml(card.cardTheme || 'green')}">
                      <div class="hf-item-head">${escapeHtml(tr(card.cardTitle))}</div>
                      <div class="hf-item-body">
                        ${lines.map(formatLineHtml).join('')}
                        ${actionButtonHtml(card)}
                      </div>
                    </div>
                  `;
                }).join('')}
              </div>
            </div>
          `;
        }).join('')}
      </div>
    `;
  }

  function getDocFileIconMeta(fileName, mimeType) {
    const lowName = String(fileName || '').toLowerCase();
    const lowMime = String(mimeType || '').toLowerCase();
    if (lowMime.indexOf('pdf') !== -1 || lowName.endsWith('.pdf')) {
      return { icon: 'file-text', cls: 'doc-pdf' };
    }
    if (lowMime.indexOf('image/') === 0 || /\.(png|jpe?g|webp|gif)$/i.test(lowName)) {
      return { icon: 'image', cls: 'doc-img' };
    }
    if (lowMime.indexOf('spreadsheet') !== -1 || lowMime.indexOf('excel') !== -1 || /\.(xlsx?|csv)$/i.test(lowName)) {
      return { icon: 'file-spreadsheet', cls: 'doc-sheet' };
    }
    return { icon: 'file', cls: 'doc-default' };
  }

  function renderDashboardDownloads() {
    const section = document.getElementById('dashboardDownloadsSection');
    const listEl = document.getElementById('dashboardDownloadsList');
    if (!section || !listEl) return;

    const files = AppState.downloadFiles || [];
    if (!files.length) {
      section.style.display = 'none';
      return;
    }

    const en = isEn();
    section.style.display = 'block';
    listEl.innerHTML = `<div class="downloads-list">${files.map(f => {
      const meta = getDocFileIconMeta(f.fileName, f.mimeType);
      const dlHref = isSafeFileHref(f.downloadUrl) ? f.downloadUrl : (isSafeFileHref(f.viewUrl) ? f.viewUrl : '#');
      const viewHref = isSafeFileHref(f.viewUrl) ? f.viewUrl : dlHref;
      return `
        <div class="download-item">
          <div class="download-item-left">
            <div class="download-file-icon ${meta.cls}">
              <i data-lucide="${meta.icon}" style="width:20px;height:20px;"></i>
            </div>
            <div class="download-item-info">
              <div class="download-item-title">${escapeHtml(tr(f.title))}</div>
              ${f.description ? `<div style="font-size:12.5px; color:var(--text-secondary); margin-top:2px;">${escapeHtml(tr(f.description))}</div>` : ''}
              <div class="download-item-meta">
                ${f.fileName ? `<span>${escapeHtml(f.fileName)}</span>` : ''}
                ${f.fileSize ? `<span>· ${escapeHtml(f.fileSize)}</span>` : ''}
                ${f.uploadedAt ? `<span>· ${escapeHtml(f.uploadedAt)}</span>` : ''}
              </div>
            </div>
          </div>
          <div class="download-item-actions">
            ${viewHref !== '#' ? `
              <a href="${escapeHtml(viewHref)}" target="_blank" rel="noopener noreferrer" class="btn btn-outline btn-sm">
                <i data-lucide="external-link" style="width:14px;height:14px;"></i>
                <span>${en ? 'View' : 'เปิดดู'}</span>
              </a>
            ` : ''}
            ${dlHref !== '#' ? `
              <a href="${escapeHtml(dlHref)}" target="_blank" rel="noopener noreferrer" class="btn btn-primary btn-sm">
                <i data-lucide="download" style="width:14px;height:14px;"></i>
                <span>${en ? 'Download' : 'ดาวน์โหลด'}</span>
              </a>
            ` : ''}
          </div>
        </div>
      `;
    }).join('')}</div>`;
  }

  function renderDashboard() {
    renderHolidayFlowchart();
    renderDashboardDownloads();

    const totalAreas = AppState.areas.length;
    const confirmed = AppState.areas.filter(a => a.status === 'confirmed').length;
    const issues = AppState.areas.filter(a => a.status === 'issue').length;
    const pending = totalAreas - confirmed - issues;
    const pct = totalAreas > 0 ? Math.round((confirmed / totalAreas) * 100) : 0;

    document.getElementById('kpiConfirmed').textContent = `${confirmed} / ${totalAreas}`;
    document.getElementById('kpiConfirmedPct').textContent = `${t('progressLabel')} ${pct}%`;
    document.getElementById('kpiPendingAndIssues').textContent = issues;
    document.getElementById('kpiIssueDetail').textContent = issues > 0
      ? (isEn() ? `${issues} dept(s) with issues · Click to view` : `พบข้อบกพร่อง ${issues} แผนก · คลิกเพื่อดูรายการ`)
      : (isEn() ? 'No issues found' : 'ไม่พบข้อบกพร่องในขณะนี้');
    document.getElementById('kpiContacts').textContent = AppState.contacts.length;
    document.getElementById('kpiCriticalEq').textContent = AppState.criticalEquipment.length;

    // Quick Hotlines strip (top 5 key local numbers)
    const quickBar = document.getElementById('dashboardQuickHotlines');
    const featured = AppState.hotlines.slice(0, 5);
    quickBar.innerHTML = featured.map(h => {
      const iconName = h.category === 'police' ? 'shield-alert' : h.category === 'fire' ? 'flame' : h.category === 'medical' ? 'heart-pulse' : 'building-2';
      const iconColor = h.category === 'fire' ? '#ea580c' : h.category === 'industrial' ? '#2563eb' : '#dc2626';
      const label = isEn() ? (h.nameEn || h.nameTh) : h.nameTh;
      return `
        <a href="${sanitizeTelHref(h.phonePrimary)}" target="_top" class="hotline-chip">
          <i data-lucide="${iconName}" style="width:15px;height:15px;color:${iconColor};"></i>
          <span>${escapeHtml(label)}</span>
          <span class="hotline-num">${escapeHtml(h.phonePrimary)}</span>
        </a>
      `;
    }).join('') + `
      <button type="button" class="hotline-chip" style="cursor:pointer;" onclick="switchView('contacts'); switchContactSubtab('hotlines');">
        <i data-lucide="list" style="width:14px;height:14px;color:var(--primary);"></i>
        <span>${escapeHtml(t('allHotlines'))} (${AppState.hotlines.length})</span>
      </button>
    `;

    // Optional dashboard summary lists (guarded if removed from homepage)
    const areaWrap = document.getElementById('dashAreaStatusList');
    if (areaWrap) {
      const activeCount = AppState.measures.filter(m => m.active).length || 1;
      areaWrap.innerHTML = AppState.areas.map(area => {
        const total = area.totalCount || activeCount;
        const passed = area.passedCount || 0;
        const barPct = Math.min(100, Math.round((passed / total) * 100));
        return `
          <div onclick="openAreaForInspection('${escapeJsStr(area.id)}')" style="padding: 11px 14px; border: 1px solid var(--border); border-radius: 10px; margin-bottom: 9px; cursor: pointer; transition: border-color 0.15s;" onmouseover="this.style.borderColor='#93c5fd'" onmouseout="this.style.borderColor='var(--border)'">
            <div style="display:flex; align-items:flex-start; justify-content:space-between; gap:10px;">
              <div style="min-width:0;">
                <div style="font-weight:700; font-size:13.5px;">
                  <span style="color:var(--primary); margin-right:6px;">${escapeHtml(area.areaCode)}</span>${escapeHtml(tr(area.areaName))}
                </div>
                <div style="font-size:12px; color:var(--text-muted); margin-top:2px;">
                  PIC: ${escapeHtml(area.ownerName)} ${area.lastCheckedAt ? `· ${isEn() ? 'Confirmed' : 'ยืนยันเมื่อ'} ${escapeHtml(area.lastCheckedAt)}` : ''}
                </div>
              </div>
              ${getStatusBadgeHtml(area.status)}
            </div>
            <div class="progress-wrap" style="margin-top:8px;">
              <div class="progress-track">
                <div class="progress-fill ${escapeHtml(area.status)}" style="width:${area.status === 'confirmed' ? 100 : barPct}%;"></div>
              </div>
            </div>
          </div>
        `;
      }).join('') || '<div class="empty-state">ยังไม่มีข้อมูลพื้นที่ทำงาน</div>';
    }

    const contactWrap = document.getElementById('dashTopContactsList');
    if (contactWrap) {
      const topContacts = AppState.contacts.filter(c => c.groupType === 'safety' || c.groupType === 'executive').slice(0, 5);
      contactWrap.innerHTML = topContacts.map(c => `
        <div style="padding: 12px 14px; border: 1px solid var(--border); border-radius: 10px; margin-bottom: 10px;">
          <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap;">
            ${getGroupBadgeHtml(c.groupType)}
            ${c.ext && c.ext !== '-' ? `<span class="ext-badge">Ext. ${escapeHtml(c.ext)}</span>` : ''}
          </div>
          <div style="font-weight:700; font-size:14px; margin-top:6px;">${escapeHtml(c.fullName)}</div>
          <div style="font-size:12px; color:var(--text-secondary);">${escapeHtml(tr(c.role))}</div>
          ${c.phone ? `
            <div style="display:flex; gap:8px; margin-top:9px; flex-wrap:wrap;">
              <a href="${sanitizeTelHref(c.phone)}" target="_top" class="call-action-btn" style="padding:7px 12px; font-size:12.5px; flex:1;">
                <i data-lucide="phone" style="width:14px;height:14px;"></i>
                <span>${escapeHtml(c.phone)}</span>
              </a>
              ${c.email ? `
                <a href="${buildMailtoHref(c.email)}" target="_top" class="email-action-btn" style="padding:7px 11px; font-size:12.5px;">
                  <img class="simple-icon simple-icon-sm" src="https://cdn.simpleicons.org/gmail/EA4335" alt="Gmail" onerror="this.style.display='none'">
                  <span>${isEn() ? 'Email' : 'อีเมล'}</span>
                </a>
              ` : ''}
            </div>
          ` : `<div style="font-size:12px; color:var(--text-muted); margin-top:6px;">${escapeHtml(tr(c.note || ''))}</div>`}
        </div>
      `).join('') || '<div class="empty-state">ยังไม่มีรายชื่อผู้ติดต่อฉุกเฉิน</div>';
    }
  }

  // =========================================================================
  // VIEW 2: EMERGENCY CONTACTS, FLOWCHART & LOCAL HOTLINES
  // =========================================================================
  function setContactGroupFilter(group) {
    AppState.contactGroupFilter = group;
    document.querySelectorAll('#contactGroupFilters .filter-pill').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.group === group);
    });
    renderContactsView();
  }

  function renderContactsView() {
    const query = (document.getElementById('contactSearchInput')?.value || '').trim().toLowerCase();

    const filtered = AppState.contacts.filter(c => {
      if (AppState.contactGroupFilter !== 'all' && c.groupType !== AppState.contactGroupFilter) return false;
      if (!query) return true;
      const hay = `${c.levelLabel} ${c.fullName} ${c.role} ${c.department} ${c.ext} ${c.zone} ${c.phone} ${c.email}`.toLowerCase();
      return hay.includes(query);
    });

    const container = document.getElementById('contactsEscalationList');
    if (filtered.length === 0) {
      container.innerHTML = `
        <div class="card">
          <div class="empty-state">
            <i data-lucide="search-x"></i>
            <div style="font-weight:600; color:var(--text);">ไม่พบรายชื่อผู้ติดต่อที่ค้นหา</div>
          </div>
        </div>
      `;
      refreshIcons();
      return;
    }

    // Group cleanly into ordered sections: SAFETY UNIT -> EXECUTIVE -> each Department (No priority numbers!)
    const sections = [];
    const safetyList = filtered.filter(c => c.groupType === 'safety');
    const execList = filtered.filter(c => c.groupType === 'executive');
    const networkList = filtered.filter(c => c.groupType !== 'safety' && c.groupType !== 'executive');

    if (safetyList.length) {
      sections.push({
        key: 'safety',
        cls: 'section-safety',
        icon: 'shield-alert',
        title: isEn() ? 'SAFETY UNIT' : 'SAFETY UNIT (หน่วยงานความปลอดภัย)',
        subtitle: isEn() ? `${safetyList.length} members` : `${safetyList.length} ท่าน`,
        items: safetyList
      });
    }

    if (execList.length) {
      sections.push({
        key: 'exec',
        cls: 'section-exec',
        icon: 'briefcase',
        title: isEn() ? 'MANAGING DIRECTOR & SVI' : 'MANAGING DIRECTOR & SVI (ผู้บริหาร)',
        subtitle: isEn() ? `${execList.length} members` : `${execList.length} ท่าน`,
        items: execList
      });
    }

    if (networkList.length) {
      const deptOrder = [];
      const deptMap = {};
      networkList.forEach(c => {
        const deptName = (c.department || 'ERT NETWORK').trim();
        if (!deptMap[deptName]) {
          deptMap[deptName] = [];
          deptOrder.push(deptName);
        }
        deptMap[deptName].push(c);
      });
      deptOrder.forEach(deptName => {
        sections.push({
          key: deptName,
          cls: '',
          icon: 'building-2',
          title: deptName,
          subtitle: isEn() ? `${deptMap[deptName].length} members` : `${deptMap[deptName].length} ท่าน`,
          items: deptMap[deptName]
        });
      });
    }

    container.innerHTML = sections.map(sec => `
      <div class="ert-section ${sec.cls}">
        <div class="ert-section-head">
          <div class="ert-section-title">
            <i data-lucide="${sec.icon}" style="width:15px;height:15px;"></i>
            <span>${escapeHtml(sec.title)}</span>
          </div>
          <span class="badge badge-neutral" style="background:rgba(255,255,255,0.8);">${escapeHtml(sec.subtitle)}</span>
        </div>
        <div class="ert-grid">
          ${sec.items.map(c => `
            <div class="ert-person-card">
              <div class="ert-person-info">
                <div class="ert-person-name">${escapeHtml(c.fullName)}</div>
                <div class="ert-person-sub">
                  ${c.ext && c.ext !== '-' ? `<span class="ert-ext-pill">Ext. ${escapeHtml(c.ext)}</span>` : ''}
                  <span>${escapeHtml(tr(c.role || c.department || ''))}</span>
                  ${c.email ? `<span style="color:var(--primary); word-break:break-all;">· ${escapeHtml(c.email)}</span>` : ''}
                </div>
              </div>
              <div class="ert-quick-actions">
                ${c.phone ? `
                  <a href="${sanitizeTelHref(c.phone)}" target="_top" class="ert-call-pill" title="${isEn() ? 'Call' : 'โทรออก'} ${escapeHtml(c.phone)}">
                    <i data-lucide="phone-call" style="width:14px;height:14px;"></i>
                    <span>${escapeHtml(c.phone)}</span>
                  </a>
                  <button type="button" class="ert-mini-btn" onclick="copyText('${escapeJsStr(c.phone)}', '${isEn() ? ' phone ' : 'เบอร์โทร'}')" title="${isEn() ? 'Copy phone' : 'คัดลอกเบอร์โทร'}">
                    <i data-lucide="copy" style="width:14px;height:14px;"></i>
                  </button>
                ` : `<span class="badge badge-neutral">${isEn() ? 'Via MD' : 'แจ้งผ่าน MD'}</span>`}
                ${c.email ? `
                  <a href="${buildMailtoHref(c.email, `[Tohoku Solutions ERT] แจ้งประสานงานถึง ${c.fullName}`)}" target="_top" class="ert-mini-btn" title="ส่งอีเมล ${escapeHtml(c.email)}">
                    <img class="simple-icon simple-icon-sm" src="https://cdn.simpleicons.org/gmail/EA4335" alt="Gmail" onerror="this.style.display='none'">
                  </a>
                ` : ''}
              </div>
            </div>
          `).join('')}
        </div>
      </div>
    `).join('');

    refreshIcons();
  }

  function renderFlowchartView() {
    const safetyUnit = AppState.contacts.filter(c => c.groupType === 'safety');
    const executives = AppState.contacts.filter(c => c.groupType === 'executive');
    const wrap = document.getElementById('flowchartContainer');
    const en = isEn();

    wrap.innerHTML = `
      <div class="flow-step">
        <div class="flow-step-head">
          <div>
            <span class="flow-step-num">${en ? 'STEP 1 · Initial Detection' : 'STEP 1 · จุดเริ่มต้นเมื่อพบเหตุ'}</span>
            <h3 style="margin:6px 0 0; font-size:15.5px; font-weight:700;">${en ? 'FIRST WITNESS / SECURITY GUARD' : 'FIRST WITNESS (ผู้เห็นเหตุการณ์คนแรก) / SECURITY GUARD (เจ้าหน้าที่ รปภ.)'}</h3>
          </div>
        </div>
        <div class="flow-branch-grid" style="margin-top:8px;">
          <div class="flow-branch-box">
            <div style="font-weight:700; font-size:13px; margin-bottom:6px; color:var(--text);">${en ? 'First Witness' : 'พนักงานผู้เห็นเหตุการณ์คนแรก'}</div>
            <ul class="flow-checklist">
              <li>${en ? 'Assess the situation.' : 'ประเมินสถานการณ์ (Assess the situation)'}</li>
              <li>${en ? 'Wear personal protective equipment (PPE).' : 'สวมใส่อุปกรณ์ป้องกันอันตรายส่วนบุคคล (Wear PPE)'}</li>
              <li>${en ? 'Take initial response measures.' : 'ดำเนินมาตรการตอบสนองเบื้องต้น (Take initial response)'}</li>
              <li><strong>${en ? 'Inform nearby colleagues and your Supervisor.' : 'แจ้งผู้ใกล้เคียง และหัวหน้างาน (Inform Supervisor)'}</strong></li>
            </ul>
          </div>
          <div class="flow-branch-box">
            <div style="font-weight:700; font-size:13px; margin-bottom:6px; color:var(--text);">${en ? 'Security Guard (Office Hours & Overtime)' : 'เจ้าหน้าที่ รปภ. (ทั้งในและนอกเวลาทำการ)'}</div>
            <ul class="flow-checklist">
              <li>${en ? 'Assess the situation and wear PPE.' : 'ประเมินสถานการณ์ และสวมใส่อุปกรณ์ป้องกันอันตรายส่วนบุคคล'}</li>
              <li>${en ? 'Take initial response measures.' : 'ดำเนินมาตรการตอบสนองเบื้องต้น'}</li>
              <li><strong>${en ? 'Inform SAFETY UNIT directly and immediately.' : 'แจ้งหน่วยงานความปลอดภัย (SAFETY UNIT) โดยตรงทันที'}</strong></li>
            </ul>
          </div>
        </div>
      </div>

      <div class="flow-connector"><i data-lucide="arrow-down" style="width:20px;height:20px;"></i></div>

      <div class="flow-step">
        <div class="flow-step-head">
          <div>
            <span class="flow-step-num">${en ? 'STEP 2 · Area Supervisor' : 'STEP 2 · หัวหน้างาน'}</span>
            <h3 style="margin:6px 0 0; font-size:15.5px; font-weight:700;">${en ? 'SUPERVISOR' : 'SUPERVISOR (หัวหน้างานประจำพื้นที่)'}</h3>
          </div>
        </div>
        <ul class="flow-checklist">
          <li>${en ? 'Assess the situation and wear personal protective equipment (PPE).' : 'ประเมินสถานการณ์และสวมใส่อุปกรณ์ป้องกันอันตรายส่วนบุคคล (Wear PPE)'}</li>
          <li>${en ? 'Take initial response measures in the area.' : 'ควบคุมและดำเนินมาตรการตอบสนองเบื้องต้นในพื้นที่'}</li>
          <li><strong>${en ? 'Inform SAFETY UNIT (Internal Ext. 136).' : 'แจ้งรายงานหน่วยงานความปลอดภัย (Inform SAFETY UNIT · Ext. 136)'}</strong></li>
        </ul>
      </div>

      <div class="flow-connector"><i data-lucide="arrow-down" style="width:20px;height:20px;color:var(--danger);"></i></div>

      <div class="flow-step step-safety">
        <div class="flow-step-head">
          <div>
            <span class="flow-step-num">${en ? 'STEP 3 · Primary Coordination' : 'STEP 3 · ศูนย์ประสานงานหลัก'}</span>
            <h3 style="margin:6px 0 0; font-size:16px; font-weight:700; color:#991b1b;">${en ? 'SAFETY UNIT (Internal Ext. 136)' : 'SAFETY UNIT (หน่วยงานความปลอดภัย · เบอร์ภายใน 136)'}</h3>
          </div>
          <a href="${escapeHtml(getLineGroupUrl())}" target="_blank" rel="noopener" class="line-open-btn">
            <img class="simple-icon simple-icon-sm" src="https://cdn.simpleicons.org/line/FFFFFF" alt="LINE" onerror="this.style.display='none'">
            <span>GROUP LINE: ERT OF TOHOKU</span>
            <i data-lucide="external-link" style="width:13px;height:13px;"></i>
          </a>
        </div>

        <div style="display:grid; grid-template-columns:repeat(auto-fill, minmax(230px, 1fr)); gap:10px; margin-bottom:14px;">
          ${safetyUnit.map(c => `
            <div style="background:#fff; border:1px solid var(--danger-border); border-radius:10px; padding:11px 13px;">
              <div style="font-weight:700; font-size:13.5px;">${escapeHtml(c.fullName)}</div>
              <div style="font-size:12px; color:var(--text-muted); margin-top:2px;">Ext. ${escapeHtml(c.ext || '136')}</div>
              ${c.phone ? `
                <a href="${sanitizeTelHref(c.phone)}" target="_top" class="call-action-btn" style="margin-top:8px; width:100%; padding:7px 10px; font-size:12.5px;">
                  <i data-lucide="phone-call" style="width:14px;height:14px;"></i>
                  <span>${escapeHtml(c.phone)}</span>
                </a>
              ` : ''}
            </div>
          `).join('')}
        </div>

        <ul class="flow-checklist">
          <li><strong>${en ? 'Check the situation' : 'ตรวจสอบสถานที่เกิดเหตุ (Check the situation)'}</strong></li>
          <li><strong>${en ? 'Inform members of the Emergency Contact Network' : 'แจ้งรายงานทุกหน่วยงานตามเครือข่าย ERT (Inform Emergency Contact Network)'}</strong></li>
          <li><strong>${en ? 'Inform Managing Director' : 'รายงานกรรมการผู้จัดการ (Inform Managing Director)'}</strong></li>
        </ul>

        <div class="flow-branch-grid">
          <div class="flow-branch-box controllable">
            <div style="font-weight:700; font-size:13px; color:#065f46; margin-bottom:6px;">
              ${en ? '✓ Controllable Cases' : '✓ กรณีควบคุมเหตุได้ (Controllable Cases)'}
            </div>
            <ul class="flow-checklist">
              <li>${en ? 'Control and stop incidents.' : 'ควบคุมและระงับแหล่งที่เกิดเหตุ (Control & stop incidents)'}</li>
              <li>${en ? 'Carry out measures to prevent pollution.' : 'ดำเนินมาตรการป้องกันมลพิษ (Prevent pollution)'}</li>
              <li>${en ? 'Eliminate the source of pollution.' : 'กำจัดแหล่งกำเนิดพิษ (Eliminate source of pollution)'}</li>
              <li>${en ? 'Find the root cause.' : 'ตรวจสอบหาสาเหตุ (Find the root cause)'}</li>
            </ul>
          </div>
          <div class="flow-branch-box uncontrollable">
            <div style="font-weight:700; font-size:13px; color:#991b1b; margin-bottom:6px;">
              ${en ? '⚠ Uncontrollable Cases' : '⚠ กรณีควบคุมไม่ได้ (Uncontrollable Cases)'}
            </div>
            <ul class="flow-checklist">
              <li>${en ? 'Ask for help from outside emergency agencies immediately.' : 'ขอความช่วยเหลือจากหน่วยงานภายนอกทันที (ศูนย์สายด่วน)'}</li>
              <li>${en ? 'Report to relevant government agencies if necessary.' : 'พิจารณาตามความจำเป็นเพื่อรายงานหน่วยงานราชการ'}</li>
            </ul>
            <button type="button" class="btn btn-danger btn-sm" style="margin-top:10px; width:100%;" onclick="switchContactSubtab('hotlines')">
              <i data-lucide="siren"></i>
              <span>${en ? 'Open External Hotlines (Uthai / Rojana)' : 'เปิดศูนย์สายด่วนภายนอก (อุทัย / โรจนะ)'}</span>
            </button>
          </div>
        </div>
      </div>

      <div class="flow-connector"><i data-lucide="arrow-down" style="width:20px;height:20px;color:var(--primary);"></i></div>

      <div class="flow-step step-exec">
        <div class="flow-step-head">
          <div>
            <span class="flow-step-num">${en ? 'STEP 4 · Executive Escalation' : 'STEP 4 · ผู้บริหารสูงสุด'}</span>
            <h3 style="margin:6px 0 0; font-size:15.5px; font-weight:700; color:#1e3a8a;">MANAGING DIRECTOR &amp; SVI ESCALATION</h3>
          </div>
        </div>
        <div style="display:grid; grid-template-columns:repeat(auto-fill, minmax(260px, 1fr)); gap:10px;">
          ${executives.map(c => `
            <div style="background:#fff; border:1px solid var(--primary-border); border-radius:10px; padding:12px 14px;">
              <div style="font-size:11.5px; font-weight:700; color:var(--primary);">${escapeHtml(c.levelLabel)}</div>
              <div style="font-weight:700; font-size:14.5px; margin-top:2px;">${escapeHtml(c.fullName)}</div>
              <div style="font-size:12px; color:var(--text-muted);">${escapeHtml(tr(c.role))} ${c.ext && c.ext !== '-' ? `· Ext. ${escapeHtml(c.ext)}` : ''}</div>
              ${c.phone ? `
                <a href="${sanitizeTelHref(c.phone)}" target="_top" class="call-action-btn" style="margin-top:9px; width:100%; padding:7px 10px; font-size:12.5px;">
                  <i data-lucide="phone-call" style="width:14px;height:14px;"></i>
                  <span>${escapeHtml(c.phone)}</span>
                </a>
              ` : `<div style="font-size:12px; color:var(--text-secondary); margin-top:7px;">${escapeHtml(tr(c.note || 'Report to SVI (If necessary)'))}</div>`}
            </div>
          `).join('')}
        </div>
      </div>
    `;
  }




  function renderHotlinesView() {
    const grid = document.getElementById('localHotlinesGrid');
    const catLabels = {
      police: { text: isEn() ? 'Police / Security' : 'ตำรวจ / ความมั่นคง', cls: 'badge-primary' },
      fire: { text: isEn() ? 'Fire / Rescue' : 'ดับเพลิง / ปภ.', cls: 'badge-issue' },
      medical: { text: isEn() ? 'Ambulance / Hospital' : 'กู้ชีพ / โรงพยาบาล', cls: 'badge-confirmed' },
      industrial: { text: isEn() ? 'Industrial Park' : 'สวนอุตสาหกรรม', cls: 'badge-pending' },
      hazmat: { text: isEn() ? 'Radiation Emergency' : 'เหตุฉุกเฉินทางรังสี', cls: 'badge-issue' }
    };

    grid.innerHTML = AppState.hotlines.map(h => {
      const cat = catLabels[h.category] || { text: isEn() ? 'Hotline' : 'สายด่วน', cls: 'badge-neutral' };
      const primaryName = isEn() ? (h.nameEn || h.nameTh) : h.nameTh;
      const secondaryName = isEn() ? h.nameTh : h.nameEn;
      return `
        <div class="hotline-card">
          <div class="hotline-card-top">
            <div>
              <span class="badge ${cat.cls}" style="margin-bottom:6px;">${cat.text}</span>
              <div style="font-weight:700; font-size:14.5px;">${escapeHtml(primaryName)}</div>
              <div style="font-size:12px; color:var(--text-muted);">${escapeHtml(secondaryName)}</div>
            </div>
          </div>
          ${h.note ? `<div style="font-size:12px; color:var(--text-secondary);">${escapeHtml(tr(h.note))}</div>` : ''}
          <div style="display:flex; gap:8px; flex-wrap:wrap; margin-top:auto; padding-top:4px;">
            <a href="${sanitizeTelHref(h.phonePrimary)}" target="_top" class="call-action-btn" style="flex:1; padding:8px 12px; font-size:13px;">
              <i data-lucide="phone-call" style="width:15px;height:15px;"></i>
              <span>${escapeHtml(h.phonePrimary)}</span>
            </a>
            ${h.phoneSecondary ? `
              <a href="${sanitizeTelHref(h.phoneSecondary)}" target="_top" class="btn btn-outline btn-sm" style="font-variant-numeric:tabular-nums;">
                <i data-lucide="phone" style="width:14px;height:14px;color:var(--success);"></i>
                <span>${escapeHtml(h.phoneSecondary)}</span>
              </a>
            ` : ''}
          </div>
        </div>
      `;
    }).join('') || '<div class="empty-state">ยังไม่มีข้อมูลสายด่วน</div>';
  }

  // =========================================================================
  // VIEW 3: AREA OWNER SAFETY INSPECTION & CRITICAL EQUIPMENT
  // =========================================================================
  function setAreaFilter(filter) {
    AppState.areaFilter = filter;
    document.querySelectorAll('#areaStatusFilters .filter-pill').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.filter === filter);
    });
    renderSafetyView();
  }

  function formatScheduleDateTime(isoStr) {
    const s = String(isoStr || '').trim();
    if (!s) return '-';
    const m = s.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/);
    if (!m) return s.replace('T', ' ');
    const y = Number(m[1]);
    const mo = Number(m[2]);
    const d = Number(m[3]);
    const hh = m[4];
    const mm = m[5];
    const thMonths = ['', 'ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
    const enMonths = ['', 'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    if (isEn()) {
      return `${d} ${enMonths[mo] || m[2]} ${y}, ${hh}:${mm}`;
    }
    return `${d} ${thMonths[mo] || m[2]} ${y + 543} เวลา ${hh}:${mm} น.`;
  }

  function isInspectionWindowLocked() {
    const w = AppState.inspectionWindow;
    return Boolean(w && w.enabled && !w.isOpen);
  }

  async function showSafetyClosedPopup() {
    if (!isInspectionWindowLocked()) return;
    const w = AppState.inspectionWindow || {};
    const en = isEn();
    const openTxt = w.openAt ? formatScheduleDateTime(w.openAt) : '';
    const closeTxt = w.closeAt ? formatScheduleDateTime(w.closeAt) : '';
    const isBefore = w.state === 'before_open';

    const receiptRows = [];
    if (openTxt) receiptRows.push([en ? 'Opens' : 'เวลาเปิดรับ', openTxt]);
    if (closeTxt) receiptRows.push([en ? 'Closes' : 'เวลาปิดรับ', closeTxt]);

    const title = isBefore
      ? (en ? 'Inspection Window Not Open Yet' : 'ยังไม่ถึงช่วงเวลาเปิดตรวจสอบ')
      : (en ? 'Inspection Window Closed' : 'ปิดรับแบบตรวจสอบความปลอดภัยพื้นที่แล้ว');

    const message = isBefore
      ? (en
        ? `Area safety inspection will open on ${openTxt || '-'}.`
        : `ระบบจะเปิดให้ทำแบบยืนยันการตรวจสอบความปลอดภัยพื้นที่ในวันที่ ${openTxt || '-'}`)
      : (en
        ? `Area safety inspection is currently closed (${closeTxt ? 'closed on ' + closeTxt : 'outside scheduled hours'}).`
        : (openTxt
          ? `ขณะนี้อยู่นอกเวลาการเปิดรับแบบตรวจสอบ (ช่วงเวลาที่เปิดรับ: ${openTxt}${closeTxt ? ' ถึง ' + closeTxt : ''})`
          : `ปิดรับแบบยืนยันการตรวจสอบความปลอดภัยพื้นที่แล้ว เมื่อ ${closeTxt || '-'}`));

    await openCustomDialog({
      variant: isBefore ? 'warning' : 'danger',
      icon: isBefore ? 'calendar-clock' : 'lock',
      title,
      message,
      receiptRows: receiptRows.length ? receiptRows : null,
      confirmText: en ? 'Close' : 'ปิด',
      showCancel: false
    });
  }

  function renderSafetyScheduleBanner() {
    const banner = document.getElementById('safetyScheduleBanner');
    if (!banner) return;
    const w = AppState.inspectionWindow;
    if (!w || !w.enabled) {
      banner.style.display = 'none';
      banner.innerHTML = '';
      return;
    }

    const en = isEn();
    const openTxt = w.openAt ? formatScheduleDateTime(w.openAt) : (en ? 'Now' : 'ทันที');
    const closeTxt = w.closeAt ? formatScheduleDateTime(w.closeAt) : (en ? 'No end date' : 'ไม่กำหนดเวลาปิด');
    const rangeLine = en
      ? `Schedule: ${openTxt} – ${closeTxt} (ICT)`
      : `ช่วงเวลาเปิดรับตรวจสอบ: ${openTxt} ถึง ${closeTxt}`;

    let cls = 'sched-open';
    let icon = 'calendar-check-2';
    let title = en ? 'Safety Inspection Window is OPEN' : 'เปิดให้ทำแบบตรวจสอบความปลอดภัยพื้นที่แล้ว';
    let badgeHtml = `<span class="badge badge-confirmed">${en ? 'OPEN' : 'กำลังเปิดรับ'}</span>`;

    if (w.state === 'before_open') {
      cls = 'sched-before';
      icon = 'clock';
      title = en ? 'Inspection Window Not Yet Open' : 'ยังไม่ถึงเวลาเปิดให้ทำแบบตรวจสอบความปลอดภัยพื้นที่';
      badgeHtml = `<span class="badge badge-pending">${en ? 'NOT OPEN YET' : 'รอเปิดระบบ'}</span>`;
    } else if (w.state === 'closed') {
      cls = 'sched-closed';
      icon = 'lock';
      title = en ? 'Safety Inspection Window is CLOSED' : 'ปิดรับการส่งแบบตรวจสอบความปลอดภัยพื้นที่แล้ว';
      badgeHtml = `<span class="badge badge-issue">${en ? 'CLOSED' : 'ปิดรับแล้ว'}</span>`;
    }

    banner.style.display = 'block';
    banner.innerHTML = `
      <div class="schedule-banner ${cls}">
        <div class="schedule-banner-left">
          <div class="schedule-banner-icon">
            <i data-lucide="${icon}" style="width:18px;height:18px;"></i>
          </div>
          <div>
            <div class="schedule-banner-title">${escapeHtml(title)}</div>
            <div class="schedule-banner-sub">${escapeHtml(rangeLine)}</div>
          </div>
        </div>
        ${badgeHtml}
      </div>
    `;
  }

  function getAreaDeptKey(area) {
    return String(area.department || area.areaCode || '').trim();
  }

  function setAreaDeptFilter(dept) {
    AppState.areaDeptFilter = dept || 'all';
    renderSafetyView();
  }

  function renderAreaDeptFilterBar() {
    const bar = document.getElementById('areaDeptBar');
    const wrap = document.getElementById('areaDeptFilters');
    if (!bar || !wrap) return;

    const deptOrder = [];
    const deptCounts = {};
    (AppState.areas || []).forEach(a => {
      const key = getAreaDeptKey(a);
      if (!key) return;
      if (!deptCounts[key]) {
        deptCounts[key] = 0;
        deptOrder.push(key);
      }
      deptCounts[key]++;
    });

    if (deptOrder.length === 0) {
      bar.style.display = 'none';
      return;
    }

    if (AppState.areaDeptFilter !== 'all' && !deptCounts[AppState.areaDeptFilter]) {
      AppState.areaDeptFilter = 'all';
    }

    const en = isEn();
    bar.style.display = 'flex';
    wrap.innerHTML = `
      <button type="button" class="dept-pill ${AppState.areaDeptFilter === 'all' ? 'active' : ''}" onclick="setAreaDeptFilter('all')">
        <span>${en ? 'All' : 'ทั้งหมด'}</span>
        <span class="dept-pill-cnt">${AppState.areas.length}</span>
      </button>
      ${deptOrder.map(dept => `
        <button type="button" class="dept-pill ${AppState.areaDeptFilter === dept ? 'active' : ''}" onclick="setAreaDeptFilter('${escapeJsStr(dept)}')">
          <span>${escapeHtml(dept)}</span>
          <span class="dept-pill-cnt">${deptCounts[dept]}</span>
        </button>
      `).join('')}
    `;
  }

  function renderSafetyView() {
    renderSafetyScheduleBanner();
    renderAreaDeptFilterBar();
    const grid = document.getElementById('safetyAreasGrid');
    const activeMeasures = AppState.measures.filter(m => m.active);
    const totalMeasures = activeMeasures.length || 1;

    const filtered = AppState.areas.filter(a => {
      if (AppState.areaDeptFilter !== 'all' && getAreaDeptKey(a) !== AppState.areaDeptFilter) return false;
      if (AppState.areaFilter === 'all') return true;
      return a.status === AppState.areaFilter;
    });

    if (filtered.length === 0) {
      grid.innerHTML = `
        <div class="card" style="grid-column: 1 / -1;">
          <div class="empty-state">
            <i data-lucide="clipboard-list"></i>
            <div style="font-weight:600; color:var(--text);">${isEn() ? 'No areas match the selected filter' : 'ไม่พบพื้นที่ในหมวดที่เลือก'}</div>
          </div>
        </div>
      `;
    } else {
      grid.innerHTML = filtered.map(area => {
        const isSelected = AppState.selectedAreaId === area.id;
        const total = area.totalCount || totalMeasures;
        const passed = area.passedCount || 0;
        const pct = Math.min(100, Math.round((passed / total) * 100));

        return `
          <div class="area-card ${isSelected ? 'selected' : ''}" onclick="selectArea('${escapeJsStr(area.id)}', true)">
            <div class="area-top">
              <div>
                <span class="area-code">${escapeHtml(area.areaCode)}</span>
                <div class="area-name">${escapeHtml(tr(area.areaName))}</div>
                <div class="area-sub">${escapeHtml(tr(area.building))}${area.department ? ` · ${escapeHtml(area.department)}` : ''}</div>
              </div>
              ${getStatusBadgeHtml(area.status)}
            </div>

            <div class="progress-wrap">
              <div class="progress-meta">
                <span>${isEn() ? 'Safety Compliance' : 'ผลการปฏิบัติตามมาตรการ'}</span>
                <span>${passed} / ${total} ${isEn() ? 'items' : 'ข้อ'} (${pct}%)</span>
              </div>
              <div class="progress-track">
                <div class="progress-fill ${escapeHtml(area.status)}" style="width: ${pct}%;"></div>
              </div>
            </div>

            <div class="area-owner-row">
              <div style="min-width:0;">
                <div style="font-weight:600; color:var(--text); font-size:13px;">PIC: ${escapeHtml(area.ownerName)}</div>
                <div style="font-size:11.5px; color:var(--text-muted); margin-top:2px;">
                  ${area.lastCheckedAt
                    ? `${isEn() ? 'Last confirmed:' : 'ยืนยันล่าสุด:'} ${escapeHtml(area.lastCheckedAt)}`
                    : (isEn() ? 'Not inspected in this cycle' : 'ยังไม่ได้ตรวจสอบในรอบนี้')}
                </div>
              </div>
            </div>
          </div>
        `;
      }).join('');
    }

    renderActiveChecklistPanel();
    refreshIcons();
  }

  function selectArea(areaId, shouldScroll = false) {
    const area = AppState.areas.find(a => a.id === areaId);
    if (!area) return;
    AppState.selectedAreaId = areaId;
    const rawSaved = area.lastChecklist || {};
    const cleanChecks = {};
    Object.keys(rawSaved).forEach(k => {
      if (k !== '_issueDetails') cleanChecks[k] = rawSaved[k];
    });
    AppState.draftChecklist = cleanChecks;
    AppState.draftIssueDetails = Object.assign({}, rawSaved._issueDetails || {});
    // Keep sign-off fields intentionally blank so inspector enters their own details
    AppState.draftSignoff = { name: '', email: '', note: '' };
    renderSafetyView();
    if (shouldScroll) {
      setTimeout(() => {
        document.getElementById('activeChecklistPanel')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 60);
    }
  }

  function renderActiveChecklistPanel() {
    const panel = document.getElementById('activeChecklistPanel');
    if (!AppState.selectedAreaId) {
      panel.style.display = 'none';
      return;
    }

    const area = AppState.areas.find(a => a.id === AppState.selectedAreaId);
    if (!area) {
      panel.style.display = 'none';
      return;
    }

    const activeMeasures = AppState.measures.filter(m => m.active);
    const total = activeMeasures.length;
    let passCount = 0;
    let issueCount = 0;
    let naCount = 0;

    activeMeasures.forEach(m => {
      const val = AppState.draftChecklist[m.id];
      if (val === 'pass') passCount++;
      else if (val === 'issue') issueCount++;
      else if (val === 'na') naCount++;
    });

    const completedCount = passCount + naCount;
    const progressPct = total > 0 ? Math.round((completedCount / total) * 100) : 0;

    const groups = {};
    activeMeasures.forEach(m => {
      if (!groups[m.category]) groups[m.category] = [];
      groups[m.category].push(m);
    });

    const en = isEn();
    const locked = isInspectionWindowLocked();
    const win = AppState.inspectionWindow || {};
    const lockedMsg = win.state === 'before_open'
      ? (en
        ? `Submission locked until ${formatScheduleDateTime(win.openAt)} (view-only mode).`
        : `ยังไม่ถึงช่วงเวลาเปิดตรวจ (เปิดวันที่ ${formatScheduleDateTime(win.openAt)}) — แสดงผลแบบดูข้อมูลอย่างเดียว`)
      : (en
        ? `Submission closed as of ${formatScheduleDateTime(win.closeAt)} (view-only mode).`
        : `หมดเวลาการส่งแบบตรวจสอบแล้ว (ปิดรับเมื่อ ${formatScheduleDateTime(win.closeAt)}) — แสดงผลแบบดูข้อมูลอย่างเดียว`);

    const groupedHtml = Object.keys(groups).map(cat => `
      <div class="measure-group">
        <div class="measure-group-title">
          <i data-lucide="folder-check" style="width:15px;height:15px;"></i>
          <span>${escapeHtml(tr(cat))}</span>
        </div>
        ${groups[cat].map(m => {
          const val = AppState.draftChecklist[m.id] || '';
          const stateCls = val ? `state-${val}` : '';
          const issueText = AppState.draftIssueDetails[m.id] || '';
          return `
            <div class="measure-item ${stateCls}">
              <div class="measure-info">
                <div class="measure-title">${m.order}. ${escapeHtml(tr(m.title))}</div>
                ${m.description ? `<div class="measure-desc">${escapeHtml(tr(m.description))}</div>` : ''}
              </div>
              <div class="tri-toggle">
                <button type="button" class="tri-btn ${val === 'pass' ? 'active-pass' : ''}" ${locked ? 'disabled' : `onclick="setMeasureChoice('${escapeJsStr(m.id)}', 'pass')"`}>
                  <i data-lucide="check" style="width:14px;height:14px;"></i>${en ? 'Pass' : 'ผ่าน'}
                </button>
                <button type="button" class="tri-btn ${val === 'issue' ? 'active-issue' : ''}" ${locked ? 'disabled' : `onclick="setMeasureChoice('${escapeJsStr(m.id)}', 'issue')"`}>
                  <i data-lucide="alert-triangle" style="width:14px;height:14px;"></i>${en ? 'Issue' : 'พบจุดเสี่ยง'}
                </button>
                <button type="button" class="tri-btn ${val === 'na' ? 'active-na' : ''}" ${locked ? 'disabled' : `onclick="setMeasureChoice('${escapeJsStr(m.id)}', 'na')"`}>
                  N/A
                </button>
              </div>
              ${val === 'issue' ? `
                <div class="measure-issue-box">
                  <label class="measure-issue-label" for="issueDetail_${escapeHtml(m.id)}">
                    <i data-lucide="alert-circle" style="width:13px;height:13px;"></i>
                    <span>${en ? `Issue details for item ${m.order} *` : `ระบุรายละเอียดจุดเสี่ยงที่พบในข้อที่ ${m.order} *`}</span>
                  </label>
                  <input type="text" id="issueDetail_${escapeHtml(m.id)}" class="measure-issue-input" ${locked ? 'disabled' : ''} value="${escapeHtml(issueText)}" placeholder="${en ? 'Describe the hazard or issue found in this item...' : 'กรอกรายละเอียดจุดเสี่ยงหรือความผิดปกติที่พบในข้อนี้...'}" oninput="setMeasureIssueDetail('${escapeJsStr(m.id)}', this.value)">
                </div>
              ` : ''}
            </div>
          `;
        }).join('')}
      </div>
    `).join('');

    const signoff = AppState.draftSignoff || { name: '', email: '', note: '' };

    panel.style.display = 'block';
    panel.classList.toggle('is-locked', locked);
    panel.innerHTML = `
      <div class="checklist-header">
        <div>
          <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
            <span class="area-code" style="margin:0;">${escapeHtml(area.areaCode)}</span>
            ${getRiskBadgeHtml(area.riskLevel)}
            ${getStatusBadgeHtml(area.status)}
          </div>
          <h3 style="margin: 8px 0 2px; font-size: 17.5px; font-weight: 700;">${escapeHtml(tr(area.areaName))}</h3>
          <div style="font-size: 13px; color: var(--text-secondary);">
            ${en ? 'Area Owner (PIC):' : 'เจ้าของพื้นที่ (PIC):'} <strong>${escapeHtml(area.ownerName)}</strong> · ${escapeHtml(tr(area.building))}
          </div>
        </div>
        <div style="display:flex; gap:8px; flex-wrap:wrap;">
          ${area.ownerPhone ? `
            <a href="${sanitizeTelHref(area.ownerPhone)}" target="_top" class="btn btn-outline btn-sm">
              <i data-lucide="phone" style="color:var(--success);"></i>
              <span>${escapeHtml(area.ownerPhone)}</span>
            </a>
          ` : ''}
          <button type="button" class="btn-icon" onclick="closeChecklistPanel()" title="${en ? 'Close' : 'ปิดหน้าตรวจ'}">
            <i data-lucide="x" style="width:16px;height:16px;"></i>
          </button>
        </div>
      </div>

      <div class="checklist-body">
        ${locked ? `<div class="checklist-locked-note"><i data-lucide="lock" style="width:16px;height:16px;flex-shrink:0;"></i><span>${escapeHtml(lockedMsg)}</span></div>` : ''}
        <div style="margin-bottom: 20px; padding: 14px 16px; background: var(--bg); border: 1px solid var(--border); border-radius: var(--radius-md);">
          <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:8px;">
            <div style="font-weight:600; font-size:13.5px;">
              ${en ? 'Inspection Progress:' : 'ความคืบหน้าการตรวจสอบ:'} <span style="color:var(--primary);">${completedCount} / ${total} ${en ? 'items' : 'ข้อ'} (${progressPct}%)</span>
            </div>
            <div style="display:flex; gap:8px; font-size:12px;">
              <span class="badge badge-confirmed">${en ? 'Pass:' : 'ผ่าน:'} ${passCount}</span>
              <span class="badge badge-neutral">N/A: ${naCount}</span>
              ${issueCount > 0 ? `<span class="badge badge-issue">${en ? 'Issues:' : 'พบจุดเสี่ยง:'} ${issueCount}</span>` : ''}
            </div>
          </div>
          <div class="progress-track" style="height:9px;">
            <div class="progress-fill ${issueCount > 0 ? 'issue' : completedCount === total ? 'confirmed' : ''}" style="width:${progressPct}%;"></div>
          </div>
          <div class="checklist-na-hint">
            <i data-lucide="info" style="width:15px;height:15px;flex-shrink:0;"></i>
            <span>${en ? 'If an item is not applicable to your area, please select N/A.' : 'กรณีที่ไม่เกี่ยวข้องให้ติ๊กเลือก N/A'}</span>
          </div>
        </div>

        ${groupedHtml || `<div class="empty-state">${en ? 'No active safety measures configured' : 'ยังไม่มีรายการมาตรการความปลอดภัยที่เปิดใช้งาน'}</div>`}

        <div class="signoff-box">
          <div style="display:flex; align-items:center; gap:8px; margin-bottom:14px;">
            <i data-lucide="shield-check" style="width:19px;height:19px; color:var(--primary);"></i>
            <span style="font-weight:700; font-size:15px;">${en ? 'Area Safety Sign-off & Confirmation' : 'ลงชื่อยืนยันความปลอดภัยพื้นที่รับผิดชอบ'}</span>
          </div>
          <div class="form-grid">
            <div class="form-group">
              <label class="form-label">${en ? 'Inspector / Area Owner Name *' : 'ชื่อผู้ตรวจสอบ / เจ้าของพื้นที่ *'}</label>
              <input type="text" id="chkInspectorName" class="form-control" ${locked ? 'disabled' : ''} value="${escapeHtml(signoff.name)}" oninput="AppState.draftSignoff.name = this.value" placeholder="${en ? 'Enter inspector full name' : 'ระบุชื่อ-นามสกุลผู้ตรวจสอบ'}">
            </div>
            <div class="form-group">
              <label class="form-label">${en ? 'Inspector Email (Optional)' : 'อีเมลผู้ตรวจสอบ (ถ้ามี)'}</label>
              <input type="email" id="chkInspectorEmail" class="form-control" ${locked ? 'disabled' : ''} value="${escapeHtml(signoff.email)}" oninput="AppState.draftSignoff.email = this.value" placeholder="name@tohoku.co.th">
            </div>
            <div class="form-group full">
              <label class="form-label">${en ? 'Additional Remarks (Optional)' : 'หมายเหตุเพิ่มเติม (ถ้ามี)'}</label>
              <textarea id="chkNote" class="form-control" ${locked ? 'disabled' : ''} oninput="AppState.draftSignoff.note = this.value" placeholder="${en ? 'e.g. Main breaker turned off / Critical equipment registered' : 'เช่น ปิดเบรกเกอร์หลักเรียบร้อยแล้ว / แจ้งรายการ Critical Equipment ครบถ้วนแล้ว'}">${escapeHtml(signoff.note)}</textarea>
            </div>
          </div>

          <div style="margin-top: 16px; display:flex; align-items:center; justify-content:space-between; gap:12px; flex-wrap:wrap;">
            <div style="font-size:12.5px; color:var(--text-muted);">
              ${locked
                ? `<span style="color:var(--danger); font-weight:600;">${escapeHtml(lockedMsg)}</span>`
                : issueCount > 0
                  ? `<span style="color:var(--danger); font-weight:600;">${en ? '⚠ Issues detected. Status will be flagged as "Issue Found" for SAFETY UNIT.' : '⚠ มีรายการที่พบจุดเสี่ยง ระบบจะบันทึกสถานะเป็น "พบข้อบกพร่อง" เพื่อแจ้งเตือน SAFETY UNIT'}</span>`
                  : completedCount === total
                    ? `<span style="color:var(--success); font-weight:600;">${en ? '✓ All safety measures checked. Ready to confirm.' : '✓ ตรวจสอบครบทุกมาตรการแล้ว พร้อมกดยืนยันความปลอดภัย'}</span>`
                    : (en ? 'Please check all items before confirming safety.' : 'กรุณาตรวจสอบให้ครบทุกหัวข้อก่อนยืนยันความปลอดภัย')}
            </div>
            <button type="button" class="btn ${issueCount > 0 ? 'btn-danger' : 'btn-success'}" ${locked ? 'disabled' : 'onclick="submitAreaInspection()"'}>
              <i data-lucide="${locked ? 'lock' : issueCount > 0 ? 'alert-triangle' : 'check-circle-2'}"></i>
              <span>${locked ? (en ? 'Inspection Locked' : 'ปิดรับการส่งแบบตรวจ') : issueCount > 0 ? (en ? 'Report Issue Found' : 'บันทึกและแจ้งพบข้อบกพร่อง') : (en ? 'Confirm Area Safety' : 'ยืนยันความปลอดภัยพื้นที่')}</span>
            </button>
          </div>
        </div>
      </div>
    `;
  }

  function setMeasureIssueDetail(measureId, text) {
    AppState.draftIssueDetails[measureId] = text;
  }

  function setMeasureChoice(measureId, choice) {
    if (isInspectionWindowLocked()) return;
    let focusIssueInput = false;
    if (AppState.draftChecklist[measureId] === choice) {
      delete AppState.draftChecklist[measureId];
    } else {
      AppState.draftChecklist[measureId] = choice;
      if (choice === 'issue') focusIssueInput = true;
    }
    renderActiveChecklistPanel();
    refreshIcons();
    if (focusIssueInput) {
      setTimeout(() => document.getElementById(`issueDetail_${measureId}`)?.focus(), 30);
    }
  }

  function closeChecklistPanel() {
    AppState.selectedAreaId = null;
    renderSafetyView();
  }

  async function submitAreaInspection() {
    if (isInspectionWindowLocked()) {
      showToast(isEn() ? 'Safety inspection window is currently closed' : 'ขณะนี้อยู่นอกช่วงเวลาเปิดให้ส่งแบบตรวจสอบความปลอดภัย', 'error');
      return;
    }
    const areaId = AppState.selectedAreaId;
    if (!areaId) return;

    const inspectorName = (document.getElementById('chkInspectorName')?.value || '').trim();
    const inspectorEmail = (document.getElementById('chkInspectorEmail')?.value || '').trim();
    const generalNote = (document.getElementById('chkNote')?.value || '').trim();

    if (!inspectorName) {
      showToast('กรุณาระบุชื่อผู้ตรวจสอบ / เจ้าของพื้นที่', 'error');
      document.getElementById('chkInspectorName')?.focus();
      return;
    }

    const activeMeasures = AppState.measures.filter(m => m.active);
    const totalCount = activeMeasures.length;
    let passedCount = 0;
    let issueCount = 0;
    const issueDetailsMap = {};
    const issueNoteParts = [];

    for (let i = 0; i < activeMeasures.length; i++) {
      const m = activeMeasures[i];
      const val = AppState.draftChecklist[m.id];
      if (val === 'pass' || val === 'na') passedCount++;
      if (val === 'issue') {
        issueCount++;
        const detail = (document.getElementById(`issueDetail_${m.id}`)?.value || AppState.draftIssueDetails[m.id] || '').trim();
        if (!detail) {
          showToast(`กรุณาระบุรายละเอียดจุดเสี่ยงในข้อที่ ${m.order}`, 'error');
          document.getElementById(`issueDetail_${m.id}`)?.focus();
          return;
        }
        issueDetailsMap[m.id] = detail;
        issueNoteParts.push(`[ข้อ ${m.order}: ${detail}]`);
      }
    }

    if (issueCount === 0 && passedCount < totalCount) {
      const proceed = await showConfirmDialog({
        variant: 'warning',
        icon: 'clipboard-list',
        title: 'ยังตรวจสอบไม่ครบทุกหัวข้อ',
        message: 'หากต้องการยืนยันความปลอดภัย 100% กรุณาตรวจสอบให้ครบทุกข้อ หรือเลือกบันทึกความคืบหน้าไว้ก่อน',
        highlight: `ตรวจสอบแล้ว ${passedCount} จาก ${totalCount} มาตรการ`,
        confirmText: 'บันทึกความคืบหน้าไว้ก่อน',
        cancelText: 'กลับไปตรวจต่อ'
      });
      if (!proceed) return;
    }

    const combinedParts = [...issueNoteParts];
    if (generalNote) combinedParts.push(generalNote);
    const note = combinedParts.join(' · ');

    const checklistPayload = Object.assign({}, AppState.draftChecklist);
    if (Object.keys(issueDetailsMap).length > 0) {
      checklistPayload._issueDetails = issueDetailsMap;
    }

    const status = issueCount > 0 ? 'issue' : (passedCount >= totalCount ? 'confirmed' : 'pending');
    const currentArea = AppState.areas.find(a => a.id === areaId);

    setBusy(true, 'กำลังบันทึกการยืนยันความปลอดภัย...');
    try {
      const res = await gasRun('submitSafetyInspection', {
        areaId,
        inspectorName,
        inspectorEmail,
        note,
        status,
        passedCount,
        totalCount,
        checklist: checklistPayload
      });
      AppState.draftSignoff = { name: '', email: '', note: '' };
      if (res && res.data) applyData(res.data);
      setBusy(false);

      const statusText = status === 'confirmed'
        ? 'ยืนยันปลอดภัย 100%'
        : status === 'issue'
          ? 'พบข้อบกพร่อง (แจ้งเตือนแล้ว)'
          : 'บันทึกความคืบหน้า (รอตรวจเพิ่ม)';

      await showResultDialog({
        variant: status === 'confirmed' ? 'success' : status === 'issue' ? 'danger' : 'warning',
        icon: status === 'confirmed' ? 'shield-check' : status === 'issue' ? 'alert-triangle' : 'clock',
        title: status === 'confirmed'
          ? 'ยืนยันความปลอดภัยพื้นที่สำเร็จ'
          : status === 'issue'
            ? 'บันทึกแจ้งพบข้อบกพร่องเรียบร้อย'
            : 'บันทึกความคืบหน้าเรียบร้อย',
        message: status === 'confirmed'
          ? 'ข้อมูลการตรวจสอบและยืนยันความปลอดภัยถูกบันทึกเรียบร้อยแล้ว'
          : status === 'issue'
            ? 'ระบบบันทึกจุดเสี่ยงแล้ว โปรดแจ้งประสานงาน SAFETY UNIT (Ext. 136) เพื่อดำเนินการแก้ไข'
            : 'บันทึกข้อมูลบางส่วนไว้แล้ว สามารถกลับมาตรวจสอบต่อจนครบได้ทุกเมื่อ',
        receiptRows: [
          ['พื้นที่ / แผนก', currentArea ? `${currentArea.areaCode} · ${currentArea.areaName}` : areaId],
          ['สถานะ', statusText],
          ['ผลการตรวจ', `${passedCount} / ${totalCount} ข้อ`],
          ['ผู้ยืนยัน', inspectorName],
          ['เวลาที่บันทึก', (res && res.data && res.data.serverTime) ? res.data.serverTime : new Date().toLocaleString('th-TH')]
        ],
        confirmText: 'เรียบร้อย'
      });
    } catch (err) {
      setBusy(false);
      showToast('บันทึกไม่สำเร็จ: ' + (err.message || err), 'error');
    }
  }

  // Critical Equipment View (Mobile-First Photo Cards) & Photo Upload CRUD
  function renderCriticalEquipmentView() {
    const grid = document.getElementById('criticalEqGrid');
    if (!grid) return;
    const en = isEn();

    if (!AppState.criticalEquipment.length) {
      grid.innerHTML = `
        <div class="empty-state" style="grid-column: 1 / -1;">
          <i data-lucide="cpu"></i>
          <div style="font-weight:600; color:var(--text);">${en ? 'No critical equipment registered yet' : 'ยังไม่มีรายการเครื่องมือ / เครื่องจักรที่ต้องเปิดตลอดเวลา'}</div>
          <div style="font-size:12.5px; margin-top:4px;">${en ? 'Click "Add Critical Equipment" to register equipment with a photo' : 'กดปุ่ม "แจ้งเครื่องจักรเปิดตลอด" เพื่อเพิ่มรายการพร้อมแนบรูปภาพ'}</div>
        </div>
      `;
      return;
    }

    grid.innerHTML = AppState.criticalEquipment.map(item => `
      <div class="eq-card">
        <div class="eq-card-media" ${item.photoUrl ? `onclick="openImageLightbox(${item.rowNumber})"` : ''}>
          <span class="eq-no-float">#${escapeHtml(item.no)}</span>
          <span class="eq-qty-float">${item.qty} ${en ? 'unit(s)' : 'เครื่อง'}</span>
          ${item.photoUrl
            ? `<img src="${escapeHtml(item.photoUrl)}" alt="${escapeHtml(tr(item.name))}" loading="lazy" decoding="async">`
            : `<div class="eq-card-no-photo"><i data-lucide="image-off" style="width:24px;height:24px;opacity:0.45;"></i><span>${en ? 'No photo attached' : 'ไม่มีรูปภาพแนบ'}</span></div>`}
        </div>
        <div class="eq-card-body">
          <div style="font-weight:700; font-size:15px; color:var(--text); line-height:1.35;">${escapeHtml(tr(item.name))}</div>
          <div style="display:flex; flex-direction:column; gap:4px; font-size:12.5px; color:var(--text-secondary);">
            <div class="meta-item"><i data-lucide="building-2"></i><span><strong>${en ? 'In-Charge:' : 'แผนก:'}</strong> ${escapeHtml(tr(item.inCharge || '-'))}</span></div>
            ${item.location ? `<div class="meta-item"><i data-lucide="map-pin"></i><span><strong>${en ? 'Location:' : 'สถานที่:'}</strong> ${escapeHtml(tr(item.location))}</span></div>` : ''}
            <div class="meta-item"><i data-lucide="user"></i><span><strong>${en ? 'PIC:' : 'ผู้ดูแล (PIC):'}</strong> ${escapeHtml(tr(item.pic || '-'))}</span></div>
          </div>
          ${item.picPhone ? `
            <div style="display:flex; align-items:center; gap:6px; margin-top:8px;">
              <a href="${sanitizeTelHref(item.picPhone)}" target="_top" class="ert-call-pill" style="flex:1; justify-content:center; padding:7px 12px;" title="${en ? 'Call PIC Standby' : 'โทรออกหาผู้ดูแล (PIC)'} ${escapeHtml(item.picPhone)}">
                <i data-lucide="phone-call" style="width:14px;height:14px;"></i>
                <span>${en ? 'Standby:' : 'โทร PIC:'} ${escapeHtml(item.picPhone)}</span>
              </a>
              <button type="button" class="ert-mini-btn" onclick="copyText('${escapeJsStr(item.picPhone)}', '${en ? ' PIC phone ' : 'เบอร์โทรผู้ดูแล '}')" title="${en ? 'Copy phone' : 'คัดลอกเบอร์โทร'}">
                <i data-lucide="copy" style="width:14px;height:14px;"></i>
              </button>
            </div>
          ` : `<div style="font-size:11.5px; color:var(--text-muted); margin-top:6px;">${en ? 'No PIC standby phone added' : 'ยังไม่ระบุเบอร์โทรสแตนด์บายผู้ดูแล'}</div>`}
        </div>
        <div class="eq-card-footer">
          <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
            ${item.photoUrl
              ? `<button type="button" class="btn btn-outline btn-sm" onclick="openImageLightbox(${item.rowNumber})"><i data-lucide="zoom-in" style="width:14px;height:14px;"></i><span>${en ? 'Zoom Photo' : 'ดูรูปขยาย'}</span></button>`
              : `<span style="font-size:11.5px; color:var(--text-muted);">${en ? 'Tap Edit to attach photo' : 'แตะแก้ไขเพื่อเพิ่มรูป'}</span>`}
            ${item.pinX != null && item.pinY != null
              ? `<button type="button" class="eq-pin-chip" onclick="openCriticalLayoutModal(${item.rowNumber})" title="${en ? 'View position on Lay-out' : 'ดูตำแหน่งบนแผนผัง Lay-out'}"><i data-lucide="map-pin" style="width:12px;height:12px;"></i><span>${en ? 'On Map' : 'ดูพิกัด'}</span></button>`
              : ''}
          </div>
          <div style="display:flex; gap:6px;">
            <button type="button" class="btn-icon" onclick="openCriticalEqModal(${item.rowNumber})" title="${en ? 'Edit / Pin on Lay-out' : 'แก้ไข / ปักหมุดบน Lay-out'}">
              <i data-lucide="pencil" style="width:14px;height:14px;"></i>
            </button>
            ${AppState.adminUnlocked ? `
              <button type="button" class="btn-icon" onclick="confirmDeleteCriticalEq(${item.rowNumber})" title="${en ? 'Delete (Admin)' : 'ลบรายการ (แอดมิน)'}" style="color:var(--danger);">
                <i data-lucide="trash-2" style="width:14px;height:14px;"></i>
              </button>
            ` : ''}
          </div>
        </div>
      </div>
    `).join('');
  }

  function openImageLightbox(rowNumber) {
    const item = AppState.criticalEquipment.find(x => x.rowNumber === rowNumber);
    if (!item || !item.photoUrl) return;
    document.getElementById('lightboxImg').src = item.photoUrl;
    document.getElementById('lightboxCaptionText').textContent = `${item.name} (${item.qty} เครื่อง · ${item.inCharge || '-'})`;
    document.getElementById('imageLightboxModal').classList.add('open');
    refreshIcons();
  }

  function openCriticalEqModal(rowNumber = null) {
    document.getElementById('criticalEqForm').reset();
    AppState.eqPhotoDataUrl = '';
    AppState.eqExistingPhotoUrl = '';
    AppState.eqKeepExistingPhoto = false;
    AppState.eqDraftPinX = null;
    AppState.eqDraftPinY = null;
    AppState.eqPinUpdated = false;
    AppState.eqEditingRow = rowNumber ? Number(rowNumber) : 0;

    if (rowNumber) {
      const item = AppState.criticalEquipment.find(x => x.rowNumber === rowNumber);
      if (!item) return;
      document.getElementById('criticalEqModalTitle').textContent = 'แก้ไขรายการ Critical Equipment';
      document.getElementById('eqRowNumber').value = item.rowNumber;
      document.getElementById('eqName').value = item.name;
      document.getElementById('eqQty').value = item.qty;
      document.getElementById('eqInCharge').value = item.inCharge;
      document.getElementById('eqPic').value = item.pic;
      document.getElementById('eqPicPhone').value = item.picPhone || '';
      document.getElementById('eqLocation').value = item.location || '';
      if (item.pinX != null && item.pinY != null) {
        AppState.eqDraftPinX = item.pinX;
        AppState.eqDraftPinY = item.pinY;
      }
      if (item.photoUrl) {
        AppState.eqExistingPhotoUrl = item.photoUrl;
        AppState.eqKeepExistingPhoto = true;
        showEqPhotoPreview(item.photoUrl);
      } else {
        hideEqPhotoPreview();
      }
    } else {
      document.getElementById('criticalEqModalTitle').textContent = 'แจ้งเครื่องจักรที่ต้องเปิดตลอดเวลา';
      document.getElementById('eqRowNumber').value = '';
      document.getElementById('eqQty').value = 1;
      hideEqPhotoPreview();
    }

    // Always show interactive Lay-out Pin Picker for reporters & Admin
    const pinSec = document.getElementById('eqAdminPinSection');
    if (pinSec) {
      pinSec.style.display = 'flex';
      const pickerImg = document.getElementById('eqPinPickerImg');
      const mapSrc = getLayoutMapImageSrc();
      if (mapSrc) {
        if (pickerImg) pickerImg.src = mapSrc;
      } else {
        ensureLayoutMapLoaded(false).then(src => {
          if (pickerImg && src) pickerImg.src = src;
        });
      }
      renderEqPinPickerMarkers();
    }

    document.getElementById('criticalEqModal').classList.add('open');
    refreshIcons();
  }

  function showEqPhotoPreview(src, optInfoText) {
    document.getElementById('eqPhotoPreviewImg').src = src;
    document.getElementById('eqPhotoDropzone').style.display = 'none';
    document.getElementById('eqPhotoPreviewWrap').style.display = 'flex';
    const infoEl = document.getElementById('eqPhotoOptInfo');
    if (infoEl) {
      if (optInfoText) {
        infoEl.textContent = optInfoText;
        infoEl.style.display = 'block';
      } else {
        infoEl.textContent = '';
        infoEl.style.display = 'none';
      }
    }
  }

  function hideEqPhotoPreview() {
    document.getElementById('eqPhotoPreviewImg').src = '';
    document.getElementById('eqPhotoDropzone').style.display = 'flex';
    document.getElementById('eqPhotoPreviewWrap').style.display = 'none';
    const infoEl = document.getElementById('eqPhotoOptInfo');
    if (infoEl) {
      infoEl.textContent = '';
      infoEl.style.display = 'none';
    }
    const fileInput = document.getElementById('eqPhotoFile');
    if (fileInput) fileInput.value = '';
  }

  function clearEqPhoto() {
    AppState.eqPhotoDataUrl = '';
    AppState.eqExistingPhotoUrl = '';
    AppState.eqKeepExistingPhoto = false;
    hideEqPhotoPreview();
  }

  function handleEqPhotoSelect(e) {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      showToast('กรุณาเลือกไฟล์รูปภาพเท่านั้น', 'error');
      return;
    }

    compressImageFile(file, { maxDim: 640, quality: 0.68, maxBytes: 30000, minQuality: 0.36 })
      .then(result => {
        AppState.eqPhotoDataUrl = result.dataUrl;
        AppState.eqKeepExistingPhoto = false;
        const sizeLabel = formatFileSizeBytes(result.compressedBytes);
        const origLabel = formatFileSizeBytes(result.originalBytes);
        const optText = result.savedPct > 0
          ? `ปรับความละเอียดอัตโนมัติ: ${result.width}×${result.height} px (${origLabel} → ${sizeLabel} · ประหยัด ${result.savedPct}%)`
          : `ขนาดรูปภาพ: ${result.width}×${result.height} px (${sizeLabel})`;
        showEqPhotoPreview(result.dataUrl, optText);
        showToast(optText, 'success');
      })
      .catch(err => {
        console.error(err);
        showToast('ไม่สามารถอ่านไฟล์รูปภาพได้ กรุณาลองใหม่', 'error');
      });
  }




  function compressImageFile(file, opts) {
    const cfg = Object.assign({
      maxDim: 640,
      quality: 0.68,
      maxBytes: 30000,
      minQuality: 0.36
    }, typeof opts === 'object' && opts ? opts : {});

    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = reject;
      reader.onload = (ev) => {
        const img = new Image();
        img.onerror = reject;
        img.onload = () => {
          let w = img.width;
          let h = img.height;
          if (w > cfg.maxDim || h > cfg.maxDim) {
            if (w > h) {
              h = Math.max(1, Math.round((h * cfg.maxDim) / w));
              w = cfg.maxDim;
            } else {
              w = Math.max(1, Math.round((w * cfg.maxDim) / h));
              h = cfg.maxDim;
            }
          }

          const renderToJpeg = (tw, th, q) => {
            const canvas = document.createElement('canvas');
            canvas.width = tw;
            canvas.height = th;
            const ctx = canvas.getContext('2d');
            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = 'high';
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, tw, th);
            ctx.drawImage(img, 0, 0, tw, th);
            return canvas.toDataURL('image/jpeg', q);
          };

          const estimateBytes = (dataUrl) => {
            const idx = dataUrl.indexOf(',');
            const b64Len = idx >= 0 ? dataUrl.length - idx - 1 : dataUrl.length;
            return Math.round((b64Len * 3) / 4);
          };

          let q = cfg.quality;
          let out = renderToJpeg(w, h, q);
          let outBytes = estimateBytes(out);

          // Step 1: reduce JPEG quality gradually until within target byte budget
          while (outBytes > cfg.maxBytes && q > cfg.minQuality) {
            q = Math.max(cfg.minQuality, Math.round((q - 0.08) * 100) / 100);
            out = renderToJpeg(w, h, q);
            outBytes = estimateBytes(out);
          }

          // Step 2: if still over budget (complex high-detail image), downscale dimensions smoothly
          let scalePass = 0;
          while (outBytes > cfg.maxBytes && scalePass < 3 && Math.max(w, h) > 320) {
            w = Math.max(1, Math.round(w * 0.82));
            h = Math.max(1, Math.round(h * 0.82));
            out = renderToJpeg(w, h, q);
            outBytes = estimateBytes(out);
            scalePass++;
          }

          const origBytes = Number(file.size) || outBytes;
          const savedPct = origBytes > outBytes ? Math.max(0, Math.round((1 - (outBytes / origBytes)) * 100)) : 0;
          const commaIdx = out.indexOf(',');
          resolve({
            dataUrl: out,
            base64: commaIdx >= 0 ? out.slice(commaIdx + 1) : out,
            mimeType: 'image/jpeg',
            width: w,
            height: h,
            originalBytes: origBytes,
            compressedBytes: outBytes,
            savedPct
          });
        };
        img.src = ev.target.result;
      };
      reader.readAsDataURL(file);
    });
  }

  async function handleSaveCriticalEq(e) {
    e.preventDefault();
    const payload = {
      rowNumber: Number(document.getElementById('eqRowNumber').value) || 0,
      name: document.getElementById('eqName').value,
      qty: Number(document.getElementById('eqQty').value) || 1,
      inCharge: document.getElementById('eqInCharge').value,
      pic: document.getElementById('eqPic').value,
      picPhone: document.getElementById('eqPicPhone').value,
      location: document.getElementById('eqLocation').value,
      photoDataUrl: AppState.eqPhotoDataUrl,
      existingPhotoUrl: AppState.eqExistingPhotoUrl,
      keepExistingPhoto: AppState.eqKeepExistingPhoto,
      pinUpdated: Boolean(AppState.eqPinUpdated),
      pinX: AppState.eqDraftPinX,
      pinY: AppState.eqDraftPinY
    };
    closeModal('criticalEqModal');
    setBusy(true, 'กำลังบันทึกรายการและรูปภาพเครื่องจักร...');
    try {
      const res = await gasRun('saveCriticalEquipment', payload, AppState.adminUnlocked ? AppState.adminPin : '');
      if (res && res.data) applyData(res.data);
      showToast('บันทึกรายการ Critical Equipment เรียบร้อยแล้ว', 'success');
    } catch (err) {
      showToast('บันทึกไม่สำเร็จ: ' + (err.message || err), 'error');
    } finally {
      setBusy(false);
    }
  }

  async function confirmDeleteCriticalEq(rowNumber) {
    if (!AppState.adminUnlocked) {
      showToast('เฉพาะแอดมินเท่านั้นที่สามารถลบรายการได้', 'error');
      return;
    }
    const item = AppState.criticalEquipment.find(x => x.rowNumber === rowNumber);
    const ok = await showConfirmDialog({
      variant: 'danger',
      icon: 'trash-2',
      title: 'ลบรายการ Critical Equipment',
      message: 'ต้องการลบรายการเครื่องมือ/เครื่องจักรนี้ออกจากรายการเปิดตลอดเวลาใช่หรือไม่?',
      highlight: item ? `${item.name} (${item.qty} เครื่อง · ${item.inCharge || '-'})` : `แถวที่ ${rowNumber}`,
      confirmText: 'ลบรายการ',
      cancelText: 'ยกเลิก'
    });
    if (!ok) return;

    setBusy(true, 'กำลังลบรายการ...');
    try {
      const res = await gasRun('deleteCriticalEquipment', rowNumber, AppState.adminPin);
      if (res && res.data) applyData(res.data);
      showToast('ลบรายการเรียบร้อยแล้ว', 'success');
    } catch (err) {
      showToast('ลบไม่สำเร็จ: ' + (err.message || err), 'error');
    } finally {
      setBusy(false);
    }
  }

  // =========================================================================
  // VIEW 4: ADMIN CONSOLE & ADMIN-ONLY DATABASE DISPLAY
  // =========================================================================
  function renderAdminView() {
    const lockScreen = document.getElementById('adminPinLockScreen');
    const consolePanel = document.getElementById('adminConsolePanel');

    if (!AppState.adminUnlocked) {
      lockScreen.style.display = 'block';
      consolePanel.style.display = 'none';
      return;
    }

    lockScreen.style.display = 'none';
    consolePanel.style.display = 'block';

    // Populate Admin-only Database Card
    if (AppState.adminDbInfo) {
      document.getElementById('adminDbNameText').textContent = `${AppState.adminDbInfo.spreadsheetName || 'Firebase Cloud Firestore'} (ID: ${AppState.adminDbInfo.spreadsheetId || ''})`;
      document.getElementById('adminSheetLinkBtn').href = AppState.adminDbInfo.spreadsheetUrl || '#';
      const tabsWrap = document.getElementById('adminDbTabsChips');
      tabsWrap.innerHTML = (AppState.adminDbInfo.sheetTabs || []).map(t =>
        `<span class="badge badge-neutral" style="background:#fff;">${escapeHtml(t)}</span>`
      ).join('');
    }

    // 1. Admin Contacts Table (with ▲/▼ reorder)
    const contactsTbody = document.getElementById('adminContactsTbody');
    contactsTbody.innerHTML = AppState.contacts.map((c, idx) => `
      <tr>
        <td style="white-space:nowrap;">
          <div style="display:flex; align-items:center; gap:6px;">
            <strong style="min-width:22px; color:var(--primary);">#${c.priority}</strong>
            <button class="reorder-btn" onclick="moveContact(${idx}, -1)" ${idx === 0 ? 'disabled' : ''} title="ขึ้น">
              <i data-lucide="chevron-up" style="width:13px;height:13px;"></i>
            </button>
            <button class="reorder-btn" onclick="moveContact(${idx}, 1)" ${idx === AppState.contacts.length - 1 ? 'disabled' : ''} title="ลง">
              <i data-lucide="chevron-down" style="width:13px;height:13px;"></i>
            </button>
          </div>
        </td>
        <td>
          <div style="font-weight:700;">${escapeHtml(c.fullName)}</div>
          <div style="margin-top:3px;">${getGroupBadgeHtml(c.groupType)}</div>
        </td>
        <td>
          <div style="font-weight:500;">${escapeHtml(c.department || '-')}</div>
          <div style="font-size:12px; color:var(--text-muted);">${escapeHtml(c.role)}</div>
        </td>
        <td>
          ${c.ext && c.ext !== '-' ? `<span class="ext-badge" style="margin-bottom:3px;">Ext. ${escapeHtml(c.ext)}</span><br>` : ''}
          <a href="${sanitizeTelHref(c.phone)}" target="_top" style="color:var(--success); font-weight:600;">${escapeHtml(c.phone || '-')}</a>
          <div style="margin-top:4px; font-size:12px;">
            ${c.email
              ? `<span style="display:inline-flex; align-items:center; gap:5px; color:var(--primary);"><img class="simple-icon simple-icon-sm" src="https://cdn.simpleicons.org/gmail/EA4335" alt="Gmail" onerror="this.style.display='none'">${escapeHtml(c.email)}</span>`
              : `<button type="button" class="btn btn-outline btn-sm" style="padding:2px 8px; font-size:11.5px;" onclick="openContactModal('${escapeJsStr(c.id)}', true)">+ เพิ่มอีเมล</button>`}
          </div>
        </td>
        <td style="text-align:right; white-space:nowrap;">
          <button class="btn-icon" onclick="openContactModal('${escapeJsStr(c.id)}')" title="แก้ไข">
            <i data-lucide="pencil" style="width:14px;height:14px;"></i>
          </button>
          <button class="btn-icon" onclick="confirmDeleteContact('${escapeJsStr(c.id)}')" title="ลบ" style="color:var(--danger); margin-left:4px;">
            <i data-lucide="trash-2" style="width:14px;height:14px;"></i>
          </button>
        </td>
      </tr>
    `).join('') || '<tr><td colspan="5" class="empty-state">ยังไม่มีรายชื่อผู้ติดต่อ</td></tr>';

    // 1B. Admin Holiday Flowchart Table & Header Inputs
    const flwEnEl = document.getElementById('flwTitleEn');
    const flwThEl = document.getElementById('flwTitleTh');
    if (flwEnEl) flwEnEl.value = AppState.settings.flowchartTitleEn || 'Safety measures during the long holiday';
    if (flwThEl) flwThEl.value = AppState.settings.flowchartTitleTh || 'มาตรการความปลอดภัยช่วงวันหยุดยาว';

    const flwTbody = document.getElementById('adminFlowchartTbody');
    if (flwTbody) {
      const themeNames = { green: 'เขียว-เหลือง', pink: 'ชมพู', peach: 'ส้มอ่อน', danger: 'แดง (ฉุกเฉิน)', blue: 'น้ำเงิน' };
      flwTbody.innerHTML = AppState.holidayFlowchart.map(card => `
        <tr>
          <td>
            <span class="badge badge-primary">คอลัมน์ ${card.branchOrder}</span>
            <div style="font-weight:700; margin-top:4px;">${escapeHtml(card.branchTitle)}</div>
          </td>
          <td>
            <div style="font-weight:700; color:var(--text);">${card.cardOrder}. ${escapeHtml(card.cardTitle)}</div>
            <div style="font-size:12px; color:var(--text-secondary); white-space:pre-line; margin-top:3px;">${escapeHtml(card.contentLines)}</div>
            ${card.actionLink ? `
              <div style="margin-top:6px;">
                <span class="badge badge-primary">
                  <i data-lucide="${card.actionLink === 'external' ? 'external-link' : 'link'}" style="width:11px;height:11px;"></i>
                  ${escapeHtml(card.actionLabel || (card.actionLink === 'external' ? card.actionUrl : card.actionLink))}
                </span>
              </div>
            ` : ''}
          </td>
          <td><span class="badge badge-neutral">${escapeHtml(themeNames[card.cardTheme] || card.cardTheme)}</span></td>
          <td style="text-align:right; white-space:nowrap;">
            <button class="btn-icon" onclick="openFlowchartCardModal('${escapeJsStr(card.id)}')" title="แก้ไข">
              <i data-lucide="pencil" style="width:14px;height:14px;"></i>
            </button>
            <button class="btn-icon" onclick="confirmDeleteFlowchartCard('${escapeJsStr(card.id)}')" title="ลบ" style="color:var(--danger); margin-left:4px;">
              <i data-lucide="trash-2" style="width:14px;height:14px;"></i>
            </button>
          </td>
        </tr>
      `).join('') || '<tr><td colspan="4" class="empty-state">ยังไม่มีกล่องข้อความในแผนผัง</td></tr>';
    }

    // 2. Manage Areas Table (with ▲/▼ reorder)
    const areasTbody = document.getElementById('manageAreasTbody');
    areasTbody.innerHTML = AppState.areas.map((a, idx) => `
      <tr>
        <td style="white-space:nowrap;">
          <div style="display:flex; align-items:center; gap:6px;">
            <strong style="min-width:22px; color:var(--primary);">#${idx + 1}</strong>
            <button class="reorder-btn" onclick="moveArea(${idx}, -1)" ${idx === 0 ? 'disabled' : ''} title="เลื่อนขึ้น">
              <i data-lucide="chevron-up" style="width:13px;height:13px;"></i>
            </button>
            <button class="reorder-btn" onclick="moveArea(${idx}, 1)" ${idx === AppState.areas.length - 1 ? 'disabled' : ''} title="เลื่อนลง">
              <i data-lucide="chevron-down" style="width:13px;height:13px;"></i>
            </button>
          </div>
        </td>
        <td><div style="font-weight:700;">${escapeHtml(a.areaCode)} · ${escapeHtml(a.areaName)}</div></td>
        <td>
          <div>${escapeHtml(a.building || '-')}</div>
          <div style="font-size:12px; color:var(--text-muted);">${escapeHtml(a.department || '')}</div>
        </td>
        <td>
          <div style="font-weight:600; font-size:12.5px;">${escapeHtml(a.ownerName)}</div>
          <div style="font-size:12px; color:var(--text-muted);">
            <a href="${sanitizeTelHref(a.ownerPhone)}" target="_top" style="color:var(--primary); font-weight:500;">${escapeHtml(a.ownerPhone)}</a>
          </div>
        </td>
        <td>${getRiskBadgeHtml(a.riskLevel)}</td>
        <td>${getStatusBadgeHtml(a.status)}</td>
        <td style="text-align:right; white-space:nowrap;">
          <button class="btn-icon" onclick="openAreaModal('${escapeJsStr(a.id)}')" title="แก้ไข">
            <i data-lucide="pencil" style="width:14px;height:14px;"></i>
          </button>
          <button class="btn-icon" onclick="confirmDeleteArea('${escapeJsStr(a.id)}')" title="ลบ" style="color:var(--danger); margin-left:4px;">
            <i data-lucide="trash-2" style="width:14px;height:14px;"></i>
          </button>
        </td>
      </tr>
    `).join('') || '<tr><td colspan="7" class="empty-state">ยังไม่มีข้อมูลพื้นที่ทำงาน</td></tr>';

    // 3. Manage Safety Measures Table
    const measuresTbody = document.getElementById('manageMeasuresTbody');
    measuresTbody.innerHTML = AppState.measures.map(m => `
      <tr>
        <td style="font-weight:700; color:var(--primary);">${m.order}</td>
        <td><span class="badge badge-neutral">${escapeHtml(m.category)}</span></td>
        <td>
          <div style="font-weight:600;">${escapeHtml(m.title)}</div>
          <div style="font-size:12px; color:var(--text-muted); margin-top:2px;">${escapeHtml(m.description || '')}</div>
        </td>
        <td>${m.active ? '<span class="badge badge-confirmed">ใช้งาน</span>' : '<span class="badge badge-neutral">ปิดชั่วคราว</span>'}</td>
        <td style="text-align:right; white-space:nowrap;">
          <button class="btn-icon" onclick="openMeasureModal('${escapeJsStr(m.id)}')" title="แก้ไข">
            <i data-lucide="pencil" style="width:14px;height:14px;"></i>
          </button>
          <button class="btn-icon" onclick="confirmDeleteMeasure('${escapeJsStr(m.id)}')" title="ลบ" style="color:var(--danger); margin-left:4px;">
            <i data-lucide="trash-2" style="width:14px;height:14px;"></i>
          </button>
        </td>
      </tr>
    `).join('') || '<tr><td colspan="5" class="empty-state">ยังไม่มีรายการมาตรการความปลอดภัย</td></tr>';

    // 3B. Admin Downloadable Files Table
    const filesTbody = document.getElementById('adminFilesTbody');
    if (filesTbody) {
      filesTbody.innerHTML = (AppState.downloadFiles || []).map(f => {
        const href = isSafeFileHref(f.downloadUrl) ? f.downloadUrl : (isSafeFileHref(f.viewUrl) ? f.viewUrl : '#');
        return `
          <tr>
            <td>
              <div style="font-weight:700; color:var(--text);">${escapeHtml(f.title)}</div>
              ${f.description ? `<div style="font-size:12px; color:var(--text-muted); margin-top:2px;">${escapeHtml(f.description)}</div>` : ''}
            </td>
            <td>
              <div style="font-size:12.5px; font-weight:600; color:var(--text-secondary); word-break:break-all;">${escapeHtml(f.fileName || '-')}</div>
              ${f.fileSize ? `<div style="font-size:11.5px; color:var(--text-muted);">${escapeHtml(f.fileSize)}</div>` : ''}
            </td>
            <td style="white-space:nowrap; font-size:12px; color:var(--text-muted);">${escapeHtml(f.uploadedAt || '-')}</td>
            <td style="text-align:right; white-space:nowrap;">
              ${href !== '#' ? `
                <a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer" class="btn-icon" title="ดาวน์โหลด / เปิดดู" style="display:inline-flex;">
                  <i data-lucide="download" style="width:14px;height:14px;"></i>
                </a>
              ` : ''}
              <button class="btn-icon" onclick="confirmDeleteDownloadFile('${escapeJsStr(f.id)}')" title="ลบไฟล์" style="color:var(--danger); margin-left:4px;">
                <i data-lucide="trash-2" style="width:14px;height:14px;"></i>
              </button>
            </td>
          </tr>
        `;
      }).join('') || '<tr><td colspan="4" class="empty-state">ยังไม่มีไฟล์เอกสารสำหรับดาวน์โหลด (กดปุ่ม "อัปโหลดไฟล์ใหม่" เพื่อเพิ่ม)</td></tr>';
    }

    // 4. Inspection Logs Table
    const logsTbody = document.getElementById('manageLogsTbody');
    logsTbody.innerHTML = AppState.logs.map(l => `
      <tr>
        <td style="white-space:nowrap; font-variant-numeric:tabular-nums;">${escapeHtml(l.timestamp)}</td>
        <td>${escapeHtml(l.cycleName)}</td>
        <td><div style="font-weight:600;">${escapeHtml(l.areaCode)} · ${escapeHtml(l.areaName)}</div></td>
        <td>
          <div>${escapeHtml(l.inspectorName)}</div>
          <div style="font-size:11.5px; color:var(--text-muted);">${escapeHtml(l.inspectorEmail || '')}</div>
        </td>
        <td>
          ${getStatusBadgeHtml(l.status)}
          <div style="font-size:11.5px; color:var(--text-muted); margin-top:3px;">${l.passedCount}/${l.totalCount} ข้อ</div>
        </td>
        <td style="max-width:240px;">${escapeHtml(l.note || '-')}</td>
        <td style="text-align:right; white-space:nowrap;">
          <button class="btn-icon" onclick="confirmDeleteInspectionLog('${escapeJsStr(l.logId)}')" title="ลบประวัตินี้" style="color:var(--danger);">
            <i data-lucide="trash-2" style="width:14px;height:14px;"></i>
          </button>
        </td>
      </tr>
    `).join('') || '<tr><td colspan="7" class="empty-state">ยังไม่มีประวัติการตรวจสอบและยืนยันในระบบ</td></tr>';

    // 5. Inspection Open-Close Schedule Form
    const win = AppState.inspectionWindow || {};
    const schedEnabledEl = document.getElementById('schedEnabled');
    const schedOpenEl = document.getElementById('schedOpenAt');
    const schedCloseEl = document.getElementById('schedCloseAt');
    const schedBadgeEl = document.getElementById('adminScheduleStatusBadge');
    if (schedEnabledEl) schedEnabledEl.value = win.enabled ? 'true' : 'false';
    if (schedOpenEl) schedOpenEl.value = win.openAt || '';
    if (schedCloseEl) schedCloseEl.value = win.closeAt || '';
    if (schedBadgeEl) {
      if (!win.enabled) {
        schedBadgeEl.className = 'badge badge-confirmed';
        schedBadgeEl.textContent = 'เปิดตลอดเวลา';
      } else if (win.state === 'open') {
        schedBadgeEl.className = 'badge badge-confirmed';
        schedBadgeEl.textContent = 'กำลังเปิดรับตรวจสอบ';
      } else if (win.state === 'before_open') {
        schedBadgeEl.className = 'badge badge-pending';
        schedBadgeEl.textContent = 'รอถึงเวลาเปิด';
      } else {
        schedBadgeEl.className = 'badge badge-issue';
        schedBadgeEl.textContent = 'ปิดรับแล้ว';
      }
    }
    toggleScheduleInputs();

    // 6. Settings Form
    document.getElementById('cfgOrgName').value = AppState.settings.orgName || '';
    document.getElementById('cfgOrgSubName').value = AppState.settings.orgSubName || '';
    document.getElementById('cfgCycleName').value = AppState.settings.cycleName || '';
    document.getElementById('cfgPeriodText').value = AppState.settings.periodText || '';
    document.getElementById('cfgRevisedDate').value = AppState.settings.revisedDate || '';
    document.getElementById('cfgLineGroupUrl').value = getLineGroupUrl();
    document.getElementById('cfgEmergencyNote').value = AppState.settings.emergencyNote || '';
  }

  // =========================================================================
  // ADMIN CRUD HANDLERS (Pass AppState.adminPin for Backend Guard)
  // =========================================================================
  async function moveContact(index, delta) {
    if (!AppState.adminUnlocked) {
      switchView('admin');
      return;
    }
    const targetIdx = index + delta;
    if (targetIdx < 0 || targetIdx >= AppState.contacts.length) return;

    const list = [...AppState.contacts];
    const [moved] = list.splice(index, 1);
    list.splice(targetIdx, 0, moved);
    list.forEach((c, i) => { c.priority = i + 1; });
    AppState.contacts = list;
    renderAllViews();

    try {
      const res = await gasRun('reorderContacts', list.map(c => c.id), AppState.adminPin);
      if (res && res.data) applyData(res.data);
      showToast('บันทึกลำดับการติดต่อใหม่เรียบร้อยแล้ว', 'success');
    } catch (err) {
      showToast('บันทึกลำดับไม่สำเร็จ: ' + (err.message || err), 'error');
      loadInitialData();
    }
  }

  function openContactModal(contactId = null, focusEmail = false) {
    if (!AppState.adminUnlocked) {
      switchView('admin');
      return;
    }
    document.getElementById('contactForm').reset();
    if (contactId) {
      const c = AppState.contacts.find(x => x.id === contactId);
      if (!c) return;
      document.getElementById('contactModalTitle').textContent = focusEmail ? 'เพิ่ม / แก้ไขอีเมลผู้ติดต่อ' : 'แก้ไขข้อมูลผู้ติดต่อฉุกเฉิน';
      document.getElementById('cId').value = c.id;
      document.getElementById('cPriority').value = c.priority;
      document.getElementById('cGroupType').value = c.groupType || 'network';
      document.getElementById('cLevelLabel').value = c.levelLabel;
      document.getElementById('cFullName').value = c.fullName;
      document.getElementById('cRole').value = c.role;
      document.getElementById('cDepartment').value = c.department;
      document.getElementById('cExt').value = c.ext || '';
      document.getElementById('cPhone').value = c.phone;
      document.getElementById('cEmail').value = c.email;
      document.getElementById('cLineId').value = c.lineId;
      document.getElementById('cAvailability').value = c.availability;
      document.getElementById('cZone').value = c.zone;
      document.getElementById('cNote').value = c.note;
    } else {
      const nextPriority = AppState.contacts.length + 1;
      document.getElementById('contactModalTitle').textContent = 'เพิ่มผู้ติดต่อฉุกเฉิน ERT';
      document.getElementById('cId').value = '';
      document.getElementById('cPriority').value = nextPriority;
      document.getElementById('cGroupType').value = 'network';
      document.getElementById('cLineId').value = 'ERT OF TOHOKU';
      document.getElementById('cAvailability').value = 'เครือข่าย ERT';
    }
    document.getElementById('contactModal').classList.add('open');
    refreshIcons();
    if (focusEmail) {
      setTimeout(() => document.getElementById('cEmail')?.focus(), 80);
    }
  }

  async function handleSaveContact(e) {
    e.preventDefault();
    const payload = {
      id: document.getElementById('cId').value,
      priority: Number(document.getElementById('cPriority').value) || 1,
      groupType: document.getElementById('cGroupType').value,
      levelLabel: document.getElementById('cLevelLabel').value,
      fullName: document.getElementById('cFullName').value,
      role: document.getElementById('cRole').value,
      department: document.getElementById('cDepartment').value,
      ext: document.getElementById('cExt').value,
      phone: document.getElementById('cPhone').value,
      email: document.getElementById('cEmail').value,
      lineId: document.getElementById('cLineId').value,
      availability: document.getElementById('cAvailability').value,
      zone: document.getElementById('cZone').value,
      note: document.getElementById('cNote').value
    };
    closeModal('contactModal');
    setBusy(true, 'กำลังบันทึกผู้ติดต่อฉุกเฉิน...');
    try {
      const res = await gasRun('saveContact', payload, AppState.adminPin);
      if (res && res.data) applyData(res.data);
      showToast('บันทึกข้อมูลผู้ติดต่อฉุกเฉินเรียบร้อยแล้ว', 'success');
    } catch (err) {
      showToast('บันทึกไม่สำเร็จ: ' + (err.message || err), 'error');
    } finally {
      setBusy(false);
    }
  }

  async function confirmDeleteContact(contactId) {
    const contact = AppState.contacts.find(c => c.id === contactId);
    const fullName = contact ? contact.fullName : contactId;
    const ok = await showConfirmDialog({
      variant: 'danger',
      icon: 'trash-2',
      title: 'ลบผู้ติดต่อฉุกเฉิน',
      message: 'ต้องการลบรายชื่อนี้ออกจากลำดับการประสานงานเหตุฉุกเฉินใช่หรือไม่?',
      highlight: contact ? `ลำดับที่ ${contact.priority} · ${fullName} (${contact.phone || '-'})` : fullName,
      confirmText: 'ลบผู้ติดต่อ',
      cancelText: 'ยกเลิก'
    });
    if (!ok) return;

    setBusy(true, 'กำลังลบข้อมูลผู้ติดต่อ...');
    try {
      const res = await gasRun('deleteContact', contactId, AppState.adminPin);
      if (res && res.data) applyData(res.data);
      showToast('ลบผู้ติดต่อเรียบร้อยแล้ว', 'success');
    } catch (err) {
      showToast('ลบไม่สำเร็จ: ' + (err.message || err), 'error');
    } finally {
      setBusy(false);
    }
  }

  async function moveArea(index, delta) {
    if (!AppState.adminUnlocked) {
      switchView('admin');
      return;
    }
    const targetIdx = index + delta;
    if (targetIdx < 0 || targetIdx >= AppState.areas.length) return;

    const list = [...AppState.areas];
    const [moved] = list.splice(index, 1);
    list.splice(targetIdx, 0, moved);
    AppState.areas = list;
    renderAllViews();

    try {
      const res = await gasRun('reorderWorkAreas', list.map(a => a.id), AppState.adminPin);
      if (res && res.data) applyData(res.data);
      showToast('บันทึกลำดับแผนก/พื้นที่ใหม่เรียบร้อยแล้ว', 'success');
    } catch (err) {
      showToast('บันทึกลำดับไม่สำเร็จ: ' + (err.message || err), 'error');
      loadInitialData();
    }
  }

  function openAreaModal(areaId = null) {
    document.getElementById('areaForm').reset();
    if (areaId) {
      const a = AppState.areas.find(x => x.id === areaId);
      if (!a) return;
      document.getElementById('areaModalTitle').textContent = 'แก้ไขพื้นที่รับผิดชอบ';
      document.getElementById('aId').value = a.id;
      document.getElementById('aCode').value = a.areaCode;
      document.getElementById('aRiskLevel').value = a.riskLevel;
      document.getElementById('aName').value = a.areaName;
      document.getElementById('aBuilding').value = a.building;
      document.getElementById('aDepartment').value = a.department;
      document.getElementById('aOwnerName').value = a.ownerName;
      document.getElementById('aOwnerPhone').value = a.ownerPhone;
      document.getElementById('aOwnerEmail').value = a.ownerEmail;
    } else {
      document.getElementById('areaModalTitle').textContent = 'เพิ่มพื้นที่รับผิดชอบ';
      document.getElementById('aId').value = '';
    }
    document.getElementById('areaModal').classList.add('open');
    refreshIcons();
  }

  async function handleSaveArea(e) {
    e.preventDefault();
    const payload = {
      id: document.getElementById('aId').value,
      areaCode: document.getElementById('aCode').value,
      riskLevel: document.getElementById('aRiskLevel').value,
      areaName: document.getElementById('aName').value,
      building: document.getElementById('aBuilding').value,
      department: document.getElementById('aDepartment').value,
      ownerName: document.getElementById('aOwnerName').value,
      ownerPhone: document.getElementById('aOwnerPhone').value,
      ownerEmail: document.getElementById('aOwnerEmail').value
    };
    closeModal('areaModal');
    setBusy(true, 'กำลังบันทึกข้อมูลพื้นที่...');
    try {
      const res = await gasRun('saveWorkArea', payload, AppState.adminPin);
      if (res && res.data) applyData(res.data);
      showToast('บันทึกข้อมูลพื้นที่เรียบร้อยแล้ว', 'success');
    } catch (err) {
      showToast('บันทึกไม่สำเร็จ: ' + (err.message || err), 'error');
    } finally {
      setBusy(false);
    }
  }

  async function confirmDeleteArea(areaId) {
    const area = AppState.areas.find(a => a.id === areaId);
    const areaName = area ? area.areaName : areaId;
    const ok = await showConfirmDialog({
      variant: 'danger',
      icon: 'trash-2',
      title: 'ลบพื้นที่รับผิดชอบ',
      message: 'ต้องการลบพื้นที่ทำงานนี้ออกจากรายการตรวจสอบใช่หรือไม่? (ประวัติย้อนหลังใน Logs จะยังคงอยู่)',
      highlight: area ? `${area.areaCode} · ${areaName}` : areaName,
      confirmText: 'ลบพื้นที่',
      cancelText: 'ยกเลิก'
    });
    if (!ok) return;

    setBusy(true, 'กำลังลบพื้นที่...');
    try {
      const res = await gasRun('deleteWorkArea', areaId, AppState.adminPin);
      if (res && res.data) applyData(res.data);
      showToast('ลบพื้นที่เรียบร้อยแล้ว', 'success');
    } catch (err) {
      showToast('ลบไม่สำเร็จ: ' + (err.message || err), 'error');
    } finally {
      setBusy(false);
    }
  }

  function openMeasureModal(measureId = null) {
    document.getElementById('measureForm').reset();
    if (measureId) {
      const m = AppState.measures.find(x => x.id === measureId);
      if (!m) return;
      document.getElementById('measureModalTitle').textContent = 'แก้ไขมาตรการความปลอดภัย';
      document.getElementById('mId').value = m.id;
      document.getElementById('mOrder').value = m.order;
      document.getElementById('mCategory').value = m.category;
      document.getElementById('mTitle').value = m.title;
      document.getElementById('mDesc').value = m.description;
      document.getElementById('mActive').value = String(m.active);
    } else {
      document.getElementById('measureModalTitle').textContent = 'เพิ่มมาตรการความปลอดภัย';
      document.getElementById('mId').value = '';
      document.getElementById('mOrder').value = AppState.measures.length + 1;
      document.getElementById('mActive').value = 'true';
    }
    document.getElementById('measureModal').classList.add('open');
    refreshIcons();
  }

  async function handleSaveMeasure(e) {
    e.preventDefault();
    const payload = {
      id: document.getElementById('mId').value,
      order: Number(document.getElementById('mOrder').value) || 1,
      category: document.getElementById('mCategory').value,
      title: document.getElementById('mTitle').value,
      description: document.getElementById('mDesc').value,
      active: document.getElementById('mActive').value === 'true',
      required: true
    };
    closeModal('measureModal');
    setBusy(true, 'กำลังบันทึกมาตรการความปลอดภัย...');
    try {
      const res = await gasRun('saveSafetyMeasure', payload, AppState.adminPin);
      if (res && res.data) applyData(res.data);
      showToast('บันทึกมาตรการความปลอดภัยเรียบร้อยแล้ว', 'success');
    } catch (err) {
      showToast('บันทึกไม่สำเร็จ: ' + (err.message || err), 'error');
    } finally {
      setBusy(false);
    }
  }

  async function confirmDeleteMeasure(measureId) {
    const measure = AppState.measures.find(m => m.id === measureId);
    const title = measure ? measure.title : measureId;
    const ok = await showConfirmDialog({
      variant: 'danger',
      icon: 'trash-2',
      title: 'ลบมาตรการความปลอดภัย',
      message: 'ต้องการลบหัวข้อมาตรการความปลอดภัยนี้ออกจากแบบตรวจสอบใช่หรือไม่?',
      highlight: measure ? `ข้อที่ ${measure.order} · ${title}` : title,
      confirmText: 'ลบมาตรการ',
      cancelText: 'ยกเลิก'
    });
    if (!ok) return;

    setBusy(true, 'กำลังลบมาตรการ...');
    try {
      const res = await gasRun('deleteSafetyMeasure', measureId, AppState.adminPin);
      if (res && res.data) applyData(res.data);
      showToast('ลบมาตรการเรียบร้อยแล้ว', 'success');
    } catch (err) {
      showToast('ลบไม่สำเร็จ: ' + (err.message || err), 'error');
    } finally {
      setBusy(false);
    }
  }

  // =========================================================================
  // ADMIN HOLIDAY FLOWCHART CRUD HANDLERS
  // =========================================================================
  async function handleSaveFlowchartHeaders(e) {
    e.preventDefault();
    const titleEn = document.getElementById('flwTitleEn').value;
    const titleTh = document.getElementById('flwTitleTh').value;
    setBusy(true, 'กำลังบันทึกหัวข้อแผนผังหน้าแรก...');
    try {
      const res = await gasRun('saveFlowchartHeaders', titleEn, titleTh, AppState.adminPin);
      if (res && res.data) applyData(res.data);
      showToast('บันทึกหัวข้อแผนผังเรียบร้อยแล้ว', 'success');
    } catch (err) {
      showToast('บันทึกไม่สำเร็จ: ' + (err.message || err), 'error');
    } finally {
      setBusy(false);
    }
  }

  function syncBranchTitleSuggestion() {
    const order = Number(document.getElementById('fcBranchOrder').value) || 1;
    const existing = AppState.holidayFlowchart.find(x => x.branchOrder === order);
    const defaults = {
      1: 'มาตรการเกี่ยวกับอัคคีภัย',
      2: 'มาตรการด้านทรัพย์สิน',
      3: 'บุคคลภายนอก / ผู้รับเหมา'
    };
    document.getElementById('fcBranchTitle').value = existing ? existing.branchTitle : (defaults[order] || '');
  }

  function toggleFlowchartActionFields() {
    const val = document.getElementById('fcActionLink').value;
    const labelGroup = document.getElementById('fcActionLabelGroup');
    const urlGroup = document.getElementById('fcActionUrlGroup');
    const urlInput = document.getElementById('fcActionUrl');
    const labelInput = document.getElementById('fcActionLabel');

    labelGroup.style.display = val ? 'flex' : 'none';
    urlGroup.style.display = val === 'external' ? 'flex' : 'none';
    urlInput.required = val === 'external';

    if (!labelInput.value.trim()) {
      const defaults = {
        critical: 'แจ้งเครื่องจักรเปิดตลอด (Critical Equipment)',
        ert: 'เปิดแผนผังติดต่อฉุกเฉิน ERT',
        safety: 'ตรวจยืนยันความปลอดภัยพื้นที่',
        external: ''
      };
      if (defaults[val]) labelInput.value = defaults[val];
    }
  }

  function openFlowchartCardModal(cardId = null) {
    document.getElementById('flowchartCardForm').reset();
    if (cardId) {
      const card = AppState.holidayFlowchart.find(x => x.id === cardId);
      if (!card) return;
      document.getElementById('flowchartCardModalTitle').textContent = 'แก้ไขกล่องข้อความแผนผังหน้าแรก';
      document.getElementById('fcId').value = card.id;
      document.getElementById('fcBranchOrder').value = String(card.branchOrder);
      document.getElementById('fcCardOrder').value = card.cardOrder;
      document.getElementById('fcBranchTitle').value = card.branchTitle;
      document.getElementById('fcCardTitle').value = card.cardTitle;
      document.getElementById('fcCardTheme').value = card.cardTheme || 'green';
      document.getElementById('fcActionLink').value = card.actionLink || '';
      document.getElementById('fcActionLabel').value = card.actionLabel || '';
      document.getElementById('fcActionUrl').value = card.actionUrl || '';
      document.getElementById('fcContentLines').value = card.contentLines || '';
    } else {
      document.getElementById('flowchartCardModalTitle').textContent = 'เพิ่มกล่องข้อความในแผนผัง';
      document.getElementById('fcId').value = '';
      document.getElementById('fcBranchOrder').value = '1';
      document.getElementById('fcCardOrder').value = AppState.holidayFlowchart.filter(x => x.branchOrder === 1).length + 1;
      document.getElementById('fcActionLabel').value = '';
      document.getElementById('fcActionUrl').value = '';
      syncBranchTitleSuggestion();
    }
    toggleFlowchartActionFields();
    document.getElementById('flowchartCardModal').classList.add('open');
    refreshIcons();
  }

  async function handleSaveFlowchartCard(e) {
    e.preventDefault();
    const actionLink = document.getElementById('fcActionLink').value;
    const actionUrl = (document.getElementById('fcActionUrl').value || '').trim();
    if (actionLink === 'external' && !isHttpUrl(actionUrl)) {
      showToast('กรุณากรอก URL ที่ขึ้นต้นด้วย https:// หรือ http://', 'error');
      document.getElementById('fcActionUrl')?.focus();
      return;
    }

    const payload = {
      id: document.getElementById('fcId').value,
      branchOrder: Number(document.getElementById('fcBranchOrder').value) || 1,
      branchTitle: document.getElementById('fcBranchTitle').value,
      branchTheme: 'blue',
      cardOrder: Number(document.getElementById('fcCardOrder').value) || 1,
      cardTitle: document.getElementById('fcCardTitle').value,
      cardTheme: document.getElementById('fcCardTheme').value,
      actionLink,
      actionLabel: document.getElementById('fcActionLabel').value,
      actionUrl,
      contentLines: document.getElementById('fcContentLines').value
    };
    closeModal('flowchartCardModal');
    setBusy(true, 'กำลังบันทึกข้อความแผนผังหน้าแรก...');
    try {
      const res = await gasRun('saveHolidayFlowchartCard', payload, AppState.adminPin);
      if (res && res.data) applyData(res.data);
      showToast('อัปเดตข้อความแผนผังหน้าแรกเรียบร้อยแล้ว', 'success');
    } catch (err) {
      showToast('บันทึกไม่สำเร็จ: ' + (err.message || err), 'error');
    } finally {
      setBusy(false);
    }
  }

  async function confirmDeleteFlowchartCard(cardId) {
    const card = AppState.holidayFlowchart.find(x => x.id === cardId);
    const ok = await showConfirmDialog({
      variant: 'danger',
      icon: 'trash-2',
      title: 'ลบกล่องข้อความในแผนผัง',
      message: 'ต้องการลบกล่องข้อความนี้ออกจากแผนผังมาตรการหน้าแรกใช่หรือไม่?',
      highlight: card ? `${card.branchTitle} · ${card.cardTitle}` : cardId,
      confirmText: 'ลบกล่องข้อความ',
      cancelText: 'ยกเลิก'
    });
    if (!ok) return;

    setBusy(true, 'กำลังลบกล่องข้อความ...');
    try {
      const res = await gasRun('deleteHolidayFlowchartCard', cardId, AppState.adminPin);
      if (res && res.data) applyData(res.data);
      showToast('ลบกล่องข้อความเรียบร้อยแล้ว', 'success');
    } catch (err) {
      showToast('ลบไม่สำเร็จ: ' + (err.message || err), 'error');
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveSettings(e) {
    e.preventDefault();
    const payload = {
      orgName: document.getElementById('cfgOrgName').value,
      orgSubName: document.getElementById('cfgOrgSubName').value,
      cycleName: document.getElementById('cfgCycleName').value,
      periodText: document.getElementById('cfgPeriodText').value,
      revisedDate: document.getElementById('cfgRevisedDate').value,
      lineGroupUrl: document.getElementById('cfgLineGroupUrl').value,
      emergencyNote: document.getElementById('cfgEmergencyNote').value
    };
    setBusy(true, 'กำลังบันทึกการตั้งค่า...');
    try {
      const res = await gasRun('saveSettings', payload, AppState.adminPin);
      if (res && res.data) applyData(res.data);
      showToast('บันทึกการตั้งค่าเรียบร้อยแล้ว', 'success');
    } catch (err) {
      showToast('บันทึกไม่สำเร็จ: ' + (err.message || err), 'error');
    } finally {
      setBusy(false);
    }
  }

  async function handleStartNewCycle() {
    const newName = (document.getElementById('newCycleNameInput').value || '').trim();
    const newPeriod = (document.getElementById('newCyclePeriodInput').value || '').trim();
    const ok = await showConfirmDialog({
      variant: 'warning',
      icon: 'rotate-ccw',
      title: 'เริ่มรอบการตรวจสอบใหม่',
      message: 'ระบบจะรีเซ็ตสถานะทุกแผนกเป็น "รอตรวจสอบ" เพื่อเตรียมพร้อมสำหรับวันหยุดยาวรอบถัดไป โดยประวัติการยืนยันเดิมทั้งหมดจะยังคงถูกเก็บไว้ในชีต InspectionLogs',
      highlight: newName ? `ชื่อรอบใหม่: ${newName}` : 'ใช้ชื่อรอบการตรวจสอบปัจจุบัน',
      confirmText: 'ยืนยันเริ่มรอบใหม่',
      cancelText: 'ยกเลิก'
    });
    if (!ok) return;

    setBusy(true, 'กำลังเริ่มรอบการตรวจสอบใหม่...');
    try {
      const res = await gasRun('startNewInspectionCycle', newName, newPeriod, AppState.adminPin);
      if (res && res.data) applyData(res.data);
      document.getElementById('newCycleNameInput').value = '';
      document.getElementById('newCyclePeriodInput').value = '';
      showToast('เริ่มรอบการตรวจสอบใหม่เรียบร้อยแล้ว', 'success');
    } catch (err) {
      showToast('ดำเนินการไม่สำเร็จ: ' + (err.message || err), 'error');
    } finally {
      setBusy(false);
    }
  }

  function exportLogsCsv() {
    if (!AppState.logs.length) {
      showToast('ยังไม่มีประวัติการตรวจสอบให้ส่งออก', 'info');
      return;
    }
    const headers = ['LogID', 'วัน-เวลา', 'รอบการตรวจสอบ', 'รหัสพื้นที่', 'ชื่อพื้นที่', 'ผู้ตรวจสอบ', 'อีเมล', 'สถานะ', 'ผ่าน', 'ทั้งหมด', 'หมายเหตุ'];
    const rows = AppState.logs.map(l => [
      l.logId, l.timestamp, l.cycleName, l.areaCode, l.areaName,
      l.inspectorName, l.inspectorEmail, l.status, l.passedCount, l.totalCount, l.note
    ].map(v => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`).join(','));

    const csv = String.fromCharCode(0xFEFF) + [headers.join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `tohoku-safety-logs-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('ส่งออกไฟล์ CSV เรียบร้อยแล้ว', 'success');
  }

  async function confirmDeleteInspectionLog(logId) {
    if (!AppState.adminUnlocked) {
      showToast('เฉพาะแอดมินเท่านั้นที่สามารถลบประวัติได้', 'error');
      return;
    }
    const log = (AppState.logs || []).find(l => l.logId === logId);
    const ok = await showConfirmDialog({
      variant: 'danger',
      icon: 'trash-2',
      title: 'ลบประวัติการตรวจสอบรายการนี้',
      message: 'ต้องการลบประวัติการตรวจสอบรายการนี้ออกจากระบบใช่หรือไม่? (ไม่สามารถกู้คืนได้)',
      highlight: log ? `${log.timestamp} · ${log.areaCode} (${log.inspectorName})` : logId,
      confirmText: 'ลบรายการนี้',
      cancelText: 'ยกเลิก'
    });
    if (!ok) return;

    setBusy(true, 'กำลังลบประวัติการตรวจสอบ...');
    try {
      const res = await gasRun('deleteInspectionLog', logId, AppState.adminPin);
      if (res && res.data) applyData(res.data);
      showToast('ลบประวัติการตรวจสอบเรียบร้อยแล้ว', 'success');
    } catch (err) {
      showToast('ลบไม่สำเร็จ: ' + (err.message || err), 'error');
    } finally {
      setBusy(false);
    }
  }

  async function confirmClearInspectionLogs() {
    if (!AppState.adminUnlocked) {
      showToast('เฉพาะแอดมินเท่านั้นที่สามารถรีเซ็ตประวัติได้', 'error');
      return;
    }
    if (!AppState.logs || !AppState.logs.length) {
      showToast('ยังไม่มีประวัติการตรวจสอบในระบบ', 'info');
      return;
    }
    const count = AppState.logs.length;
    const ok = await showConfirmDialog({
      variant: 'danger',
      icon: 'rotate-ccw',
      title: 'รีเซ็ตประวัติการตรวจสอบทั้งหมด',
      message: 'ต้องการล้างประวัติการตรวจสอบและยืนยันความปลอดภัยทั้งหมดออกจากฐานข้อมูลใช่หรือไม่? แนะนำให้กด "ส่งออก CSV" เก็บไว้ก่อนหากต้องการสำรองข้อมูล (การกระทำนี้ไม่สามารถย้อนกลับได้)',
      highlight: `กำลังจะลบประวัติทั้งหมด ${count} รายการ`,
      confirmText: 'ยืนยันรีเซ็ตประวัติทั้งหมด',
      cancelText: 'ยกเลิก'
    });
    if (!ok) return;

    setBusy(true, 'กำลังรีเซ็ตประวัติการตรวจสอบทั้งหมด...');
    try {
      const res = await gasRun('clearInspectionLogs', AppState.adminPin);
      if (res && res.data) applyData(res.data);
      showToast('รีเซ็ตประวัติการตรวจสอบทั้งหมดเรียบร้อยแล้ว', 'success');
    } catch (err) {
      showToast('รีเซ็ตไม่สำเร็จ: ' + (err.message || err), 'error');
    } finally {
      setBusy(false);
    }
  }

  function closeModal(modalId) {
    document.getElementById(modalId)?.classList.remove('open');
  }

  function mockBackend() {
    return {
      settings: {}, contacts: [], areas: [], measures: [], hotlines: [],
      criticalEquipment: [], holidayFlowchart: [], downloadFiles: [],
      inspectionWindow: { enabled: false, state: 'always_open', isOpen: true, openAt: '', closeAt: '' },
      logs: []
    };
  }




  // =========================================================================
  // ADMIN SCHEDULE & DOWNLOADABLE FILE UPLOAD HANDLERS
  // =========================================================================
  function toggleScheduleInputs() {
    const enabled = document.getElementById('schedEnabled')?.value === 'true';
    const openGrp = document.getElementById('schedOpenGroup');
    const closeGrp = document.getElementById('schedCloseGroup');
    const openEl = document.getElementById('schedOpenAt');
    const closeEl = document.getElementById('schedCloseAt');
    if (openGrp) openGrp.style.opacity = enabled ? '1' : '0.45';
    if (closeGrp) closeGrp.style.opacity = enabled ? '1' : '0.45';
    if (openEl) openEl.disabled = !enabled;
    if (closeEl) closeEl.disabled = !enabled;
  }

  async function handleSaveSchedule(e) {
    e.preventDefault();
    const enabled = document.getElementById('schedEnabled').value === 'true';
    const openAt = (document.getElementById('schedOpenAt').value || '').trim();
    const closeAt = (document.getElementById('schedCloseAt').value || '').trim();

    if (enabled && !openAt && !closeAt) {
      showToast('กรุณากำหนดวัน-เวลาเปิดหรือปิดอย่างน้อย 1 ช่อง', 'error');
      return;
    }
    if (enabled && openAt && closeAt && closeAt <= openAt) {
      showToast('วัน-เวลาปิดรับต้องมากกว่าวัน-เวลาเปิดรับ', 'error');
      return;
    }

    setBusy(true, 'กำลังบันทึกช่วงเวลาเปิด-ปิดแบบตรวจสอบ...');
    try {
      const res = await gasRun('saveInspectionSchedule', { enabled, openAt, closeAt }, AppState.adminPin);
      if (res && res.data) applyData(res.data);
      showToast('บันทึกช่วงวัน-เวลา เปิด-ปิด เรียบร้อยแล้ว', 'success');
    } catch (err) {
      showToast('บันทึกไม่สำเร็จ: ' + (err.message || err), 'error');
    } finally {
      setBusy(false);
    }
  }

  function openUploadFileModal() {
    if (!AppState.adminUnlocked) {
      switchView('admin');
      return;
    }
    document.getElementById('uploadFileForm').reset();
    document.getElementById('docSourceMode').value = 'upload';
    toggleDocSourceMode();
    document.getElementById('uploadFileModal').classList.add('open');
    refreshIcons();
  }

  function toggleDocSourceMode() {
    const mode = document.getElementById('docSourceMode')?.value || 'upload';
    const upGrp = document.getElementById('docFileUploadGroup');
    const urlGrp = document.getElementById('docExternalUrlGroup');
    const fileIn = document.getElementById('docFileInput');
    const urlIn = document.getElementById('docExternalUrl');

    if (upGrp) upGrp.style.display = mode === 'upload' ? 'flex' : 'none';
    if (urlGrp) urlGrp.style.display = mode === 'link' ? 'flex' : 'none';
    if (fileIn) fileIn.required = mode === 'upload';
    if (urlIn) urlIn.required = mode === 'link';
  }

  function formatFileSizeBytes(bytes) {
    const b = Number(bytes) || 0;
    if (b <= 0) return '';
    if (b < 1024) return `${b} B`;
    if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
    return `${(b / (1024 * 1024)).toFixed(2)} MB`;
  }

  function readFileAsBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('ไม่สามารถอ่านไฟล์ได้'));
      reader.onload = () => {
        const res = String(reader.result || '');
        const commaIdx = res.indexOf(',');
        resolve(commaIdx >= 0 ? res.slice(commaIdx + 1) : res);
      };
      reader.readAsDataURL(file);
    });
  }

  async function handleUploadDownloadFile(e) {
    e.preventDefault();
    const title = (document.getElementById('docTitle').value || '').trim();
    const description = (document.getElementById('docDesc').value || '').trim();
    const mode = document.getElementById('docSourceMode').value;

    if (!title) {
      showToast('กรุณาระบุชื่อเอกสาร / ไฟล์', 'error');
      return;
    }

    const payload = { title, description };

    if (mode === 'upload') {
      const fileInput = document.getElementById('docFileInput');
      const file = fileInput && fileInput.files && fileInput.files[0];
      if (!file) {
        showToast('กรุณาเลือกไฟล์ที่ต้องการอัปโหลด', 'error');
        return;
      }
      const isImg = Boolean(file.type && file.type.startsWith('image/'));
      if (!isImg && file.size > 3 * 1024 * 1024) {
        showToast('ขนาดไฟล์เกิน 3 MB กรุณาย่อขนาดไฟล์หรือเปลี่ยนไปใช้วิธี "วางลิงก์ไฟล์ (Google Drive / URL)"', 'error');
        return;
      }
      if (isImg && file.size > 20 * 1024 * 1024) {
        showToast('ไฟล์รูปภาพใหญ่เกิน 20 MB กรุณาเลือกรูปใหม่', 'error');
        return;
      }
      closeModal('uploadFileModal');
      setBusy(true, isImg ? 'กำลังปรับความละเอียดรูปและอัปโหลดไปยัง Firebase...' : 'กำลังอัปโหลดไฟล์ไปยัง Firebase...', 10);
      try {
        let optNote = '';
        if (isImg) {
          const opt = await compressImageFile(file, { maxDim: 1400, quality: 0.76, maxBytes: 350000, minQuality: 0.45 });
          payload.base64Data = opt.base64;
          const baseName = String(file.name || 'image').replace(/\.[^.]+$/, '');
          payload.fileName = `${baseName}.jpg`;
          payload.mimeType = 'image/jpeg';
          payload.fileSize = formatFileSizeBytes(opt.compressedBytes);
          if (opt.savedPct > 0) {
            optNote = ` (ปรับขนาด ${opt.width}×${opt.height} px · ประหยัด ${opt.savedPct}%)`;
          }
        } else {
          payload.base64Data = await readFileAsBase64(file);
          payload.fileName = file.name;
          payload.mimeType = file.type || 'application/octet-stream';
          payload.fileSize = formatFileSizeBytes(file.size);
        }
        const res = await gasRun('uploadDownloadFile', payload, AppState.adminPin);
        if (res && res.data) applyData(res.data);
        setBusy(false);
        showToast('อัปโหลดและเผยแพร่ไฟล์เรียบร้อยแล้ว' + optNote, 'success');
      } catch (err) {
        setBusy(false);
        await showResultDialog({
          variant: 'danger',
          icon: 'alert-circle',
          title: 'อัปโหลดไฟล์ไม่สำเร็จ',
          message: String(err && err.message ? err.message : err || 'เกิดข้อผิดพลาดระหว่างอัปโหลดไฟล์'),
          confirmText: 'รับทราบ'
        });
      }
    } else {
      const externalUrl = (document.getElementById('docExternalUrl').value || '').trim();
      if (!isHttpUrl(externalUrl)) {
        showToast('กรุณากรอก URL ที่ขึ้นต้นด้วย https:// หรือ http://', 'error');
        return;
      }
      payload.externalUrl = externalUrl;
      payload.fileName = 'Google Drive / External Link';
      payload.mimeType = 'text/uri-list';
      closeModal('uploadFileModal');
      setBusy(true, 'กำลังบันทึกลิงก์ไฟล์...');
      try {
        const res = await gasRun('uploadDownloadFile', payload, AppState.adminPin);
        if (res && res.data) applyData(res.data);
        showToast('เพิ่มไฟล์สำหรับดาวน์โหลดเรียบร้อยแล้ว', 'success');
      } catch (err) {
        showToast('บันทึกไม่สำเร็จ: ' + (err.message || err), 'error');
      } finally {
        setBusy(false);
      }
    }
  }

  async function confirmDeleteDownloadFile(docId) {
    const doc = (AppState.downloadFiles || []).find(f => f.id === docId);
    const ok = await showConfirmDialog({
      variant: 'danger',
      icon: 'trash-2',
      title: 'ลบไฟล์ดาวน์โหลด',
      message: 'ต้องการลบไฟล์เอกสารนี้ออกจากหน้าเว็บใช่หรือไม่?',
      highlight: doc ? `${doc.title} (${doc.fileName || '-'})` : docId,
      confirmText: 'ลบไฟล์',
      cancelText: 'ยกเลิก'
    });
    if (!ok) return;

    setBusy(true, 'กำลังลบไฟล์...');
    try {
      const res = await gasRun('deleteDownloadFile', docId, AppState.adminPin);
      if (res && res.data) applyData(res.data);
      showToast('ลบไฟล์ดาวน์โหลดเรียบร้อยแล้ว', 'success');
    } catch (err) {
      showToast('ลบไม่สำเร็จ: ' + (err.message || err), 'error');
    } finally {
      setBusy(false);
    }
  }

  // =========================================================================
  // FACTORY LAY-OUT MAP VIEWER & PIN PICKER (LAZY-LOADED FOR FAST STARTUP)
  // =========================================================================
  function getLayoutMapImageSrc() {
    AppState.layoutMapSrc = '/layout-map.jpg';
    return AppState.layoutMapSrc;
  }

  async function ensureLayoutMapLoaded() {
    AppState.layoutMapSrc = '/layout-map.jpg';
    return AppState.layoutMapSrc;
  }

  function handleEqPinPickerClick(e) {
    const img = document.getElementById('eqPinPickerImg');
    if (!img) return;
    const rect = img.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const x = Math.round(Math.max(0, Math.min(100, ((e.clientX - rect.left) / rect.width) * 100)) * 100) / 100;
    const y = Math.round(Math.max(0, Math.min(100, ((e.clientY - rect.top) / rect.height) * 100)) * 100) / 100;
    AppState.eqDraftPinX = x;
    AppState.eqDraftPinY = y;
    AppState.eqPinUpdated = true;
    renderEqPinPickerMarkers();
  }

  function clearEqDraftPin() {
    AppState.eqDraftPinX = null;
    AppState.eqDraftPinY = null;
    AppState.eqPinUpdated = true;
    renderEqPinPickerMarkers();
  }

  function renderEqPinPickerMarkers() {
    const markersEl = document.getElementById('eqPinPickerMarkers');
    const coordEl = document.getElementById('eqPinCoordText');
    const clearBtn = document.getElementById('eqClearPinBtn');
    if (!markersEl) return;

    const currentItem = AppState.criticalEquipment.find(x => x.rowNumber === AppState.eqEditingRow);
    const labelNo = currentItem ? `#${currentItem.no}` : 'NEW';
    const others = (AppState.criticalEquipment || []).filter(x => x.rowNumber !== AppState.eqEditingRow && x.pinX != null && x.pinY != null);

    let html = others.map(item => `
      <div class="layout-pin ghost" style="left:${item.pinX}%; top:${item.pinY}%;" title="#${escapeHtml(item.no)} ${escapeHtml(item.name)}">
        <span class="layout-pin-head">#${escapeHtml(item.no)}</span>
        <span class="layout-pin-stem"></span>
      </div>
    `).join('');

    if (AppState.eqDraftPinX != null && AppState.eqDraftPinY != null) {
      html += `
        <div class="layout-pin active" style="left:${AppState.eqDraftPinX}%; top:${AppState.eqDraftPinY}%; pointer-events:none;">
          <span class="layout-pin-head">${escapeHtml(labelNo)}</span>
          <span class="layout-pin-stem"></span>
        </div>
      `;
      if (coordEl) {
        coordEl.className = 'badge badge-confirmed';
        coordEl.textContent = `ปักหมุดแล้ว (${Math.round(AppState.eqDraftPinX)}%, ${Math.round(AppState.eqDraftPinY)}%)`;
      }
      if (clearBtn) clearBtn.style.display = 'inline-flex';
    } else {
      if (coordEl) {
        coordEl.className = 'badge badge-neutral';
        coordEl.textContent = 'ยังไม่ปักหมุด';
      }
      if (clearBtn) clearBtn.style.display = 'none';
    }

    markersEl.innerHTML = html;
  }

  async function openCriticalLayoutModal(focusRowNumber = null) {
    const src = await ensureLayoutMapLoaded(true);
    const imgEl = document.getElementById('layoutViewerImg');
    if (imgEl && src) imgEl.src = src;

    const pinned = (AppState.criticalEquipment || []).filter(x => x.pinX != null && x.pinY != null);
    if (focusRowNumber && pinned.some(x => x.rowNumber === focusRowNumber)) {
      AppState.layoutSelectedRow = focusRowNumber;
    } else if (!AppState.layoutSelectedRow || !pinned.some(x => x.rowNumber === AppState.layoutSelectedRow)) {
      AppState.layoutSelectedRow = pinned.length ? pinned[0].rowNumber : null;
    }

    renderCriticalLayoutModal();
    document.getElementById('criticalLayoutModal').classList.add('open');
    refreshIcons();
  }

  function selectLayoutEquipment(rowNumber) {
    AppState.layoutSelectedRow = rowNumber;
    renderCriticalLayoutModal();
    refreshIcons();
  }

  function openEditFromLayout(rowNumber) {
    closeModal('criticalLayoutModal');
    openCriticalEqModal(rowNumber);
  }

  function renderCriticalLayoutModal() {
    const markersEl = document.getElementById('layoutViewerMarkers');
    const detailEl = document.getElementById('layoutSelectedDetail');
    const legendEl = document.getElementById('layoutLegendList');
    const badgeEl = document.getElementById('layoutPinnedCountBadge');
    const subEl = document.getElementById('critLayoutSummarySub');
    const headEl = document.getElementById('layoutLegendHeading');
    if (!markersEl || !detailEl || !legendEl) return;

    const en = isEn();
    const allItems = AppState.criticalEquipment || [];
    const pinned = allItems.filter(x => x.pinX != null && x.pinY != null);

    if (badgeEl) badgeEl.textContent = `${pinned.length} / ${allItems.length}`;
    if (headEl) headEl.textContent = en ? 'Pinned Equipment on Lay-out' : 'รายการที่ปักหมุดบนแผนผัง';
    if (subEl) {
      subEl.textContent = en
        ? 'Tap any pin on the factory lay-out to view equipment details and PIC standby phone'
        : 'แตะที่หมุดบนแผนผังเพื่อดูรายละเอียดเครื่องจักร สถานที่ และเบอร์โทรผู้ดูแล (PIC)';
    }

    markersEl.innerHTML = pinned.map(item => {
      const isAct = item.rowNumber === AppState.layoutSelectedRow;
      return `
        <button type="button" class="layout-pin ${isAct ? 'active' : ''}" style="left:${item.pinX}%; top:${item.pinY}%;" onclick="selectLayoutEquipment(${item.rowNumber})" title="#${escapeHtml(item.no)} ${escapeHtml(tr(item.name))}">
          <span class="layout-pin-head">#${escapeHtml(item.no)}</span>
          <span class="layout-pin-stem"></span>
        </button>
      `;
    }).join('');

    const selected = pinned.find(x => x.rowNumber === AppState.layoutSelectedRow) || pinned[0] || null;
    if (selected) {
      detailEl.innerHTML = `
        <div style="display:flex; align-items:flex-start; justify-content:space-between; gap:8px; margin-bottom:8px;">
          <div style="min-width:0;">
            <span class="badge badge-issue" style="margin-bottom:4px;">#${escapeHtml(selected.no)} · ${selected.qty} ${en ? 'unit(s)' : 'เครื่อง'}</span>
            <div style="font-weight:700; font-size:15px; color:var(--text); line-height:1.35;">${escapeHtml(tr(selected.name))}</div>
          </div>
          <button type="button" class="btn btn-outline btn-sm" style="flex-shrink:0;" onclick="openEditFromLayout(${selected.rowNumber})">
            <i data-lucide="map-pin" style="width:13px;height:13px;"></i>
            <span>${en ? 'Move Pin' : 'ย้ายหมุด / แก้ไข'}</span>
          </button>
        </div>
        ${selected.photoUrl ? `
          <div style="margin-bottom:9px; border-radius:9px; overflow:hidden; border:1px solid var(--border); cursor:pointer;" onclick="openImageLightbox(${selected.rowNumber})">
            <img src="${escapeHtml(selected.photoUrl)}" alt="${escapeHtml(tr(selected.name))}" loading="lazy" decoding="async" style="width:100%; height:135px; object-fit:cover; display:block;">
          </div>
        ` : ''}
        <div style="display:flex; flex-direction:column; gap:5px; font-size:12.5px; color:var(--text-secondary);">
          <div class="meta-item"><i data-lucide="building-2"></i><span><strong>${en ? 'In-Charge:' : 'แผนก:'}</strong> ${escapeHtml(tr(selected.inCharge || '-'))}</span></div>
          ${selected.location ? `<div class="meta-item"><i data-lucide="map-pin"></i><span><strong>${en ? 'Location:' : 'สถานที่:'}</strong> ${escapeHtml(tr(selected.location))}</span></div>` : ''}
          <div class="meta-item"><i data-lucide="user"></i><span><strong>${en ? 'PIC:' : 'ผู้ดูแล (PIC):'}</strong> ${escapeHtml(tr(selected.pic || '-'))}</span></div>
        </div>
        ${selected.picPhone ? `
          <div style="display:flex; align-items:center; gap:6px; margin-top:10px;">
            <a href="${sanitizeTelHref(selected.picPhone)}" target="_top" class="ert-call-pill" style="flex:1; justify-content:center; padding:8px 12px;">
              <i data-lucide="phone-call" style="width:14px;height:14px;"></i>
              <span>${en ? 'Call PIC:' : 'โทร PIC:'} ${escapeHtml(selected.picPhone)}</span>
            </a>
            <button type="button" class="ert-mini-btn" onclick="copyText('${escapeJsStr(selected.picPhone)}', '${en ? ' PIC phone ' : 'เบอร์โทรผู้ดูแล '}')" title="${en ? 'Copy phone' : 'คัดลอกเบอร์โทร'}">
              <i data-lucide="copy" style="width:14px;height:14px;"></i>
            </button>
          </div>
        ` : ''}
      `;
    } else {
      detailEl.innerHTML = `
        <div style="text-align:center; padding:18px 10px; color:var(--text-muted);">
          <i data-lucide="map-pin-off" style="width:26px;height:26px;opacity:0.5;margin-bottom:6px;"></i>
          <div style="font-weight:700; font-size:13.5px; color:var(--text);">${en ? 'No pins placed on the lay-out yet' : 'ยังไม่มีการปักหมุดตำแหน่งเครื่องจักรบนแผนผัง'}</div>
          <div style="font-size:12px; margin-top:4px;">${en
            ? 'Click "Add Critical Equipment" or Edit any item to drop its pin on this lay-out.'
            : 'สามารถกด "แจ้งเครื่องจักรเปิดตลอด" หรือปุ่ม "แก้ไข" ที่รายการเครื่องจักรเพื่อปักหมุดตำแหน่งลงบนแผนผังนี้ได้ทันที'}</div>
        </div>
      `;
    }

    if (!pinned.length) {
      legendEl.innerHTML = '';
    } else {
      legendEl.innerHTML = pinned.map(item => {
        const isAct = item.rowNumber === (selected && selected.rowNumber);
        return `
          <button type="button" class="layout-legend-item ${isAct ? 'active' : ''}" onclick="selectLayoutEquipment(${item.rowNumber})">
            <span class="layout-legend-num">#${escapeHtml(item.no)}</span>
            <div style="min-width:0; flex:1;">
              <div style="font-weight:700; font-size:13px; color:var(--text); white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${escapeHtml(tr(item.name))}</div>
              <div style="font-size:11.5px; color:var(--text-muted); white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">
                ${escapeHtml(tr(item.location || item.inCharge || '-'))}
              </div>
            </div>
          </button>
        `;
      }).join('');
    }
  }




  const I18N_DICT = {
    th: {
      view_dashboard: 'ภาพรวมความปลอดภัย (Tohoku Solutions)',
      view_contacts: 'ติดต่อฉุกเฉิน & แผนผัง ERT',
      view_safety: 'ตรวจสอบความปลอดภัยพื้นที่',
      view_critical: 'เครื่องมือ / เครื่องจักรที่เปิดตลอดเวลา',
      view_admin: 'ระบบแอดมิน & ฐานข้อมูล',
      mainMenu: 'เมนูหลัก',
      navDashboard: 'ภาพรวมความปลอดภัย',
      navContacts: 'ติดต่อฉุกเฉิน & ผัง ERT',
      navSafety: 'ตรวจความปลอดภัยพื้นที่',
      navCritical: 'เครื่องจักรเปิดตลอด',
      mobDashboard: 'ภาพรวม',
      mobContacts: 'ฉุกเฉิน ERT',
      mobSafety: 'ตรวจพื้นที่',
      mobCritical: 'เปิดตลอด',
      footerAdmin: 'แอดมิน',
      docsSectionTitle: 'เอกสารและไฟล์ดาวน์โหลด',
      docsSectionSub: 'แผนผังฉุกเฉิน คู่มือ และเอกสารสำคัญสำหรับดาวน์โหลด',
      refresh: 'รีเฟรช',
      emergencyCallShort: 'โทรฉุกเฉิน',
      confirmMyArea: 'ยืนยันพื้นที่แผนก',
      holidayFlowTitle: 'แผนผังมาตรการความปลอดภัยช่วงวันหยุดยาว',
      editFlowchartBtn: 'แก้ไขข้อความแผนผัง',
      kpiConfirmed: 'ยืนยันความปลอดภัยแล้ว',
      kpiIssues: 'พบข้อบกพร่อง',
      kpiPending: 'รอตรวจ / พบข้อบกพร่อง',
      kpiContacts: 'เครือข่ายติดต่อฉุกเฉิน ERT',
      kpiContactsFoot: 'Safety Unit + MD + 8 แผนก',
      kpiCritical: 'อุปกรณ์เปิดตลอด (Critical)',
      kpiCriticalFoot: 'คลิกเพื่อดู / แจ้งรายการเปิดตลอด',
      dashAreasTitle: 'สถานะความปลอดภัยรายแผนก (Tohoku Solutions)',
      dashAreasSub: 'คลิกที่แผนกเพื่อเข้าสู่หน้าตรวจสอบและยืนยันความปลอดภัย',
      viewAll: 'ดูทั้งหมด',
      dashContactsTitle: 'SAFETY UNIT & ผู้บริหาร (โทรด่วน)',
      dashContactsSub: 'GROUP LINE: ERT OF TOHOKU · แตะเบอร์เพื่อโทรออกทันที',
      viewAllNetwork: 'ดูเครือข่ายทั้งหมด',
      tabErtNetwork: 'เครือข่าย ERT',
      tabFlowchart: 'แผนผังฉุกเฉิน',
      tabHotlines: 'ศูนย์สายด่วน',
      searchContactsPh: 'ค้นหาชื่อ, แผนก, Ext. หรือเบอร์โทร...',
      filterAll: 'ทั้งหมด',
      filter8Depts: '8 แผนก',
      joinLineBtn: 'เข้ากลุ่ม LINE ERT',
      tabAreaCheck: 'ตรวจยืนยันความปลอดภัยพื้นที่ (8 แผนก)',
      tabCriticalEq: 'เครื่องมือ/เครื่องจักรเปิดตลอด (Critical Equipment)',
      safetyPickTitle: 'เลือกแผนก/พื้นที่รับผิดชอบเพื่อตรวจสอบและยืนยันความปลอดภัย',
      safetyPickSub: 'พนักงานเจ้าของพื้นที่สามารถตรวจสอบตามมาตรการและลงชื่อยืนยันได้ทันที',
      deptFilterLabel: 'แผนก:',
      statusPending: 'รอตรวจสอบ',
      statusConfirmedShort: 'ยืนยันแล้ว',
      statusIssue: 'พบข้อบกพร่อง',
      critTitle: 'เครื่องมือ / เครื่องจักรที่ต้องเปิดตลอดเวลา',
      critSub: 'แจ้งรายการพร้อมแนบรูปภาพเพื่อให้ รปภ. และ SAFETY UNIT ตรวจสอบได้สะดวกช่วงวันหยุดยาว',
      critLayoutBtn: 'Lay-out เครื่องมือ / เครื่องจักร',
      critLayoutModalTitle: 'Lay-out ตำแหน่งเครื่องมือ / เครื่องจักรที่เปิดตลอดเวลา',
      critAddBtn: 'แจ้งเครื่องจักรเปิดตลอด',
      adminLoginTitle: 'เข้าสู่ระบบแอดมิน',
      adminLoginSub: 'กดรหัส PIN 6 หลักเพื่อจัดการระบบและเข้าถึงฐานข้อมูล (เข้าอัตโนมัติเมื่อกดครบ)',
      pinPrompt: 'กรุณากดรหัส PIN 6 หลัก',
      pinClear: 'ล้าง',
      badgeConfirmed: 'ยืนยันปลอดภัยแล้ว',
      badgeIssue: 'พบข้อบกพร่อง',
      badgePending: 'รอตรวจสอบ',
      riskHigh: 'ความเสี่ยงสูง',
      riskMed: 'ความเสี่ยงปานกลาง',
      riskLow: 'ความเสี่ยงทั่วไป',
      groupErt: 'เครือข่าย ERT',
      brandSub: 'ERT & ความปลอดภัยวันหยุดยาว',
      ertFlowSub: 'แผนผังการติดต่อสื่อสารกรณีพบเหตุฉุกเฉิน · บ.โทโฮกุ โซลูชั่นส์ จำกัด',
      hotlinesBanner: 'กรณีควบคุมเหตุไม่ได้: ขอความช่วยเหลือจากหน่วยงานภายนอกทันที (แตะปุ่มเบอร์โทรเพื่อโทรออกบนมือถือ)',
      adminUnlockedPill: 'โหมดแอดมินปลดล็อกแล้ว',
      adminUnlockedSub: 'สามารถแก้ไขข้อมูล จัดลำดับ ERT ดูฐานข้อมูล และเปลี่ยนรหัส PIN ได้',
      adminLockBtn: 'ล็อกออกจากระบบแอดมิน',
      adminDbTitle: 'ฐานข้อมูล Firebase Firestore (แสดงเฉพาะหน้าแอดมิน)',
      openSheetsBtn: 'เปิดฐานข้อมูล Firebase Console',
      syncDataBtn: 'ซิงค์ข้อมูล',
      admTabContacts: 'ผู้ติดต่อ ERT & อีเมล',
      admTabFlowchart: 'แผนผังหน้าแรก',
      admTabAreas: 'แผนก / พื้นที่ตรวจ',
      admTabMeasures: 'มาตรการความปลอดภัย',
      admTabFiles: 'ไฟล์ดาวน์โหลด',
      admTabLogs: 'ประวัติการยืนยัน',
      admTabSettings: 'ตั้งเวลา & รหัส PIN',
      progressLabel: 'ความคืบหน้า',
      allHotlines: 'สายด่วนทั้งหมด'
    },
    en: {
      view_dashboard: 'Safety Overview (Tohoku Solutions)',
      view_contacts: 'Emergency Contacts & ERT Flowchart',
      view_safety: 'Area Safety Inspection',
      view_critical: 'Critical Equipment (24/7 Running)',
      view_admin: 'Admin System & Database',
      brandSub: 'ERT & Long Holiday Safety',
      ertFlowSub: 'Emergency Communication Flowchart · Tohoku Solutions Co., Ltd.',
      hotlinesBanner: 'Uncontrollable cases: Contact outside emergency agencies immediately (tap any number to call).',
      adminUnlockedPill: 'Admin Mode Unlocked',
      adminUnlockedSub: 'Manage ERT contacts, flowchart, areas, safety measures, files, schedule & PIN.',
      adminLockBtn: 'Lock Admin Session',
      adminDbTitle: 'Firebase Firestore Database (Admin Only)',
      openSheetsBtn: 'Open Firebase Console',
      syncDataBtn: 'Sync Data',
      admTabContacts: 'ERT Contacts & Email',
      admTabFlowchart: 'Homepage Flowchart',
      admTabAreas: 'Departments / Areas',
      admTabMeasures: 'Safety Measures',
      admTabFiles: 'Downloadable Files',
      admTabLogs: 'Audit Logs',
      admTabSettings: 'Schedule & PIN',
      mainMenu: 'Main Menu',
      navDashboard: 'Safety Overview',
      navContacts: 'Emergency & ERT',
      navSafety: 'Area Safety Check',
      navCritical: 'Critical Equipment',
      mobDashboard: 'Overview',
      mobContacts: 'Emergency',
      mobSafety: 'Safety',
      mobCritical: '24/7 Equip.',
      footerAdmin: 'Admin',
      docsSectionTitle: 'Documents & Downloads',
      docsSectionSub: 'Emergency flowcharts, safety manuals, and downloadable files',
      refresh: 'Refresh',
      emergencyCallShort: 'Emergency',
      confirmMyArea: 'Confirm Area Safety',
      holidayFlowTitle: 'Long Holiday Safety Measures Flowchart',
      editFlowchartBtn: 'Edit Flowchart Text',
      kpiConfirmed: 'Safety Confirmed',
      kpiIssues: 'Issues Found',
      kpiPending: 'Pending / Issues',
      kpiContacts: 'ERT Contact Network',
      kpiContactsFoot: 'Safety Unit + MD + 8 Depts',
      kpiCritical: 'Critical Equipment (24/7)',
      kpiCriticalFoot: 'Click to view / register equipment',
      dashAreasTitle: 'Department Safety Status (Tohoku Solutions)',
      dashAreasSub: 'Click any department to inspect and confirm safety',
      viewAll: 'View All',
      dashContactsTitle: 'SAFETY UNIT & Executives (Quick Call)',
      dashContactsSub: 'GROUP LINE: ERT OF TOHOKU · Tap number to call',
      viewAllNetwork: 'Full ERT Network',
      tabErtNetwork: 'ERT Network',
      tabFlowchart: 'Flowchart',
      tabHotlines: 'Hotlines',
      searchContactsPh: 'Search name, dept, Ext., or phone...',
      filterAll: 'All',
      filter8Depts: '8 Depts',
      joinLineBtn: 'Open LINE ERT Group',
      tabAreaCheck: 'Area Safety Confirmation (8 Depts)',
      tabCriticalEq: 'Critical Equipment (24/7 Running)',
      safetyPickTitle: 'Select Department / Area to Inspect & Confirm Safety',
      safetyPickSub: 'Area owners can complete the safety checklist and sign off immediately',
      deptFilterLabel: 'Dept:',
      statusPending: 'Pending',
      statusConfirmedShort: 'Confirmed',
      statusIssue: 'Issue Found',
      critTitle: 'Critical Equipment (Must Stay Powered ON)',
      critSub: 'Register equipment with photos for Security Guard & Safety Unit holiday monitoring',
      critLayoutBtn: 'Equipment Lay-out',
      critLayoutModalTitle: 'Critical Equipment Factory Lay-out',
      critAddBtn: 'Add Critical Equipment',
      adminLoginTitle: 'Admin Access',
      adminLoginSub: 'Enter 6-digit PIN to manage system & database (auto-unlocks on 6th digit)',
      pinPrompt: 'Enter 6-digit Admin PIN',
      pinClear: 'Clear',
      badgeConfirmed: 'Safety Confirmed',
      badgeIssue: 'Issue Found',
      badgePending: 'Pending Check',
      riskHigh: 'High Risk',
      riskMed: 'Medium Risk',
      riskLow: 'Low Risk',
      groupErt: 'ERT Network',
      progressLabel: 'Progress',
      allHotlines: 'All Hotlines'
    }
  };

  function isEn() {
    return AppState.lang === 'en';
  }

  function t(key) {
    const lang = AppState.lang === 'en' ? 'en' : 'th';
    return (I18N_DICT[lang] && I18N_DICT[lang][key]) || (I18N_DICT.th && I18N_DICT.th[key]) || key;
  }

  function getViewTitle(viewName) {
    return t('view_' + viewName) || 'Tohoku Solutions';
  }

  function tr(text) {
    const raw = String(text == null ? '' : text);
    if (!isEn() || !raw.trim()) return raw;
    const trimmed = raw.trim();
    if (AppState.dynamicTranslations && AppState.dynamicTranslations[trimmed]) {
      return AppState.dynamicTranslations[trimmed];
    }
    if (raw.indexOf('\n') !== -1) {
      return raw.split(/\r?\n/).map(line => {
        const lt = line.trim();
        return (AppState.dynamicTranslations && AppState.dynamicTranslations[lt]) ? AppState.dynamicTranslations[lt] : line;
      }).join('\n');
    }
    return raw;
  }

  async function ensureEnglishTranslationsLoaded(showOverlay = true) {
    if (AppState.translationsLoaded) return;
    if (showOverlay) setBusy(true, 'Translating content to English...', 8);
    try {
      const res = await gasRun('getTranslatedDynamicData');
      if (res && res.translations) {
        AppState.dynamicTranslations = Object.assign({}, AppState.dynamicTranslations, res.translations);
        AppState.translationsLoaded = true;
      }
    } catch (err) {
      console.error('Translation load error:', err);
    } finally {
      if (showOverlay) setBusy(false);
    }
    updateHeaderDynamicTexts();
    renderAllViews();
  }

  function updateHeaderDynamicTexts() {
    const orgName = AppState.settings.orgName || 'TOHOKU SOLUTIONS Co., Ltd.';
    const cycleName = tr(AppState.settings.cycleName || 'มาตรการความปลอดภัยและเครือข่ายฉุกเฉิน ERT');
    document.getElementById('topbarCycleText').textContent = `${orgName} · ${cycleName}`;
    document.getElementById('bannerCycleTitle').textContent = `${orgName} · ${cycleName}`;
    document.getElementById('bannerEmergencyNote').textContent = tr(
      AppState.settings.emergencyNote || 'พบเหตุฉุกเฉิน: ประเมินสถานการณ์ สวม PPE ระงับเหตุเบื้องต้น และแจ้ง SAFETY UNIT (Ext. 136) ทันที'
    );
    const firstWithPhone = AppState.contacts.find(c => c.groupType === 'safety' && c.phone) || AppState.contacts.find(c => c.phone);
    const primaryBtnText = document.getElementById('primaryEmergencyCallText');
    if (primaryBtnText) {
      primaryBtnText.textContent = firstWithPhone
        ? (isEn() ? `Call SAFETY: ${firstWithPhone.phone}` : `โทรด่วน SAFETY: ${firstWithPhone.phone}`)
        : (isEn() ? 'Emergency 191' : 'โทรฉุกเฉิน 191');
    }
  }

  function initLanguage() {
    let saved = 'th';
    try {
      saved = localStorage.getItem('tohoku_lang') || 'th';
    } catch (e) {}
    AppState.lang = saved === 'en' ? 'en' : 'th';
    applyLanguageToDom();
  }

  async function setLanguage(lang) {
    AppState.lang = lang === 'en' ? 'en' : 'th';
    try {
      localStorage.setItem('tohoku_lang', AppState.lang);
    } catch (e) {}
    applyLanguageToDom();
    if (AppState.lang === 'en' && !AppState.translationsLoaded) {
      await ensureEnglishTranslationsLoaded(true);
    } else {
      updateHeaderDynamicTexts();
      renderAllViews();
    }
    showToast(AppState.lang === 'en' ? 'Switched language to English' : 'เปลี่ยนเป็นภาษาไทยเรียบร้อยแล้ว', 'info');
  }

  function applyLanguageToDom() {
    document.querySelectorAll('.lang-btn').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.lang === AppState.lang);
    });
    document.querySelectorAll('[data-i18n]').forEach(el => {
      const k = el.getAttribute('data-i18n');
      if (k) el.textContent = t(k);
    });
    document.querySelectorAll('[data-i18n-placeholder]').forEach(el => {
      const k = el.getAttribute('data-i18n-placeholder');
      if (k) el.setAttribute('placeholder', t(k));
    });
    const topTitle = document.getElementById('topbarTitle');
    if (topTitle) topTitle.textContent = getViewTitle(AppState.activeView);
    updateAdminIndicators();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initApp);
  } else {
    initApp();
  }


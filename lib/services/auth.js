'use strict';

const { getDb, COLLECTIONS } = require('../firebase');
const { cleanPhone, cleanPassword, cleanWorkerName, formatDateBangkok } = require('../utils');

let defaultAccountsChecked = false;
let accountsCache = null;
let accountsCacheTs = 0;
const ACCOUNTS_CACHE_TTL_MS = 30 * 1000;

function invalidateAccountsCache() {
  accountsCache = null;
  accountsCacheTs = 0;
}

async function ensureDefaultAccounts() {
  if (defaultAccountsChecked) return;
  const db = getDb();
  const col = db.collection(COLLECTIONS.ACCOUNTS);
  const snap = await col.get();

  if (snap.empty) {
    const batch = db.batch();
    batch.set(col.doc('acc_su'), {
      user: 'SU',
      password: '122333',
      role: 'Safety',
      company: 'บริษัท โทโฮกุ โซลูชั่นส์ จำกัด',
      contact: 'เจ้าหน้าที่ความปลอดภัย',
      phone: '0812345678',
      email: 'paetecha@gmail.com',
      orderIndex: 1
    });
    batch.set(col.doc('acc_admin'), {
      user: 'Admin',
      password: 'Admin@1234',
      role: 'Admin',
      company: 'บริษัท โทโฮกุ โซลูชั่นส์ จำกัด',
      contact: 'ผู้ดูแลระบบ (Admin)',
      phone: '0899999999',
      email: 'admin@tohokusolutions.com',
      orderIndex: 2
    });
    await batch.commit();
  } else {
    let hasAdmin = false;
    snap.forEach((doc) => {
      const d = doc.data() || {};
      if (String(d.role || '').trim().toLowerCase() === 'admin') {
        hasAdmin = true;
      }
    });
    if (!hasAdmin) {
      await col.doc('acc_admin').set({
        user: 'Admin',
        password: 'Admin@1234',
        role: 'Admin',
        company: 'บริษัท โทโฮกุ โซลูชั่นส์ จำกัด',
        contact: 'ผู้ดูแลระบบ (Admin)',
        phone: '0899999999',
        email: 'admin@tohokusolutions.com',
        orderIndex: snap.size + 1
      });
    }
  }
  defaultAccountsChecked = true;
}

async function getAllAccounts(forceRefresh) {
  await ensureDefaultAccounts();
  if (!forceRefresh && accountsCache && Date.now() - accountsCacheTs < ACCOUNTS_CACHE_TTL_MS) {
    return accountsCache;
  }
  const db = getDb();
  const snap = await db.collection(COLLECTIONS.ACCOUNTS).get();
  const list = [];
  snap.forEach((doc) => {
    list.push({ id: doc.id, ...(doc.data() || {}) });
  });
  list.sort((a, b) => Number(a.orderIndex || 0) - Number(b.orderIndex || 0));
  accountsCache = list;
  accountsCacheTs = Date.now();
  return list;
}

async function logLoginEvent(user, role, contact, company, status) {
  try {
    const db = getDb();
    const now = new Date();
    await db.collection(COLLECTIONS.LOGIN_LOGS).add({
      timestamp: formatDateBangkok(now, 'yyyy-MM-dd HH:mm:ss'),
      user: String(user || '').trim(),
      role: String(role || '').trim(),
      contact: String(contact || '').trim(),
      company: String(company || '').trim(),
      status: String(status || '').trim(),
      createdAtMs: now.getTime()
    });
  } catch (e) {
    console.error('logLoginEvent error:', e.message);
  }
}

async function isSafetyAccount(userOrPhone) {
  if (!userOrPhone) return false;
  const target = cleanPhone(userOrPhone).toLowerCase();
  const rawTarget = String(userOrPhone).trim().toLowerCase().replace(/[-\s]/g, '');
  if (!target && !rawTarget) return false;

  const accounts = await getAllAccounts();
  for (const acc of accounts) {
    const rowUser = String(acc.user || '').trim().toLowerCase();
    const rowRole = String(acc.role || '').trim().toLowerCase();
    const rowPhone = cleanPhone(acc.phone).toLowerCase();
    const rawRowPhone = String(acc.phone || '').trim().toLowerCase().replace(/[-\s]/g, '');

    const matchUser = rowUser === target || rowUser === rawTarget;
    const matchPhone =
      rowPhone === target ||
      rawRowPhone === rawTarget ||
      (rowPhone && target && rowPhone.replace(/^0+/, '') === target.replace(/^0+/, ''));

    if ((matchUser || matchPhone) && (rowRole === 'safety' || rowRole === 'admin')) {
      return true;
    }
  }
  return false;
}

async function isAdminAccount(userOrPhone) {
  if (!userOrPhone) return false;
  const target = cleanPhone(userOrPhone).toLowerCase();
  const rawTarget = String(userOrPhone).trim().toLowerCase().replace(/[-\s]/g, '');
  if (!target && !rawTarget) return false;

  const accounts = await getAllAccounts();
  for (const acc of accounts) {
    const rowUser = String(acc.user || '').trim().toLowerCase();
    const rowRole = String(acc.role || '').trim().toLowerCase();
    const rowPhone = cleanPhone(acc.phone).toLowerCase();
    const rawRowPhone = String(acc.phone || '').trim().toLowerCase().replace(/[-\s]/g, '');

    const matchUser = rowUser === target || rowUser === rawTarget;
    const matchPhone =
      rowPhone === target ||
      rawRowPhone === rawTarget ||
      (rowPhone && target && rowPhone.replace(/^0+/, '') === target.replace(/^0+/, ''));

    if ((matchUser || matchPhone) && rowRole === 'admin') {
      return true;
    }
  }
  return false;
}

async function loginUser(user, password, expectedRole) {
  const u = String(user || '').trim();
  const cleanU = cleanPhone(u);
  const p = cleanPassword(password);
  const targetRole = String(expectedRole || '').trim();

  if (!u || !p) {
    return { success: false, error: 'กรุณากรอกชื่อผู้ใช้งาน/เบอร์โทรศัพท์ และรหัสผ่าน' };
  }

  const accounts = await getAllAccounts();
  if (!accounts.length) {
    await logLoginEvent(u, targetRole, '', '', 'เข้าสู่ระบบไม่สำเร็จ (ไม่พบบัญชีผู้ใช้ในระบบ)');
    return { success: false, error: 'ไม่พบข้อมูลบัญชีผู้ใช้ในระบบ' };
  }

  const db = getDb();
  for (const acc of accounts) {
    const rowUser = String(acc.user || '').trim();
    const cleanRowUser = cleanPhone(rowUser);
    const rowPass = cleanPassword(acc.password);
    const rowRole = String(acc.role || '').trim();
    const rowCompany = String(acc.company || '').trim();
    const rowContact = String(acc.contact || '').trim();
    const rowPhone = String(acc.phone || '').trim();
    const cleanRowPhone = cleanPhone(rowPhone);
    const rowEmail = String(acc.email || '').trim();

    const matchUser =
      rowUser.toLowerCase() === u.toLowerCase() ||
      (cleanRowUser && cleanU && cleanRowUser.toLowerCase() === cleanU.toLowerCase()) ||
      rowUser.replace(/^0+/, '') === u.replace(/^0+/, '');
    const matchPhone =
      (cleanRowPhone && cleanU && cleanRowPhone === cleanU) ||
      rowPhone.replace(/^0+/, '') === u.replace(/^0+/, '');

    const matchPass =
      rowPass === p ||
      rowPass.replace(/^0+/, '') === p.replace(/^0+/, '') ||
      (rowPass.length === 9 && p.length === 10 && '0' + rowPass === p);

    if ((matchUser || matchPhone) && matchPass) {
      if (rowPass !== p && p.startsWith('0')) {
        try {
          await db.collection(COLLECTIONS.ACCOUNTS).doc(acc.id).update({ password: p });
          invalidateAccountsCache();
        } catch (_e) {}
      }

      if (targetRole.toLowerCase() === 'safety') {
        const isSafety = rowRole.toLowerCase() === 'safety' || rowRole.toLowerCase() === 'admin';
        if (!isSafety) {
          await logLoginEvent(
            u,
            rowRole,
            rowContact,
            rowCompany,
            'เข้าสู่ระบบไม่สำเร็จ (ไม่มีสิทธิ์เจ้าหน้าที่ความปลอดภัย - Role คือ ' + rowRole + ')'
          );
          return {
            success: false,
            error:
              'บัญชีนี้ไม่มีสิทธิ์เข้าถึงส่วนของเจ้าหน้าที่ความปลอดภัย (อนุญาตเฉพาะบัญชี Safety หรือ Admin เท่านั้น)'
          };
        }
      }

      await logLoginEvent(cleanRowPhone || rowUser, rowRole, rowContact, rowCompany, 'เข้าสู่ระบบสำเร็จ');

      return {
        success: true,
        user: {
          username: cleanRowUser || rowUser,
          role: rowRole,
          company: rowCompany,
          contact: rowContact,
          phone: cleanRowPhone || rowPhone,
          email: rowEmail
        }
      };
    }
  }

  await logLoginEvent(u, targetRole, '', '', 'เข้าสู่ระบบไม่สำเร็จ (รหัสผ่านหรือชื่อผู้ใช้ไม่ถูกต้อง)');
  return { success: false, error: 'ชื่อผู้ใช้งาน (เบอร์โทรศัพท์) หรือรหัสผ่านไม่ถูกต้อง' };
}

async function registerContractor(data) {
  if (!data) throw new Error('ข้อมูลไม่ครบถ้วน');
  const company = String(data.company || '').trim();
  const contact = cleanWorkerName(data.contact);
  const phone = cleanPhone(data.phone);
  const email = String(data.email || '').trim();
  const password = cleanPassword(data.password);

  if (!company || !contact || !phone || !email || !password) {
    throw new Error('กรุณากรอกข้อมูลให้ครบถ้วนทุกช่อง');
  }
  if (!/^0[0-9]{9}$/.test(phone)) {
    throw new Error('User (เบอร์โทรศัพท์) ต้องเป็นตัวเลข 10 หลักและขึ้นต้นด้วย 0 (เช่น 0812345678)');
  }
  if (!/^[0-9]{6,}$/.test(password)) {
    throw new Error('Password ต้องเป็นตัวเลขล้วนอย่างน้อย 6 หลัก');
  }
  if (!data.consent) {
    throw new Error('กรุณารับทราบและยอมรับกำหนดการใช้งานระบบ และนโยบายความเป็นส่วนตัว');
  }

  const accounts = await getAllAccounts();
  for (const acc of accounts) {
    const existingUser = cleanPhone(acc.user);
    const existingPhone = cleanPhone(acc.phone);
    if (
      existingUser === phone ||
      existingPhone === phone ||
      (existingUser && existingUser.replace(/^0+/, '') === phone.replace(/^0+/, '')) ||
      (existingPhone && existingPhone.replace(/^0+/, '') === phone.replace(/^0+/, ''))
    ) {
      throw new Error('เบอร์โทรศัพท์นี้ลงทะเบียนในระบบแล้ว กรุณาเข้าสู่ระบบ หรือกดรีเซ็ตรหัสผ่าน');
    }
  }

  const db = getDb();
  const maxOrder = accounts.reduce((m, a) => Math.max(m, Number(a.orderIndex || 0)), 0);
  await db.collection(COLLECTIONS.ACCOUNTS).add({
    user: phone,
    password,
    role: 'Contractor',
    company,
    contact,
    phone,
    email,
    orderIndex: maxOrder + 1,
    createdAtMs: Date.now()
  });
  invalidateAccountsCache();

  await logLoginEvent(phone, 'Contractor', contact, company, 'ลงทะเบียนและเข้าสู่ระบบสำเร็จ');

  return {
    success: true,
    user: {
      username: phone,
      role: 'Contractor',
      company,
      contact,
      phone,
      email
    }
  };
}

async function updateAccountProfile(data) {
  if (!data || !data.username) throw new Error('ไม่พบบัญชีผู้ใช้');
  const username = String(data.username).trim();
  const company = String(data.company || '').trim();
  const contact = cleanWorkerName(data.contact);
  const phone = cleanPhone(data.phone);
  const email = String(data.email || '').trim();
  const newPassword = cleanPassword(data.newPassword);

  if (!company || !contact || !phone || !email) {
    throw new Error('กรุณากรอกข้อมูลบริษัท ผู้ประสานงาน เบอร์โทรศัพท์ และอีเมลให้ครบถ้วน');
  }
  if (!/^0[0-9]{9}$/.test(phone)) {
    throw new Error('เบอร์โทรศัพท์ต้องเป็นตัวเลข 10 หลักและขึ้นต้นด้วย 0');
  }
  if (newPassword && !/^[0-9]{6,}$/.test(newPassword)) {
    throw new Error('รหัสผ่านใหม่ต้องเป็นตัวเลขล้วนอย่างน้อย 6 หลัก');
  }

  const accounts = await getAllAccounts();
  let target = null;
  for (const acc of accounts) {
    const u = String(acc.user || '').trim();
    const p = cleanPhone(acc.phone);
    if (u === username || p === username || cleanPhone(u) === cleanPhone(username) || p === phone) {
      target = acc;
      break;
    }
  }
  if (!target) throw new Error('ไม่พบบัญชีผู้ใช้ ' + username);

  const updates = { company, contact, phone, email };
  if (newPassword) updates.password = newPassword;

  const db = getDb();
  await db.collection(COLLECTIONS.ACCOUNTS).doc(target.id).update(updates);
  invalidateAccountsCache();

  return {
    success: true,
    user: {
      username,
      role: target.role,
      company,
      contact,
      phone,
      email
    }
  };
}

async function resetUserPassword(username, phone, newPassword) {
  const u = String(username || '').trim();
  const ph = String(phone || '').trim().replace(/[-\s]/g, '');
  const np = cleanPassword(newPassword);

  if (!u || !np) throw new Error('กรุณาระบุข้อมูลให้ครบถ้วน');
  if (!/^[0-9]{6,}$/.test(np)) {
    throw new Error('รหัสผ่านใหม่ต้องเป็นตัวเลขล้วนอย่างน้อย 6 หลัก');
  }

  const accounts = await getAllAccounts();
  let target = null;
  for (const acc of accounts) {
    const rowUser = String(acc.user || '').trim();
    const rowPhone = String(acc.phone || '').trim().replace(/[-\s]/g, '');
    const role = String(acc.role || '').trim();

    const matchUser = rowUser.toLowerCase() === u.toLowerCase() || (rowPhone && rowPhone === u);
    if (matchUser) {
      if (role.toLowerCase() === 'contractor' && ph) {
        if (rowPhone !== ph && rowUser !== ph && cleanPhone(rowPhone) !== cleanPhone(ph)) continue;
      }
      target = acc;
      break;
    }
  }

  if (!target) {
    throw new Error('ไม่พบบัญชีผู้ใช้ที่ระบุ หรือข้อมูลยืนยันไม่ถูกต้อง');
  }

  const db = getDb();
  await db.collection(COLLECTIONS.ACCOUNTS).doc(target.id).update({ password: np });
  invalidateAccountsCache();
  await logLoginEvent(u, target.role, target.contact, target.company, 'รีเซ็ตรหัสผ่านสำเร็จ');

  return { success: true };
}

module.exports = {
  ensureDefaultAccounts,
  getAllAccounts,
  logLoginEvent,
  isSafetyAccount,
  isAdminAccount,
  loginUser,
  registerContractor,
  updateAccountProfile,
  resetUserPassword
};

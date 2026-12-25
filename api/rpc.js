'use strict';

require('dotenv').config();

const { resolveBaseUrl } = require('../lib/config');
const drive = require('../lib/drive');
const pdf = require('../lib/pdf');
const authSvc = require('../lib/services/auth');
const bootstrapSvc = require('../lib/services/bootstrap');
const requestsSvc = require('../lib/services/requests');
const quizSvc = require('../lib/services/quiz');
const notifySvc = require('../lib/services/notifications');
const adminSvc = require('../lib/services/admin');

function createHandlers(ctx) {
  return {
    // Bootstrap & Settings
    getBootstrap: () => bootstrapSvc.getBootstrap(ctx),
    getHomeNoticeSettings: () => bootstrapSvc.getHomeNoticeSettings(),
    saveHomeNoticeSettings: (adminUser, settings) =>
      bootstrapSvc.saveHomeNoticeSettings(adminUser, settings),
    getFooterContactSettings: () => bootstrapSvc.getFooterContactSettings(),
    saveFooterContactSettings: (adminUser, settings) =>
      bootstrapSvc.saveFooterContactSettings(adminUser, settings),
    setHideClosedSetting: (hide) => bootstrapSvc.setHideClosedSetting(hide),

    // Google Drive
    downloadDoc: (fileId) => drive.downloadDoc(fileId),
    downloadSelfTrainingDoc: () => drive.downloadSelfTrainingDoc(),
    getRequestFiles: (ref) => drive.getRequestFiles(ref),
    deleteRequestFile: (fileId) => drive.deleteRequestFile(fileId),
    deleteRequestFiles: (fileIds) => drive.deleteRequestFiles(fileIds),

    // Auth & Accounts
    loginUser: (user, password, expectedRole) => authSvc.loginUser(user, password, expectedRole),
    registerContractor: (data) => authSvc.registerContractor(data),
    updateAccountProfile: (data) => authSvc.updateAccountProfile(data),
    resetUserPassword: (username, phone, newPassword) =>
      authSvc.resetUserPassword(username, phone, newPassword),

    // Requests
    submitRequest: (d) => requestsSvc.submitRequest(d, ctx),
    __finalizeSubmitNotifications: (ref, d, isEdit, fileCount, folderUrl) =>
      requestsSvc.finalizeSubmitNotifications(ref, d, isEdit, fileCount, folderUrl, ctx),
    uploadAdditionalFiles: (ref, files, options) =>
      requestsSvc.uploadAdditionalFiles(ref, files, options, ctx),
    getRequestsList: (a1, a2, a3) => requestsSvc.getRequestsList(a1, a2, a3),
    updateRequestStatus: (ref, newStatus, note, safetyUser, newDates, rowHint) =>
      requestsSvc.updateRequestStatus(ref, newStatus, note, safetyUser, newDates, rowHint),
    updateRequestWorkDates: (ref, newWorkDate, newWorkEndDate, safetyUser, rowHint) =>
      requestsSvc.updateRequestWorkDates(ref, newWorkDate, newWorkEndDate, safetyUser, rowHint),
    updateRequestWorkers: (ref, workersInput, safetyUser, rowHint) =>
      requestsSvc.updateRequestWorkers(ref, workersInput, safetyUser, rowHint),
    saveSafetyNote: (ref, note, safetyUser, rowHint) =>
      requestsSvc.saveSafetyNote(ref, note, safetyUser, rowHint),
    saveSecurityPassNote: (ref, note, rowHint) =>
      requestsSvc.saveSecurityPassNote(ref, note, rowHint),
    deleteRequestByAdmin: (ref, adminUser, rowHint) =>
      requestsSvc.deleteRequestByAdmin(ref, adminUser, rowHint),
    rejectAndDeleteRequestBySafety: (ref, note, safetyUser, rowHint) =>
      requestsSvc.rejectAndDeleteRequestBySafety(ref, note, safetyUser, rowHint),
    notifyApprovedDocsDownloaded: (ref, actionDesc, contractorUser) =>
      requestsSvc.notifyApprovedDocsDownloaded(ref, actionDesc, contractorUser),

    // Safety Quiz & Training
    getSafetyQuizQuestions: () => quizSvc.getSafetyQuizQuestions(),
    checkWorkerQuizStatus: (rawName) => quizSvc.checkWorkerQuizStatus(rawName),
    submitSafetyQuizResult: (data) => quizSvc.submitSafetyQuizResult(data),
    getPassedTrainedWorkers: (filterDate, searchName) =>
      quizSvc.getPassedTrainedWorkers(filterDate, searchName),
    getPublicQuizRecords: () => quizSvc.getPublicQuizRecords(),
    getSafetyQuizRecords: (safetyUser) => quizSvc.getSafetyQuizRecords(safetyUser),
    deleteSafetyQuizRecord: (safetyUser, rowIndex, nameCheck) =>
      quizSvc.deleteSafetyQuizRecord(safetyUser, rowIndex, nameCheck),
    deleteAllFailedQuizRecords: (safetyUser) => quizSvc.deleteAllFailedQuizRecords(safetyUser),

    // PDF Generation (F-HSE-075)
    generateWorkersPdf: (workers, meta) => pdf.generateWorkersPdf(workers, meta),

    // Notifications & Reminders
    getSafetyLineDashboardData: (safetyUser) => notifySvc.getSafetyLineDashboardData(safetyUser),
    saveEmailNotificationSettings: (adminUser, newSettings) =>
      notifySvc.saveEmailNotificationSettings(adminUser, newSettings),
    saveSafetyNotifyEmails: (adminUser, emailsInput) =>
      notifySvc.saveSafetyNotifyEmails(adminUser, emailsInput),
    saveLineNotificationSettings: (adminUser, newSettings) =>
      notifySvc.saveLineNotificationSettings(adminUser, newSettings),
    saveTeamsNotificationSettings: (adminUser, newSettings) =>
      notifySvc.saveTeamsNotificationSettings(adminUser, newSettings),
    saveTeamsWebhookUrl: (adminUser, rawWebhookUrl) =>
      notifySvc.saveTeamsWebhookUrl(adminUser, rawWebhookUrl),
    testTeamsNotification: (adminUser, overrideWebhookUrl) =>
      notifySvc.testTeamsNotification(adminUser, overrideWebhookUrl, ctx),
    savePendingReminderTime: (adminUser, timeInput) =>
      notifySvc.savePendingReminderTime(adminUser, timeInput),
    checkAndNotifyPendingWorkPermits: (specificDateStr, isManualTest) =>
      notifySvc.checkAndNotifyPendingWorkPermits(specificDateStr, isManualTest, ctx),
    testPendingRequestsReminder: (targetDateStr) =>
      notifySvc.testPendingRequestsReminder(targetDateStr, ctx),
    checkAndNotifyTomorrowApprovedPermits: (specificDateStr, isManualTest) =>
      notifySvc.checkAndNotifyTomorrowApprovedPermits(specificDateStr, isManualTest, ctx),
    testTomorrowApprovedReminder: (targetDateStr) =>
      notifySvc.testTomorrowApprovedReminder(targetDateStr, ctx),
    sendContractorSystemInfoEmail: (rawEmails, customSubject, customBody) =>
      notifySvc.sendContractorSystemInfoEmail(rawEmails, customSubject, customBody, ctx),

    // Admin Dashboard
    getAdminDashboardData: (adminUser) => adminSvc.getAdminDashboardData(adminUser)
  };
}

async function parseJsonBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string' && req.body.trim()) return JSON.parse(req.body);
  return await new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
    });
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch (e) {
        reject(new Error('Invalid JSON payload'));
      }
    });
    req.on('error', reject);
  });
}

module.exports = async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  if (req.method !== 'POST') {
    res.status(405).json({ ok: false, error: 'Method Not Allowed' });
    return;
  }

  try {
    const body = await parseJsonBody(req);
    const method = String(body.method || '').trim();
    const args = Array.isArray(body.args) ? body.args : [];

    const ctx = {
      req,
      baseUrl: resolveBaseUrl(req)
    };
    const handlers = createHandlers(ctx);

    if (!method || !Object.prototype.hasOwnProperty.call(handlers, method)) {
      res.status(400).json({ ok: false, error: `ไม่พบฟังก์ชันปลายทาง: ${method}` });
      return;
    }

    const result = await handlers[method](...args);
    res.status(200).json({ ok: true, data: result });
  } catch (err) {
    console.error('[RPC Error]', err);
    res.status(500).json({
      ok: false,
      error: (err && err.message) || 'เกิดข้อผิดพลาดภายในเซิร์ฟเวอร์'
    });
  }
};

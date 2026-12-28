import http from 'http';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import * as authSvc from './services/auth';
import * as settingsSvc from './services/settings';
import * as bizSvc from './services/businesses';
import * as listSvc from './services/lists';
import * as taxSvc from './services/tax';
import * as holidaySvc from './services/holidays';
import * as portfolioSvc from './services/portfolio';
import * as contactSvc from './services/contacts';
import * as leaveSvc from './services/leave';
import * as jobSvc from './services/jobs';
import * as inspectionSvc from './services/inspections';
import * as historySvc from './services/history';
import * as accSvc from './services/accounts';
import * as paySvc from './services/payroll';
import * as payrollCfg from './services/payrollConfig';
import * as payrollLists from './services/payrollLists';
import * as workPatternSvc from './services/workPattern';
import * as reportSvc from './services/reports';
import * as notifSvc from './services/notifications';
import * as docSvc from './services/documents';
import { openContactFile } from './services/contactFiles';
import * as auditSvc from './services/audit';
import * as searchSvc from './services/search';
import * as repeatingSvc from './services/repeating';
import { seedPagingReachability } from '../seed/paging-reachability';
import { getDataDir } from './db/paths';
import {
  assertChannelAllowed,
  clearAdminElevation,
  isAdminElevated,
  lockSession,
  markAdminElevated,
  markSessionUnlocked,
} from './sessionGate';

export const BRIDGE_PORT = 17865;
export const DEV_ORIGIN = 'http://localhost:5173';

type Handler = (...args: any[]) => unknown | Promise<unknown>;

/** Channels the dev/E2E bridge may invoke (no backup/auth-credential/business-delete). */
export const BRIDGE_ALLOW_CHANNELS = new Set<string>([
  'auth:login',
  'auth:adminLogin',
  'auth:lock',
  'auth:getUsername',
  'auth:clearAdmin',
  'settings:getAll',
  'settings:save',
  'businesses:list',
  'businesses:save',
  'businesses:setLogo',
  'businesses:removeLogo',
  'lists:list',
  'lists:adminList',
  'lists:save',
  'lists:remove',
  'lists:hide',
  'lists:restore',
  'tax:listCodes',
  'tax:saveCode',
  'tax:listScales',
  'tax:saveScale',
  'tax:deleteScale',
  'holidays:list',
  'holidays:add',
  'holidays:remove',
  'contacts:listPage',
  'contacts:stats',
  'contacts:get',
  'contacts:save',
  'contacts:folio',
  'contacts:archive',
  'contacts:deletePermanent',
  'contacts:leaveBalances',
  'contacts:addAttachment',
  'contacts:listAttachments',
  'contacts:openFile',
  'contacts:nextEmployeeNo',
  'properties:list',
  'properties:save',
  'properties:delete',
  'leave:list',
  'leave:preview',
  'leave:record',
  'leave:cancel',
  'jobs:listPage',
  'jobs:get',
  'jobs:create',
  'jobs:advance',
  'jobs:listPresets',
  'jobs:savePreset',
  'jobs:deletePreset',
  'jobs:update',
  'jobs:updateQuote',
  'jobs:hold',
  'jobs:resume',
  'jobs:cancel',
  'jobs:assessDelete',
  'jobs:delete',
  'jobs:saveTemplate',
  'jobs:copyTemplate',
  'jobs:archiveTemplate',
  'jobs:addPhotos',
  'jobs:openPhoto',
  'tasks:listPage',
  'tasks:save',
  'tasks:setStatus',
  'tasks:delete',
  'tasks:listPresets',
  'tasks:savePreset',
  'tasks:deletePreset',
  'tasks:getInspection',
  'tasks:saveInspection',
  'tasks:updateInspection',
  'tasks:rescheduleInspection',
  'tasks:saveInspectionChecklist',
  'tasks:completeInspection',
  'tasks:cancelInspection',
  'tasks:addInspectionPhoto',
  'tasks:openInspectionPhoto',
  'tasks:removeInspectionPhoto',
  'tasks:createJobFromFail',
  'tasks:inspectionReportHtml',
  'tasks:inspectionChecklistHtml',
  'invoices:listPage',
  'invoices:listUnpaid',
  'invoices:listReport',
  'invoices:stats',
  'invoices:get',
  'invoices:create',
  'invoices:update',
  'invoices:previewCategoryNumber',
  'invoices:markIssued',
  'invoices:receivePayment',
  'repeating:list',
  'repeating:save',
  'repeating:setActive',
  'repeating:delete',
  'repeating:generateDue',
  'bills:listPage',
  'bills:stats',
  'bills:get',
  'bills:openAttachment',
  'bills:create',
  'bills:pay',
  'bills:delete',
  'bills:locate',
  'transactions:listPage',
  'transactions:listReport',
  'transactions:stats',
  'transactions:addReceipt',
  'transactions:addPayment',
  'transactions:getForReverse',
  'transactions:reverse',
  'transactions:parseBankCsv',
  'payroll:suggestPeriod',
  'payroll:defaultPeriod',
  'payroll:calculateRun',
  'payroll:previewPayslip',
  'payroll:generatePayslip',
  'payroll:listPayslipsPage',
  'payroll:getPayslip',
  'payroll:deletePayslip',
  'payroll:replacePayslip',
  'payroll:adminSnapshot',
  'payroll:saveSettings',
  'payroll:prefillHours',
  'workPattern:list',
  'workPattern:save',
  'workPattern:delete',
  'workPattern:listRates',
  'workPattern:saveRate',
  'payrollLists:save',
  'payrollLists:remove',
  'payrollLists:hide',
  'payrollLists:restore',
  'search:query',
  'reports:dashboard',
  'reports:run',
  'reports:listSaved',
  'reports:saveCustom',
  'reports:runCustom',
  'reports:exportCsv',
  'reports:history',
  'reports:historyCsv',
  'reports:historyHtml',
  'notifications:list',
  'notifications:dismiss',
  'notifications:dismissAll',
  'documents:render',
  'documents:renderPayslipObj',
  'documents:print',
  'documents:savePdf',
  'templates:list',
  'templates:upload',
  'templates:remove',
  'templates:setNextInvoiceNo',
  'portfolio:listFees',
  'portfolio:saveFee',
  'portfolio:removeFee',
  'portfolio:listAccounts',
  'portfolio:saveAccount',
  'portfolio:removeAccounts',
  'audit:listPage',
  'audit:exportCsv',
  'e2e:seedPagingReachability',
]);

const handlers: Record<string, Handler> = {
  'auth:login': (username, password) => {
    const res = authSvc.verifyLogin(username, password);
    if (res.ok && !res.must_change_password) markSessionUnlocked();
    return res;
  },
  'auth:adminLogin': (password) => {
    const res = authSvc.verifyAdminPassword(password);
    if (res.ok) markAdminElevated();
    return res;
  },
  'auth:changeUserPassword': (current, next, repeat) =>
    authSvc.changeUserPassword(current, next, repeat),
  'auth:changeAdminPassword': (current, next, repeat) =>
    authSvc.changeAdminPassword(current, next, repeat),
  'auth:changeUsername': (currentAdminPassword, newUsername) =>
    authSvc.changeUsername(currentAdminPassword, newUsername),
  'auth:lock': () => {
    lockSession();
    return { ok: true };
  },
  'auth:clearAdmin': () => {
    clearAdminElevation();
    return { ok: true };
  },
  'auth:getUsername': () => authSvc.getCurrentUsername(),
  'settings:getAll': () => settingsSvc.getAllSettings(),
  'settings:save': (partial) => {
    if (partial && Object.prototype.hasOwnProperty.call(partial, 'invoice_start_number')) {
      if (!isAdminElevated()) throw new Error('Admin sign in required');
    }
    return settingsSvc.saveSettings(partial);
  },
  'businesses:list': () => bizSvc.listBusinesses(),
  'businesses:save': (business) => bizSvc.saveBusiness(business),
  'businesses:setLogo': (id, fileBytes, fileName) =>
    bizSvc.setBusinessLogo(id, fileBytes, fileName),
  'businesses:removeLogo': (id) => bizSvc.removeBusinessLogo(id),
  'lists:list': (listKey, includeInactive = true) =>
    listSvc.listItemsByKey(listKey, includeInactive),
  'lists:adminList': (listKey) => listSvc.listManagedItems(listKey),
  'lists:save': (item) => listSvc.saveManagedItem(item),
  'lists:remove': (id) => listSvc.removeManagedItem(id),
  'lists:hide': (id) => listSvc.hideManagedItem(id),
  'lists:restore': (id) => listSvc.restoreManagedItem(id),
  'tax:listCodes': () => taxSvc.listTaxCodes(),
  'tax:saveCode': (code) => taxSvc.saveTaxCode(code),
  'tax:listScales': () => taxSvc.listTaxScales(),
  'tax:saveScale': (scale) => taxSvc.saveTaxScale(scale),
  'tax:deleteScale': (id) => taxSvc.deleteTaxScale(id),
  'holidays:list': () => holidaySvc.listPublicHolidays(),
  'holidays:add': (date, name) => holidaySvc.addPublicHoliday(date, name),
  'holidays:remove': (date) => holidaySvc.removePublicHoliday(date),
  'contacts:listPage': (businessId, query) => contactSvc.listContactsPage(businessId, query || {}),
  'contacts:stats': (businessId) => contactSvc.getContactStats(businessId),
  'contacts:get': (id) => contactSvc.getContact(id),
  'contacts:save': (contact) => contactSvc.saveContact(contact),
  'contacts:folio': (id) => contactSvc.getContactFolio(id),
  'contacts:archive': (id, archived = true) => contactSvc.archiveContact(id, archived),
  'contacts:deletePermanent': (id, confirmName) =>
    contactSvc.deleteClientPermanently(id, confirmName),
  'contacts:leaveBalances': (id) => contactSvc.computeEmployeeLeaveBalances(id),
  'contacts:addAttachment': (id, fileName, fileBytes) =>
    contactSvc.addContactAttachment(id, fileName, fileBytes),
  'contacts:listAttachments': (id) => contactSvc.listContactAttachments(id),
  'contacts:openFile': (kind, id) => openContactFile(kind, id),
  'contacts:nextEmployeeNo': () => contactSvc.getNextEmployeeNo(),
  'properties:list': (businessId) => contactSvc.listProperties(businessId),
  'properties:save': (prop) => contactSvc.saveProperty(prop),
  'properties:delete': (id, businessId) => contactSvc.deleteProperty(id, businessId),
  'leave:list': (businessId) => leaveSvc.listLeaveEntries(businessId),
  'leave:preview': (firstDay, lastDay) => leaveSvc.previewLeaveWorkingDays(firstDay, lastDay),
  'leave:record': (entry) => leaveSvc.recordLeave(entry),
  'leave:cancel': (id) => leaveSvc.cancelLeave(id),
  'jobs:listPage': (businessId, query) => jobSvc.listJobsPage(businessId, query || {}),
  'jobs:get': (no) => jobSvc.getJob(no),
  'jobs:create': (job) => jobSvc.createJob(job),
  'jobs:advance': (no, payload) => jobSvc.advanceJob(no, payload),
  'jobs:listPresets': (businessId) => jobSvc.listPresetTemplates(businessId, 'job'),
  'jobs:savePreset': (businessId, name, payload) =>
    jobSvc.savePresetTemplate(businessId, 'job', name, payload),
  'jobs:deletePreset': (id) => jobSvc.deletePresetTemplate(id),
  'jobs:update': (no, input) => jobSvc.updateJob(no, input),
  'jobs:updateQuote': (no, payload) => jobSvc.updateJobQuote(no, payload),
  'jobs:hold': (no) => jobSvc.holdJob(no),
  'jobs:resume': (no) => jobSvc.resumeJob(no),
  'jobs:cancel': (no, reason) => jobSvc.cancelJob(no, reason),
  'jobs:assessDelete': (no) => jobSvc.assessJobDelete(no),
  'jobs:delete': (no, typedJobNo) => jobSvc.deleteJob(no, typedJobNo),
  'jobs:saveTemplate': (input) => jobSvc.saveJobTemplate(input),
  'jobs:copyTemplate': (id) => jobSvc.copyJobTemplate(id),
  'jobs:archiveTemplate': (id) => jobSvc.archiveJobTemplate(id),
  'jobs:addPhotos': (no, photos) => jobSvc.addJobPhotos(no, photos),
  'jobs:openPhoto': (id) => jobSvc.openJobPhoto(id),
  'tasks:listPage': (businessId, query) => jobSvc.listTasksPage(businessId, query || {}),
  'tasks:save': (task) => jobSvc.saveTask(task),
  'tasks:setStatus': (no, status) => jobSvc.setTaskStatus(no, status),
  'tasks:delete': (no) => jobSvc.deleteTask(no),
  'tasks:listPresets': (businessId) => jobSvc.listPresetTemplates(businessId, 'task'),
  'tasks:savePreset': (businessId, name, payload) =>
    jobSvc.savePresetTemplate(businessId, 'task', name, payload),
  'tasks:deletePreset': (id) => jobSvc.deletePresetTemplate(id),
  'tasks:getInspection': (no) => inspectionSvc.getInspection(no),
  'tasks:saveInspection': (input) => inspectionSvc.saveInspection(input),
  'tasks:updateInspection': (no, input) => inspectionSvc.updateInspection(no, input),
  'tasks:rescheduleInspection': (no, dueDate, dueTime) =>
    inspectionSvc.rescheduleInspection(no, dueDate, dueTime),
  'tasks:saveInspectionChecklist': (no, snapshot) =>
    inspectionSvc.saveInspectionChecklist(no, snapshot),
  'tasks:completeInspection': (no, snapshot, options) =>
    inspectionSvc.completeInspection(no, snapshot, options),
  'tasks:cancelInspection': (no, reason, stopSeries) =>
    inspectionSvc.cancelInspection(no, reason, Boolean(stopSeries)),
  'tasks:addInspectionPhoto': (no, itemId, fileName, fileBytes) =>
    inspectionSvc.addInspectionPhoto(no, itemId, fileName, fileBytes),
  'tasks:removeInspectionPhoto': (id) => inspectionSvc.removeInspectionPhoto(id),
  'tasks:openInspectionPhoto': (id) => inspectionSvc.openInspectionPhoto(id),
  'tasks:createJobFromFail': (no, itemId) => inspectionSvc.createJobFromFailedItem(no, itemId),
  'tasks:inspectionReportHtml': (no) => docSvc.renderInspectionReportHtml(no),
  'tasks:inspectionChecklistHtml': (no) => docSvc.renderInspectionChecklistHtml(no),
  'invoices:listPage': (businessId, query) => accSvc.listInvoicesPage(businessId, query || {}),
  'invoices:listUnpaid': (businessId) => accSvc.listUnpaidInvoices(businessId),
  'invoices:listReport': (businessId, query) => accSvc.listInvoicesReport(businessId, query || {}),
  'invoices:stats': (businessId) => accSvc.getInvoiceStats(businessId),
  'invoices:get': (number, businessId) => accSvc.getInvoiceByNumber(number, businessId),
  'invoices:create': (draft) => accSvc.createInvoice(draft),
  'invoices:update': (number, businessId, draft) =>
    accSvc.updateDraftInvoice(number, businessId, draft),
  'invoices:previewCategoryNumber': (businessId, chartAccountId) =>
    accSvc.previewCategoryInvoiceNumber(businessId, chartAccountId),
  'invoices:markIssued': (number, businessId, dueDate) =>
    accSvc.markInvoiceIssued(number, businessId, dueDate),
  'invoices:receivePayment': (number, businessId, paidDate, amountCents) =>
    accSvc.receiveInvoicePayment(number, businessId, paidDate, amountCents),
  'repeating:list': (businessId) => repeatingSvc.listRepeatingInvoices(businessId),
  'repeating:save': (input) => repeatingSvc.saveRepeatingInvoice(input),
  'repeating:setActive': (id, active) => repeatingSvc.setRepeatingInvoiceActive(id, active),
  'repeating:delete': (id) => repeatingSvc.deleteRepeatingInvoice(id),
  'repeating:generateDue': (businessId) =>
    repeatingSvc.generateDueRepeatingInvoices(businessId),
  'bills:listPage': (businessId, query) => accSvc.listBillsPage(businessId, query || {}),
  'bills:stats': (businessId) => accSvc.getBillStats(businessId),
  'bills:get': (no) => accSvc.getBill(no),
  'bills:openAttachment': (no) => accSvc.openBillAttachment(no),
  'bills:create': (bill) => accSvc.saveBill(bill),
  'bills:pay': (nos) => accSvc.payBills(nos),
  'bills:delete': (no) => accSvc.deleteBill(no),
  'bills:locate': (no) => accSvc.locateBill(no),
  'transactions:listPage': (businessId, query) =>
    accSvc.listTransactionsPage(businessId, query || {}),
  'transactions:listReport': (businessId, query) =>
    accSvc.listTransactionsReport(businessId, query || {}),
  'transactions:stats': (businessId, query) =>
    accSvc.getTransactionStats(businessId, query || {}),
  'transactions:addReceipt': (invoiceNumber, businessId) =>
    accSvc.receiveInvoicePayment(invoiceNumber, businessId),
  'transactions:addPayment': (billNo) => accSvc.payBills([billNo]),
  'transactions:getForReverse': (businessId, auditNo) =>
    accSvc.getTransactionForReverse(businessId, auditNo),
  'transactions:reverse': (auditNo) => accSvc.reverseTransaction(auditNo),
  'transactions:parseBankCsv': (businessId, csvText) =>
    accSvc.parseBankCsvAndMatch(businessId, csvText),
  'payroll:suggestPeriod': (employeeId) => paySvc.suggestPayslipPeriod(employeeId),
  'payroll:defaultPeriod': (businessId) => paySvc.getDefaultPayPeriod(businessId),
  'payroll:calculateRun': (businessId) => paySvc.calculatePayRun(businessId),
  'payroll:previewPayslip': (employeeId, options) => paySvc.previewPayslip(employeeId, options),
  'payroll:generatePayslip': (employeeId, options) =>
    paySvc.generatePayslip(employeeId, options),
  'payroll:listPayslipsPage': (businessId, query) =>
    paySvc.listPayslipsPage(businessId, query || {}),
  'payroll:getPayslip': (id) => paySvc.getPayslip(id),
  'payroll:deletePayslip': (id) => paySvc.deletePayslip(id),
  'payroll:replacePayslip': (id, options) => paySvc.replacePayslip(id, options),
  'payroll:adminSnapshot': () => payrollCfg.getPayrollAdminSnapshot(),
  'payroll:saveSettings': (partial) => payrollCfg.savePayrollSettings(partial),
  'payroll:prefillHours': (employeeId, periodStart, periodEnd) =>
    paySvc.prefillPayslipHoursForEmployee(employeeId, periodStart, periodEnd),
  'workPattern:list': (contactId) => workPatternSvc.listWorkPatterns(contactId),
  'workPattern:save': (contactId, input) => workPatternSvc.saveWorkPattern(contactId, input),
  'workPattern:delete': (id) => workPatternSvc.deleteWorkPattern(id),
  'workPattern:listRates': (contactId) => workPatternSvc.listRateHistory(contactId),
  'workPattern:saveRate': (contactId, input) =>
    workPatternSvc.saveRateHistoryRow(contactId, input),
  'payrollLists:save': (item) => payrollLists.savePayrollListItem(item),
  'payrollLists:remove': (id) => payrollLists.removePayrollListItem(id),
  'payrollLists:hide': (id) => payrollLists.hidePayrollListItem(id),
  'payrollLists:restore': (id) => payrollLists.restorePayrollListItem(id),
  'search:query': (businessId, q, limit) => searchSvc.searchBusiness(businessId, q, limit),
  'reports:dashboard': (businessId) => reportSvc.getDashboardData(businessId),
  'reports:run': (reportKey, businessId, filters) =>
    reportSvc.runReport(reportKey, businessId, filters),
  'reports:listSaved': () => reportSvc.listSavedReports(),
  'reports:saveCustom': (name, def) => reportSvc.saveReportDefinition(name, def),
  'reports:runCustom': (def, businessId) => reportSvc.runCustomReport(def, businessId),
  'reports:exportCsv': (reportKey, businessId, filters) =>
    reportSvc.exportReportCsv(reportKey, businessId, filters || {}),
  'reports:history': (businessId, filters) => historySvc.listHistory(businessId, filters || {}),
  'reports:historyCsv': (businessId, filters) => historySvc.historyCsv(businessId, filters || {}),
  'reports:historyHtml': (businessId, filters, title) =>
    historySvc.historyHtml(businessId, filters || {}, title),
  'notifications:list': (businessId) => notifSvc.listNotifications(businessId),
  'notifications:dismiss': (key, businessId) => notifSvc.dismissNotification(key, businessId),
  'notifications:dismissAll': (businessId) => notifSvc.dismissAllNotifications(businessId),
  'documents:render': (kind, id, businessId, templateId) =>
    docSvc.renderDocumentByKind(kind, id, businessId, templateId),
  'documents:renderPayslipObj': (payslip, templateName) =>
    docSvc.renderPayslipHtml(payslip, templateName),
  'documents:print': (html) => docSvc.printDocumentHtml(html),
  'documents:savePdf': (html, suggestedName, options) =>
    docSvc.saveDocumentPdf(html, suggestedName, options),
  'templates:list': (businessId) => portfolioSvc.listTemplates(businessId),
  'templates:upload': (businessId, kind, fileName, fileBytes, customName) =>
    portfolioSvc.uploadTemplate(businessId, kind, fileName, fileBytes, customName),
  'templates:remove': (id) => portfolioSvc.removeTemplate(id),
  'templates:setNextInvoiceNo': (businessId, nextNo) =>
    portfolioSvc.setNextInvoiceNumber(businessId, nextNo),
  'portfolio:listFees': (businessId) => portfolioSvc.listFees(businessId),
  'portfolio:saveFee': (fee) => portfolioSvc.saveFee(fee),
  'portfolio:removeFee': (id, businessId) => portfolioSvc.removeFee(id, businessId),
  'portfolio:listAccounts': (businessId) => portfolioSvc.listChartAccounts(businessId),
  'portfolio:saveAccount': (acc) => portfolioSvc.saveChartAccount(acc),
  'portfolio:removeAccounts': (ids, businessId) =>
    portfolioSvc.removeChartAccounts(ids, businessId),
  'audit:listPage': (query) => auditSvc.listAuditPage(query || {}),
  'audit:exportCsv': (query) => auditSvc.exportAuditCsv(query || {}),
  'e2e:seedPagingReachability': () => {
    if (process.env.PBM_E2E !== '1' && !process.env.PBM_DATA_DIR) {
      throw new Error('e2e:seedPagingReachability is disabled outside E2E');
    }
    return seedPagingReachability();
  },
};

let bridgeToken: Buffer | null = null;
let bridgeServer: http.Server | null = null;

export function getBridgeTokenHex(): string | null {
  return bridgeToken ? bridgeToken.toString('hex') : null;
}

export function shouldStartHttpBridge(opts?: {
  isPackaged?: boolean;
  env?: NodeJS.ProcessEnv;
}): boolean {
  const env = opts?.env ?? process.env;
  const packaged = opts?.isPackaged ?? false;
  if (packaged) return false;
  return env.PBM_DEV_BRIDGE === '1';
}

function timingSafeEqualToken(provided: string, expected: Buffer): boolean {
  try {
    const got = Buffer.from(provided, 'utf8');
    const exp = Buffer.from(expected.toString('hex'), 'utf8');
    if (got.length !== exp.length) {
      // Still compare to avoid leaking length via early return timing of crypto
      const padded = Buffer.alloc(exp.length);
      got.copy(padded);
      crypto.timingSafeEqual(padded, exp);
      return false;
    }
    return crypto.timingSafeEqual(got, exp);
  } catch {
    return false;
  }
}

function extractBearerToken(header: string | string[] | undefined): string {
  const raw = Array.isArray(header) ? header[0] : header || '';
  const m = /^Bearer\s+(\S+)$/i.exec(raw.trim());
  return m ? m[1] : '';
}

export function corsHeadersForOrigin(origin: string | undefined): Record<string, string> | null {
  if (origin === DEV_ORIGIN) {
    return {
      'Access-Control-Allow-Origin': DEV_ORIGIN,
      'Access-Control-Allow-Methods': 'POST, OPTIONS, GET',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      Vary: 'Origin',
    };
  }
  return null;
}

export function isAuthorizedBridgeToken(
  authorizationHeader: string | string[] | undefined,
  expected: Buffer | null
): boolean {
  if (!expected) return false;
  return timingSafeEqualToken(extractBearerToken(authorizationHeader), expected);
}

/**
 * Local-only JSON bridge for Vite browser preview / Playwright.
 * Only starts when PBM_DEV_BRIDGE=1 and not packaged.
 */
export function startHttpBridge(): http.Server | null {
  if (!shouldStartHttpBridge({ isPackaged: false, env: process.env })) {
    console.log('HTTP API bridge disabled (set PBM_DEV_BRIDGE=1 for dev/E2E)');
    return null;
  }

  bridgeToken = crypto.randomBytes(32);
  const tokenHex = bridgeToken.toString('hex');
  try {
    const tokenPath = path.join(getDataDir(), 'bridge.token');
    fs.mkdirSync(getDataDir(), { recursive: true });
    fs.writeFileSync(tokenPath, tokenHex, { encoding: 'utf8', mode: 0o600 });
    // Also project-local for Playwright helpers when PBM_DATA_DIR differs
    fs.writeFileSync(path.join(process.cwd(), '.bridge-token'), tokenHex, {
      encoding: 'utf8',
      mode: 0o600,
    });
  } catch (err) {
    console.error('Could not write bridge token file:', err);
  }
  console.log('HTTP API bridge token written (dev only)');

  const server = http.createServer((req, res) => {
    const origin = req.headers.origin;
    const cors = corsHeadersForOrigin(typeof origin === 'string' ? origin : undefined);
    const baseHeaders = cors || {};

    if (req.method === 'OPTIONS') {
      if (!cors) {
        res.writeHead(403);
        res.end();
        return;
      }
      res.writeHead(204, cors);
      res.end();
      return;
    }

    const authOk = isAuthorizedBridgeToken(req.headers.authorization, bridgeToken);

    // Liveness only — no secrets. Token is never returned here.
    if (req.method === 'GET' && req.url === '/health') {
      res.writeHead(200, { ...baseHeaders, 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
      return;
    }

    // Token bootstrap for exact DEV_ORIGIN (CORS) or non-browser tooling (no Origin).
    if (req.method === 'GET' && req.url === '/token') {
      if (origin !== undefined && origin !== DEV_ORIGIN) {
        res.writeHead(403);
        res.end();
        return;
      }
      res.writeHead(200, { ...baseHeaders, 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ token: tokenHex }));
      return;
    }

    if (req.method !== 'POST' || req.url !== '/invoke') {
      res.writeHead(404, baseHeaders);
      res.end('Not found');
      return;
    }

    if (!authOk) {
      res.writeHead(401, { ...baseHeaders, 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'Unauthorized' }));
      return;
    }

    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > 20_000_000) req.destroy();
    });
    req.on('end', () => {
      void (async () => {
        try {
          const parsed = JSON.parse(body || '{}') as { channel?: string; args?: unknown[] };
          const channel = parsed.channel;
          if (!channel || typeof channel !== 'string') {
            res.writeHead(400, { ...baseHeaders, 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'channel required' }));
            return;
          }
          if (!BRIDGE_ALLOW_CHANNELS.has(channel)) {
            res.writeHead(403, { ...baseHeaders, 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: false, error: `Channel not allowed: ${channel}` }));
            return;
          }
          assertChannelAllowed(channel);
          const fn = handlers[channel];
          if (!fn) {
            res.writeHead(404, { ...baseHeaders, 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: `Unknown channel: ${channel}` }));
            return;
          }
          const args = Array.isArray(parsed.args) ? parsed.args : [];
          const value = await Promise.resolve(fn(...args));
          res.writeHead(200, { ...baseHeaders, 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true, result: value }));
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          const status = /sign in required|Admin sign in required/i.test(message) ? 401 : 500;
          res.writeHead(status, { ...baseHeaders, 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: message }));
        }
      })();
    });
  });

  server.listen(BRIDGE_PORT, '127.0.0.1', () => {
    console.log(`HTTP API bridge on http://127.0.0.1:${BRIDGE_PORT}`);
  });
  server.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EADDRINUSE') {
      console.log(`HTTP API bridge already running on ${BRIDGE_PORT}`);
      return;
    }
    console.error('HTTP bridge failed:', err);
  });
  bridgeServer = server;
  return server;
}

export function stopHttpBridge(): void {
  if (bridgeServer) {
    bridgeServer.close();
    bridgeServer = null;
  }
  bridgeToken = null;
}

/** Test helper: create an isolated bridge with a known token. */
export function createBridgeTokenForTests(): string {
  bridgeToken = crypto.randomBytes(32);
  return bridgeToken.toString('hex');
}

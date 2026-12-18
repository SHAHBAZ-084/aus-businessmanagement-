import http from 'http';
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
import * as accSvc from './services/accounts';
import * as paySvc from './services/payroll';
import * as reportSvc from './services/reports';
import * as notifSvc from './services/notifications';
import * as backupSvc from './services/backup';
import * as docSvc from './services/documents';
import * as auditSvc from './services/audit';
import * as searchSvc from './services/search';
import * as repeatingSvc from './services/repeating';
import { seedPagingReachability } from '../seed/paging-reachability';

export const BRIDGE_PORT = 17865;

type Handler = (...args: any[]) => unknown | Promise<unknown>;

const handlers: Record<string, Handler> = {
  'auth:login': (username, password) => authSvc.verifyLogin(username, password),
  'auth:changeCredentials': (current, newUser, newPass) =>
    authSvc.changeCredentials(current, newUser, newPass),
  'auth:lock': () => ({ ok: true }),
  'auth:getUsername': () => authSvc.getCurrentUsername(),
  'settings:getAll': () => settingsSvc.getAllSettings(),
  'settings:save': (partial) => settingsSvc.saveSettings(partial),
  'businesses:list': () => bizSvc.listBusinesses(),
  'businesses:save': (business) => bizSvc.saveBusiness(business),
  'businesses:delete': (id) => bizSvc.deleteBusiness(id),
  'businesses:setLogo': (id, fileBytes, fileName) =>
    bizSvc.setBusinessLogo(id, fileBytes, fileName),
  'businesses:removeLogo': (id) => bizSvc.removeBusinessLogo(id),
  'lists:list': (listKey, includeInactive = true) =>
    listSvc.listItemsByKey(listKey, includeInactive),
  'lists:save': (item) => listSvc.saveListItem(item),
  'lists:toggleActive': (id, active) => listSvc.toggleListItemActive(id, active),
  'lists:delete': (id) => listSvc.deleteListItem(id),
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
  'contacts:leaveBalances': (id) => contactSvc.computeEmployeeLeaveBalances(id),
  'contacts:addAttachment': (id, fileName, fileBytes) =>
    contactSvc.addContactAttachment(id, fileName, fileBytes),
  'contacts:listAttachments': (id) => contactSvc.listContactAttachments(id),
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
  'tasks:listPage': (businessId, query) => jobSvc.listTasksPage(businessId, query || {}),
  'tasks:save': (task) => jobSvc.saveTask(task),
  'tasks:setStatus': (no, status) => jobSvc.setTaskStatus(no, status),
  'tasks:listPresets': (businessId) => jobSvc.listPresetTemplates(businessId, 'task'),
  'tasks:savePreset': (businessId, name, payload) =>
    jobSvc.savePresetTemplate(businessId, 'task', name, payload),
  'tasks:deletePreset': (id) => jobSvc.deletePresetTemplate(id),
  'invoices:listPage': (businessId, query) => accSvc.listInvoicesPage(businessId, query || {}),
  'invoices:stats': (businessId) => accSvc.getInvoiceStats(businessId),
  'invoices:get': (number, businessId) => accSvc.getInvoiceByNumber(number, businessId),
  'invoices:create': (draft) => accSvc.createInvoice(draft),
  'invoices:previewCategoryNumber': (businessId, chartAccountId) =>
    accSvc.previewCategoryInvoiceNumber(businessId, chartAccountId),
  'invoices:markIssued': (number, businessId) => accSvc.markInvoiceIssued(number, businessId),
  'invoices:receivePayment': (number, businessId, paidDate) =>
    accSvc.receiveInvoicePayment(number, businessId, paidDate),
  'repeating:list': (businessId) => repeatingSvc.listRepeatingInvoices(businessId),
  'repeating:save': (input) => repeatingSvc.saveRepeatingInvoice(input),
  'repeating:setActive': (id, active) => repeatingSvc.setRepeatingInvoiceActive(id, active),
  'repeating:delete': (id) => repeatingSvc.deleteRepeatingInvoice(id),
  'repeating:generateDue': (businessId) =>
    repeatingSvc.generateDueRepeatingInvoices(businessId),
  'bills:listPage': (businessId, query) => accSvc.listBillsPage(businessId, query || {}),
  'bills:stats': (businessId) => accSvc.getBillStats(businessId),
  'bills:get': (no) => accSvc.getBill(no),
  'bills:create': (bill) => accSvc.saveBill(bill),
  'bills:pay': (nos) => accSvc.payBills(nos),
  'bills:delete': (no) => accSvc.deleteBill(no),
  'transactions:listPage': (businessId, query) =>
    accSvc.listTransactionsPage(businessId, query || {}),
  'transactions:stats': (businessId, query) =>
    accSvc.getTransactionStats(businessId, query || {}),
  'transactions:addReceipt': (invoiceNumber, businessId) =>
    accSvc.receiveInvoicePayment(invoiceNumber, businessId),
  'transactions:addPayment': (billNo) => accSvc.payBills([billNo]),
  'transactions:reverse': (auditNo) => accSvc.reverseTransaction(auditNo),
  'transactions:parseBankCsv': (businessId, csvText) =>
    accSvc.parseBankCsvAndMatch(businessId, csvText),
  'payroll:defaultPeriod': (businessId) => paySvc.getDefaultPayPeriod(businessId),
  'payroll:calculateRun': (businessId) => paySvc.calculatePayRun(businessId),
  'payroll:previewPayslip': (employeeId, options) => paySvc.previewPayslip(employeeId, options),
  'payroll:generatePayslip': (employeeId, options) =>
    paySvc.generatePayslip(employeeId, options),
  'payroll:listPayslipsPage': (businessId, query) =>
    paySvc.listPayslipsPage(businessId, query || {}),
  'payroll:closePeriod': (businessId, periodStart, periodEnd, closed) =>
    paySvc.closePayPeriod(businessId, periodStart, periodEnd, closed),
  'search:query': (businessId, q, limit) => searchSvc.searchBusiness(businessId, q, limit),
  'reports:dashboard': (businessId, staffContactId) =>
    reportSvc.getDashboardData(businessId, undefined, staffContactId ?? null),
  'reports:run': (reportKey, businessId, filters) =>
    reportSvc.runReport(reportKey, businessId, filters),
  'reports:listSaved': () => reportSvc.listSavedReports(),
  'reports:saveCustom': (name, def) => reportSvc.saveReportDefinition(name, def),
  'reports:runCustom': (def, businessId) => reportSvc.runCustomReport(def, businessId),
  'notifications:list': (businessId) => notifSvc.listNotifications(businessId),
  'notifications:dismiss': (key, businessId) => notifSvc.dismissNotification(key, businessId),
  'notifications:dismissAll': (businessId) => notifSvc.dismissAllNotifications(businessId),
  'backup:status': () => backupSvc.getBackupStatus(),
  'backup:runNow': () => backupSvc.runBackupNow(true),
  'backup:saveSettings': (s) => backupSvc.saveBackupSettings(s),
  'backup:history': () => backupSvc.listBackupHistory(),
  'backup:restore': (filePath) => backupSvc.restoreBackupFromZip(filePath),
  'backup:pickFolder': async () => null,
  'backup:pickZip': async () => null,
  'backup:openDriveLink': async () => false,
  'documents:render': (kind, id, businessId, templateId) =>
    docSvc.renderDocumentByKind(kind, id, businessId, templateId),
  'documents:renderPayslipObj': (payslip, templateName) =>
    docSvc.renderPayslipHtml(payslip, templateName),
  'documents:print': (html) => docSvc.printDocumentHtml(html),
  'documents:savePdf': (html, suggestedName) => docSvc.saveDocumentPdf(html, suggestedName),
  'templates:list': (businessId) => portfolioSvc.listTemplates(businessId),
  'templates:upload': (businessId, kind, fileName, fileBytes, customName) =>
    portfolioSvc.uploadTemplate(businessId, kind, fileName, fileBytes, customName),
  'templates:remove': (id) => portfolioSvc.removeTemplate(id),
  'templates:setNextInvoiceNo': (businessId, nextNo) =>
    portfolioSvc.setNextInvoiceNumber(businessId, nextNo),
  'portfolio:listFees': (businessId) => portfolioSvc.listFees(businessId),
  'portfolio:saveFee': (fee) => portfolioSvc.saveFee(fee),
  'portfolio:applyAllFees': (businessId) => portfolioSvc.applyAllFees(businessId),
  'portfolio:listAccounts': (businessId) => portfolioSvc.listChartAccounts(businessId),
  'portfolio:saveAccount': (acc) => portfolioSvc.saveChartAccount(acc),
  'portfolio:removeAccounts': (ids, businessId) =>
    portfolioSvc.removeChartAccounts(ids, businessId),
  'audit:listPage': (query) => auditSvc.listAuditPage(query || {}),
  'audit:exportCsv': (query) => auditSvc.exportAuditCsv(query || {}),
  // E2E-only bulk seed (gated). Used by Playwright paging reachability.
  'e2e:seedPagingReachability': () => {
    if (process.env.PBM_E2E !== '1' && !process.env.PBM_DATA_DIR) {
      throw new Error('e2e:seedPagingReachability is disabled outside E2E');
    }
    return seedPagingReachability();
  },
};

/**
 * Local-only JSON bridge so the Vite browser preview can call the same
 * handlers as Electron IPC when the desktop app is running.
 */
export function startHttpBridge(): http.Server {
  const server = http.createServer((req, res) => {
    const origin = req.headers.origin || 'http://localhost:5173';
    const cors: Record<string, string> = {
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Methods': 'POST, OPTIONS, GET',
      'Access-Control-Allow-Headers': 'Content-Type',
    };

    if (req.method === 'OPTIONS') {
      res.writeHead(204, cors);
      res.end();
      return;
    }

    if (req.method === 'GET' && req.url === '/health') {
      res.writeHead(200, { ...cors, 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
      return;
    }

    if (req.method !== 'POST' || req.url !== '/invoke') {
      res.writeHead(404, cors);
      res.end('Not found');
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
            res.writeHead(400, { ...cors, 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'channel required' }));
            return;
          }
          const fn = handlers[channel];
          if (!fn) {
            res.writeHead(404, { ...cors, 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: `Unknown channel: ${channel}` }));
            return;
          }
          const args = Array.isArray(parsed.args) ? parsed.args : [];
          const value = await Promise.resolve(fn(...args));
          res.writeHead(200, { ...cors, 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true, result: value }));
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          res.writeHead(500, { ...cors, 'Content-Type': 'application/json' });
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
  return server;
}

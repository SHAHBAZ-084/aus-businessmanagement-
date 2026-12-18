import { BrowserWindow, dialog, ipcMain, shell } from 'electron';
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

export function registerIpcHandlers(onRestartRequested?: () => void): void {
  // Auth
  ipcMain.handle('auth:login', (_e, username: string, password: string) =>
    authSvc.verifyLogin(username, password)
  );
  ipcMain.handle(
    'auth:changeCredentials',
    (_e, current: string, newUser: string, newPass: string) =>
      authSvc.changeCredentials(current, newUser, newPass)
  );
  ipcMain.handle('auth:lock', () => ({ ok: true }));
  ipcMain.handle('auth:getUsername', () => authSvc.getCurrentUsername());

  // Settings
  ipcMain.handle('settings:getAll', () => settingsSvc.getAllSettings());
  ipcMain.handle('settings:save', (_e, partial) => settingsSvc.saveSettings(partial));

  // Businesses
  ipcMain.handle('businesses:list', () => bizSvc.listBusinesses());
  ipcMain.handle('businesses:save', (_e, business) => bizSvc.saveBusiness(business));
  ipcMain.handle('businesses:delete', (_e, id: number) => bizSvc.deleteBusiness(id));
  ipcMain.handle('businesses:setLogo', (_e, id: number, fileBytes: Uint8Array, fileName: string) =>
    bizSvc.setBusinessLogo(id, fileBytes, fileName)
  );
  ipcMain.handle('businesses:removeLogo', (_e, id: number) => bizSvc.removeBusinessLogo(id));

  // Lists
  ipcMain.handle('lists:list', (_e, listKey?: string, includeInactive = true) =>
    listSvc.listItemsByKey(listKey, includeInactive)
  );
  ipcMain.handle('lists:save', (_e, item) => listSvc.saveListItem(item));
  ipcMain.handle('lists:toggleActive', (_e, id: number, active: boolean) =>
    listSvc.toggleListItemActive(id, active)
  );
  ipcMain.handle('lists:delete', (_e, id: number) => listSvc.deleteListItem(id));

  // Tax
  ipcMain.handle('tax:listCodes', () => taxSvc.listTaxCodes());
  ipcMain.handle('tax:saveCode', (_e, code) => taxSvc.saveTaxCode(code));
  ipcMain.handle('tax:listScales', () => taxSvc.listTaxScales());
  ipcMain.handle('tax:saveScale', (_e, scale) => taxSvc.saveTaxScale(scale));
  ipcMain.handle('tax:deleteScale', (_e, id: number) => taxSvc.deleteTaxScale(id));

  // Public holidays
  ipcMain.handle('holidays:list', () => holidaySvc.listPublicHolidays());
  ipcMain.handle('holidays:add', (_e, date: string, name: string) =>
    holidaySvc.addPublicHoliday(date, name)
  );
  ipcMain.handle('holidays:remove', (_e, date: string) => holidaySvc.removePublicHoliday(date));

  // Contacts & Properties — growing tables: listPage only (no capped :list)
  ipcMain.handle('contacts:listPage', (_e, businessId: number, query?) =>
    contactSvc.listContactsPage(businessId, query || {})
  );
  ipcMain.handle('contacts:stats', (_e, businessId: number) =>
    contactSvc.getContactStats(businessId)
  );
  ipcMain.handle('contacts:get', (_e, id: number) => contactSvc.getContact(id));
  ipcMain.handle('contacts:save', (_e, contact) => contactSvc.saveContact(contact));
  ipcMain.handle('contacts:folio', (_e, id: number) => contactSvc.getContactFolio(id));
  ipcMain.handle('contacts:archive', (_e, id: number, archived = true) =>
    contactSvc.archiveContact(id, archived)
  );
  ipcMain.handle('contacts:leaveBalances', (_e, id: number) =>
    contactSvc.computeEmployeeLeaveBalances(id)
  );
  ipcMain.handle(
    'contacts:addAttachment',
    (_e, id: number, fileName: string, fileBytes: Uint8Array) =>
      contactSvc.addContactAttachment(id, fileName, fileBytes)
  );
  ipcMain.handle('contacts:listAttachments', (_e, id: number) =>
    contactSvc.listContactAttachments(id)
  );
  ipcMain.handle('contacts:nextEmployeeNo', () => contactSvc.getNextEmployeeNo());

  ipcMain.handle('properties:list', (_e, businessId: number) =>
    contactSvc.listProperties(businessId)
  );
  ipcMain.handle('properties:save', (_e, prop) => contactSvc.saveProperty(prop));
  ipcMain.handle('properties:delete', (_e, id: number, businessId: number) =>
    contactSvc.deleteProperty(id, businessId)
  );

  // Leave
  ipcMain.handle('leave:list', (_e, businessId: number) => leaveSvc.listLeaveEntries(businessId));
  ipcMain.handle('leave:preview', (_e, firstDay: string, lastDay: string) =>
    leaveSvc.previewLeaveWorkingDays(firstDay, lastDay)
  );
  ipcMain.handle('leave:record', (_e, entry) => leaveSvc.recordLeave(entry));
  ipcMain.handle('leave:cancel', (_e, id: number) => leaveSvc.cancelLeave(id));

  // Jobs & Tasks — listPage only for growing tables
  ipcMain.handle('jobs:listPage', (_e, businessId: number, query?) =>
    jobSvc.listJobsPage(businessId, query || {})
  );
  ipcMain.handle('jobs:get', (_e, no: number) => jobSvc.getJob(no));
  ipcMain.handle('jobs:create', (_e, job) => jobSvc.createJob(job));
  ipcMain.handle('jobs:advance', (_e, no: number, payload) => jobSvc.advanceJob(no, payload));
  ipcMain.handle('jobs:listPresets', (_e, businessId: number) =>
    jobSvc.listPresetTemplates(businessId, 'job')
  );
  ipcMain.handle('jobs:savePreset', (_e, businessId: number, name: string, payload) =>
    jobSvc.savePresetTemplate(businessId, 'job', name, payload)
  );
  ipcMain.handle('jobs:deletePreset', (_e, id: number) => jobSvc.deletePresetTemplate(id));

  ipcMain.handle('tasks:listPage', (_e, businessId: number, query?) =>
    jobSvc.listTasksPage(businessId, query || {})
  );
  ipcMain.handle('tasks:save', (_e, task) => jobSvc.saveTask(task));
  ipcMain.handle('tasks:setStatus', (_e, no: number, status: number) =>
    jobSvc.setTaskStatus(no, status)
  );
  ipcMain.handle('tasks:listPresets', (_e, businessId: number) =>
    jobSvc.listPresetTemplates(businessId, 'task')
  );
  ipcMain.handle('tasks:savePreset', (_e, businessId: number, name: string, payload) =>
    jobSvc.savePresetTemplate(businessId, 'task', name, payload)
  );
  ipcMain.handle('tasks:deletePreset', (_e, id: number) => jobSvc.deletePresetTemplate(id));

  // Accounts (Invoices, Bills, Transactions) — listPage only
  ipcMain.handle('invoices:listPage', (_e, businessId: number, query?) =>
    accSvc.listInvoicesPage(businessId, query || {})
  );
  ipcMain.handle('invoices:stats', (_e, businessId: number) => accSvc.getInvoiceStats(businessId));
  ipcMain.handle('invoices:get', (_e, number: string, businessId?: number) =>
    accSvc.getInvoiceByNumber(number, businessId)
  );
  ipcMain.handle('invoices:create', (_e, draft) => accSvc.createInvoice(draft));
  ipcMain.handle(
    'invoices:previewCategoryNumber',
    (_e, businessId: number, chartAccountId: number) =>
      accSvc.previewCategoryInvoiceNumber(businessId, chartAccountId)
  );
  ipcMain.handle('invoices:markIssued', (_e, number: string, businessId: number) =>
    accSvc.markInvoiceIssued(number, businessId)
  );
  ipcMain.handle(
    'invoices:receivePayment',
    (_e, number: string, businessId: number, paidDate?: string) =>
      accSvc.receiveInvoicePayment(number, businessId, paidDate)
  );
  ipcMain.handle('repeating:list', (_e, businessId: number) =>
    repeatingSvc.listRepeatingInvoices(businessId)
  );
  ipcMain.handle('repeating:save', (_e, input) => repeatingSvc.saveRepeatingInvoice(input));
  ipcMain.handle('repeating:setActive', (_e, id: number, active: boolean) =>
    repeatingSvc.setRepeatingInvoiceActive(id, active)
  );
  ipcMain.handle('repeating:delete', (_e, id: number) => repeatingSvc.deleteRepeatingInvoice(id));
  ipcMain.handle('repeating:generateDue', (_e, businessId: number) =>
    repeatingSvc.generateDueRepeatingInvoices(businessId)
  );

  ipcMain.handle('bills:listPage', (_e, businessId: number, query?) =>
    accSvc.listBillsPage(businessId, query || {})
  );
  ipcMain.handle('bills:stats', (_e, businessId: number) => accSvc.getBillStats(businessId));
  ipcMain.handle('bills:get', (_e, no: number) => accSvc.getBill(no));
  ipcMain.handle('bills:create', (_e, bill) => accSvc.saveBill(bill));
  ipcMain.handle('bills:pay', (_e, nos: number[]) => accSvc.payBills(nos));
  ipcMain.handle('bills:delete', (_e, no: number) => accSvc.deleteBill(no));

  ipcMain.handle('transactions:listPage', (_e, businessId: number, query?) =>
    accSvc.listTransactionsPage(businessId, query || {})
  );
  ipcMain.handle('transactions:stats', (_e, businessId: number, query?) =>
    accSvc.getTransactionStats(businessId, query || {})
  );
  ipcMain.handle('transactions:addReceipt', (_e, invoiceNumber: string, businessId: number) =>
    accSvc.receiveInvoicePayment(invoiceNumber, businessId)
  );
  ipcMain.handle('transactions:addPayment', (_e, billNo: number) => accSvc.payBills([billNo]));
  ipcMain.handle('transactions:reverse', (_e, auditNo: number) =>
    accSvc.reverseTransaction(auditNo)
  );
  ipcMain.handle('transactions:parseBankCsv', (_e, businessId: number, csvText: string) =>
    accSvc.parseBankCsvAndMatch(businessId, csvText)
  );

  // Payroll
  ipcMain.handle('payroll:defaultPeriod', (_e, businessId: number) =>
    paySvc.getDefaultPayPeriod(businessId)
  );
  ipcMain.handle('payroll:calculateRun', (_e, businessId: number) =>
    paySvc.calculatePayRun(businessId)
  );
  ipcMain.handle('payroll:previewPayslip', (_e, employeeId: number, options) =>
    paySvc.previewPayslip(employeeId, options)
  );
  ipcMain.handle('payroll:generatePayslip', (_e, employeeId: number, options) =>
    paySvc.generatePayslip(employeeId, options)
  );
  ipcMain.handle('payroll:listPayslipsPage', (_e, businessId: number, query?) =>
    paySvc.listPayslipsPage(businessId, query || {})
  );
  ipcMain.handle(
    'payroll:closePeriod',
    (_e, businessId: number, periodStart: string, periodEnd: string, closed: boolean) =>
      paySvc.closePayPeriod(businessId, periodStart, periodEnd, closed)
  );

  // Search (FTS5) — prefers dbWorker readonly connection
  ipcMain.handle('search:query', async (_e, businessId: number, q: string, limit?: number) =>
    searchSvc.searchBusinessAsync(businessId, q, limit)
  );

  // Reports & Dashboard
  ipcMain.handle('reports:dashboard', async (_e, businessId: number, staffContactId?: number) =>
    await new Promise((resolve, reject) => {
      setImmediate(() => {
        try {
          resolve(reportSvc.getDashboardData(businessId, undefined, staffContactId ?? null));
        } catch (err) {
          reject(err);
        }
      });
    })
  );
  ipcMain.handle('reports:run', async (_e, reportKey: string, businessId: number, filters) =>
    // Yield so the UI can paint; heavy reports are SQL-capped (LIMIT 500 / aggregates).
    await new Promise<ReturnType<typeof reportSvc.runReport>>((resolve, reject) => {
      setImmediate(() => {
        try {
          resolve(reportSvc.runReport(reportKey, businessId, filters));
        } catch (err) {
          reject(err);
        }
      });
    })
  );
  ipcMain.handle('reports:listSaved', () => reportSvc.listSavedReports());
  ipcMain.handle('reports:saveCustom', (_e, name: string, def) =>
    reportSvc.saveReportDefinition(name, def)
  );
  ipcMain.handle('reports:runCustom', (_e, def, businessId: number) =>
    reportSvc.runCustomReport(def, businessId)
  );

  // Notifications
  ipcMain.handle('notifications:list', async (_e, businessId: number) =>
    await new Promise<ReturnType<typeof notifSvc.listNotifications>>((resolve, reject) => {
      setImmediate(() => {
        try {
          resolve(notifSvc.listNotifications(businessId));
        } catch (err) {
          reject(err);
        }
      });
    })
  );
  ipcMain.handle('notifications:dismiss', (_e, key: string, businessId: number) =>
    notifSvc.dismissNotification(key, businessId)
  );
  ipcMain.handle('notifications:dismissAll', (_e, businessId: number) =>
    notifSvc.dismissAllNotifications(businessId)
  );

  // Backup
  ipcMain.handle('backup:status', () => backupSvc.getBackupStatus());
  ipcMain.handle('backup:runNow', () => backupSvc.runBackupNow(true));
  ipcMain.handle('backup:saveSettings', (_e, s) => backupSvc.saveBackupSettings(s));
  ipcMain.handle('backup:history', () => backupSvc.listBackupHistory());
  ipcMain.handle('backup:restore', async (_e, filePath: string) => {
    const res = await backupSvc.restoreBackupFromZip(filePath);
    if (res.ok && onRestartRequested) {
      onRestartRequested();
    }
    return res;
  });
  ipcMain.handle('backup:pickFolder', async () => {
    const win = BrowserWindow.getFocusedWindow();
    const res = await dialog.showOpenDialog(win || undefined!, {
      properties: ['openDirectory', 'createDirectory'],
    });
    return res.canceled ? null : res.filePaths[0];
  });
  ipcMain.handle('backup:pickZip', async () => {
    const win = BrowserWindow.getFocusedWindow();
    const res = await dialog.showOpenDialog(win || undefined!, {
      properties: ['openFile'],
      filters: [{ name: 'Backup Archive', extensions: ['zip'] }],
    });
    return res.canceled ? null : res.filePaths[0];
  });
  ipcMain.handle('backup:openDriveLink', (_e, url: string) => {
    if (url && /^https?:\/\//i.test(url.trim())) {
      return shell.openExternal(url.trim());
    }
    return false;
  });

  // Documents
  ipcMain.handle(
    'documents:render',
    (
      _e,
      kind: 'invoice' | 'bill' | 'payslip' | 'contact',
      id: string | number,
      businessId: number,
      templateId?: number
    ) => docSvc.renderDocumentByKind(kind, id, businessId, templateId)
  );
  ipcMain.handle('documents:renderPayslipObj', (_e, payslip, templateName?: string) =>
    docSvc.renderPayslipHtml(payslip, templateName)
  );
  ipcMain.handle('documents:print', (_e, html: string) => docSvc.printDocumentHtml(html));
  ipcMain.handle('documents:savePdf', (_e, html: string, suggestedName: string) =>
    docSvc.saveDocumentPdf(html, suggestedName)
  );

  // Templates & Portfolio
  ipcMain.handle('templates:list', (_e, businessId: number) =>
    portfolioSvc.listTemplates(businessId)
  );
  ipcMain.handle(
    'templates:upload',
    (
      _e,
      businessId: number,
      kind: 'invoice' | 'bill' | 'payslip',
      fileName: string,
      fileBytes: Uint8Array,
      customName?: string
    ) => portfolioSvc.uploadTemplate(businessId, kind, fileName, fileBytes, customName)
  );
  ipcMain.handle('templates:remove', (_e, id: number) => portfolioSvc.removeTemplate(id));
  ipcMain.handle('templates:setNextInvoiceNo', (_e, businessId: number, nextNo: number) =>
    portfolioSvc.setNextInvoiceNumber(businessId, nextNo)
  );

  ipcMain.handle('portfolio:listFees', (_e, businessId: number) =>
    portfolioSvc.listFees(businessId)
  );
  ipcMain.handle('portfolio:saveFee', (_e, fee) => portfolioSvc.saveFee(fee));
  ipcMain.handle('portfolio:applyAllFees', (_e, businessId: number) =>
    portfolioSvc.applyAllFees(businessId)
  );
  ipcMain.handle('portfolio:listAccounts', (_e, businessId: number) =>
    portfolioSvc.listChartAccounts(businessId)
  );
  ipcMain.handle('portfolio:saveAccount', (_e, acc) => portfolioSvc.saveChartAccount(acc));
  ipcMain.handle('portfolio:removeAccounts', (_e, ids: number[], businessId: number) =>
    portfolioSvc.removeChartAccounts(ids, businessId)
  );

  // Audit — listPage + streaming CSV only
  ipcMain.handle('audit:listPage', (_e, query?) => auditSvc.listAuditPage(query || {}));
  ipcMain.handle('e2e:seedPagingReachability', () => {
    if (process.env.PBM_E2E !== '1' && !process.env.PBM_DATA_DIR) {
      throw new Error('e2e:seedPagingReachability is disabled outside E2E');
    }
    // Lazy require keeps production preload surface clean
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { seedPagingReachability } = require('../seed/paging-reachability') as typeof import('../seed/paging-reachability');
    return seedPagingReachability();
  });
  ipcMain.handle('audit:exportCsv', (_e, query?) => auditSvc.exportAuditCsv(query || {}));
}

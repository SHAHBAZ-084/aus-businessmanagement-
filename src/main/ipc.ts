import { BrowserWindow, dialog, ipcMain, shell } from 'electron';
import { logAppEvent } from './appLog';
import { loadMainApplication } from './loadMainApp';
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
import * as backupSvc from './services/backup';
import * as driveSvc from './services/driveBackup';
import * as docSvc from './services/documents';
import { openContactFile } from './services/contactFiles';
import * as auditSvc from './services/audit';
import * as searchSvc from './services/search';
import * as repeatingSvc from './services/repeating';
import {
  assertChannelAllowed,
  clearAdminElevation,
  lockSession,
  isAdminElevated,
  markAdminElevated,
  markSessionUnlocked,
} from './sessionGate';

function handle(channel: string, listener: (...args: any[]) => any): void {
  ipcMain.handle(channel, async (event, ...args) => {
    assertChannelAllowed(channel);
    return listener(event, ...args);
  });
}

export function registerIpcHandlers(onRestartRequested?: () => void): void {
  handle('app:reloadMain', (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win || win.isDestroyed()) {
      return { ok: false, error: 'No window' };
    }
    return loadMainApplication(win.webContents)
      .then(() => ({ ok: true as const }))
      .catch((err) => {
        logAppEvent('main', 'app:reloadMain failed', err);
        return { ok: false as const, error: String(err) };
      });
  });

  // Auth
  handle('auth:login', (_e, username: string, password: string) => {
    const res = authSvc.verifyLogin(username, password);
    if (res.ok && !res.must_change_password) markSessionUnlocked();
    return res;
  });
  handle(
    'auth:changeDefaultPassword',
    (_e, username: string, current: string, next: string, repeat: string) => {
      const res = authSvc.changePasswordFromDefault(username, current, next, repeat);
      if (res.ok) markSessionUnlocked();
      return res;
    }
  );
  handle('auth:logClientError', (_e, payload: { source?: string; message?: string; detail?: string }) => {
    logAppEvent(payload?.source || 'renderer', payload?.message || 'client error', payload?.detail);
    return { ok: true };
  });
  handle('auth:adminLogin', (_e, password: string) => {
    const res = authSvc.verifyAdminPassword(password);
    if (res.ok) markAdminElevated();
    return res;
  });
  handle(
    'auth:changeUserPassword',
    (_e, current: string, next: string, repeat: string) =>
      authSvc.changeUserPassword(current, next, repeat)
  );
  handle(
    'auth:changeAdminPassword',
    (_e, current: string, next: string, repeat: string) =>
      authSvc.changeAdminPassword(current, next, repeat)
  );
  handle('auth:changeUsername', (_e, currentAdminPassword: string, newUsername: string) =>
    authSvc.changeUsername(currentAdminPassword, newUsername)
  );
  handle('auth:lock', () => {
    lockSession();
    return { ok: true };
  });
  handle('auth:clearAdmin', () => {
    clearAdminElevation();
    return { ok: true };
  });
  handle('auth:getUsername', () => authSvc.getCurrentUsername());

  // Settings
  handle('settings:getAll', () => settingsSvc.getAllSettings());
  handle('settings:save', (_e, partial) => {
    if (partial && Object.prototype.hasOwnProperty.call(partial, 'invoice_start_number')) {
      if (!isAdminElevated()) throw new Error('Admin sign in required');
    }
    return settingsSvc.saveSettings(partial);
  });

  // Businesses
  handle('businesses:list', () => bizSvc.listBusinesses());
  handle('businesses:save', (_e, business) => bizSvc.saveBusiness(business));
  handle('businesses:delete', (_e, id: number) => bizSvc.deleteBusiness(id));
  handle('businesses:setLogo', (_e, id: number, fileBytes: Uint8Array, fileName: string) =>
    bizSvc.setBusinessLogo(id, fileBytes, fileName)
  );
  handle('businesses:removeLogo', (_e, id: number) => bizSvc.removeBusinessLogo(id));

  // Lists
  handle('lists:list', (_e, listKey?: string, includeInactive = true) =>
    listSvc.listItemsByKey(listKey, includeInactive)
  );
  handle('lists:adminList', (_e, listKey: string) => listSvc.listManagedItems(listKey));
  handle('lists:save', (_e, item: { id?: number; list_key: string; name: string }) =>
    listSvc.saveManagedItem(item)
  );
  handle('lists:remove', (_e, id: number) => listSvc.removeManagedItem(id));
  handle('lists:hide', (_e, id: number) => listSvc.hideManagedItem(id));
  handle('lists:restore', (_e, id: number) => listSvc.restoreManagedItem(id));

  // Tax
  handle('tax:listCodes', () => taxSvc.listTaxCodes());
  handle('tax:saveCode', (_e, code) => taxSvc.saveTaxCode(code));
  handle('tax:listScales', () => taxSvc.listTaxScales());
  handle('tax:saveScale', (_e, scale) => taxSvc.saveTaxScale(scale));
  handle('tax:deleteScale', (_e, id: number) => taxSvc.deleteTaxScale(id));

  // Public holidays
  handle('holidays:list', () => holidaySvc.listPublicHolidays());
  handle('holidays:add', (_e, date: string, name: string) =>
    holidaySvc.addPublicHoliday(date, name)
  );
  handle('holidays:remove', (_e, date: string) => holidaySvc.removePublicHoliday(date));

  // Contacts & Properties — growing tables: listPage only (no capped :list)
  handle('contacts:listPage', (_e, businessId: number, query?) =>
    contactSvc.listContactsPage(businessId, query || {})
  );
  handle('contacts:stats', (_e, businessId: number) =>
    contactSvc.getContactStats(businessId)
  );
  handle('contacts:get', (_e, id: number) => contactSvc.getContact(id));
  handle('contacts:save', (_e, contact) => contactSvc.saveContact(contact));
  handle('contacts:folio', (_e, id: number) => contactSvc.getContactFolio(id));
  handle('contacts:archive', (_e, id: number, archived = true) =>
    contactSvc.archiveContact(id, archived)
  );
  handle('contacts:deletePermanent', (_e, id: number, confirmName?: string) =>
    contactSvc.deleteClientPermanently(id, confirmName)
  );
  handle('contacts:leaveBalances', (_e, id: number) =>
    contactSvc.computeEmployeeLeaveBalances(id)
  );
  handle(
    'contacts:addAttachment',
    (_e, id: number, fileName: string, fileBytes: Uint8Array) =>
      contactSvc.addContactAttachment(id, fileName, fileBytes)
  );
  handle('contacts:listAttachments', (_e, id: number) =>
    contactSvc.listContactAttachments(id)
  );
  handle('contacts:openFile', (_e, kind: unknown, id: unknown) => openContactFile(kind, id));
  handle('contacts:nextEmployeeNo', () => contactSvc.getNextEmployeeNo());

  handle('properties:list', (_e, businessId: number) =>
    contactSvc.listProperties(businessId)
  );
  handle('properties:save', (_e, prop) => contactSvc.saveProperty(prop));
  handle('properties:delete', (_e, id: number, businessId: number) =>
    contactSvc.deleteProperty(id, businessId)
  );

  // Leave
  handle('leave:list', (_e, businessId: number) => leaveSvc.listLeaveEntries(businessId));
  handle('leave:preview', (_e, firstDay: string, lastDay: string) =>
    leaveSvc.previewLeaveWorkingDays(firstDay, lastDay)
  );
  handle('leave:record', (_e, entry) => leaveSvc.recordLeave(entry));
  handle('leave:cancel', (_e, id: number) => leaveSvc.cancelLeave(id));

  // Jobs & Tasks — listPage only for growing tables
  handle('jobs:listPage', (_e, businessId: number, query?) =>
    jobSvc.listJobsPage(businessId, query || {})
  );
  handle('jobs:get', (_e, no: number) => jobSvc.getJob(no));
  handle('jobs:create', (_e, job) => jobSvc.createJob(job));
  handle('jobs:advance', (_e, no: number, payload) => jobSvc.advanceJob(no, payload));
  handle('jobs:listPresets', (_e, businessId: number) =>
    jobSvc.listPresetTemplates(businessId, 'job')
  );
  handle('jobs:savePreset', (_e, businessId: number, name: string, payload) =>
    jobSvc.savePresetTemplate(businessId, 'job', name, payload)
  );
  handle('jobs:deletePreset', (_e, id: number) => jobSvc.deletePresetTemplate(id));
  handle('jobs:update', (_e, no: number, input) => jobSvc.updateJob(no, input));
  handle('jobs:updateQuote', (_e, no: number, payload) => jobSvc.updateJobQuote(no, payload));
  handle('jobs:hold', (_e, no: number) => jobSvc.holdJob(no));
  handle('jobs:resume', (_e, no: number) => jobSvc.resumeJob(no));
  handle('jobs:cancel', (_e, no: number, reason: string) => jobSvc.cancelJob(no, reason));
  handle('jobs:assessDelete', (_e, no: number) => jobSvc.assessJobDelete(no));
  handle('jobs:delete', (_e, no: number, typedJobNo: string) => jobSvc.deleteJob(no, typedJobNo));
  handle('jobs:saveTemplate', (_e, input) => jobSvc.saveJobTemplate(input));
  handle('jobs:copyTemplate', (_e, id: number) => jobSvc.copyJobTemplate(id));
  handle('jobs:archiveTemplate', (_e, id: number) => jobSvc.archiveJobTemplate(id));
  handle('jobs:addPhotos', (_e, no: number, photos) => jobSvc.addJobPhotos(no, photos));
  handle('jobs:openPhoto', async (_e, id: number) => {
    const checked = jobSvc.openJobPhoto(id);
    if (!checked.ok || !checked.path) return checked;
    const err = await shell.openPath(checked.path);
    if (err) return { ok: false, error: 'Could not open file' };
    return { ok: true, path: checked.path };
  });

  handle('tasks:listPage', (_e, businessId: number, query?) =>
    jobSvc.listTasksPage(businessId, query || {})
  );
  handle('tasks:save', (_e, task) => jobSvc.saveTask(task));
  handle('tasks:setStatus', (_e, no: number, status: number) =>
    jobSvc.setTaskStatus(no, status)
  );
  handle('tasks:delete', (_e, no: number) => jobSvc.deleteTask(no));
  handle('tasks:listPresets', (_e, businessId: number) =>
    jobSvc.listPresetTemplates(businessId, 'task')
  );
  handle('tasks:savePreset', (_e, businessId: number, name: string, payload) =>
    jobSvc.savePresetTemplate(businessId, 'task', name, payload)
  );
  handle('tasks:deletePreset', (_e, id: number) => jobSvc.deletePresetTemplate(id));
  handle('tasks:getInspection', (_e, no: number) => inspectionSvc.getInspection(no));
  handle('tasks:saveInspection', (_e, input) => inspectionSvc.saveInspection(input));
  handle('tasks:updateInspection', (_e, no: number, input) =>
    inspectionSvc.updateInspection(no, input)
  );
  handle('tasks:rescheduleInspection', (_e, no: number, dueDate: string, dueTime: string) =>
    inspectionSvc.rescheduleInspection(no, dueDate, dueTime)
  );
  handle('tasks:saveInspectionChecklist', (_e, no: number, snapshot) =>
    inspectionSvc.saveInspectionChecklist(no, snapshot)
  );
  handle('tasks:completeInspection', (_e, no: number, snapshot?, options?) =>
    inspectionSvc.completeInspection(no, snapshot, options)
  );
  handle('tasks:cancelInspection', (_e, no: number, reason: string, stopSeries?: boolean) =>
    inspectionSvc.cancelInspection(no, reason, Boolean(stopSeries))
  );
  handle('tasks:addInspectionPhoto', (_e, no: number, itemId: string, fileName: string, fileBytes: Uint8Array) =>
    inspectionSvc.addInspectionPhoto(no, itemId, fileName, fileBytes)
  );
  handle('tasks:removeInspectionPhoto', (_e, id: number) =>
    inspectionSvc.removeInspectionPhoto(id)
  );
  handle('tasks:openInspectionPhoto', async (_e, id: number) => {
    const checked = inspectionSvc.openInspectionPhoto(id);
    if (!checked.ok || !checked.path) return checked;
    const err = await shell.openPath(checked.path);
    if (err) return { ok: false, error: 'Could not open file' };
    return { ok: true, path: checked.path };
  });
  handle('tasks:createJobFromFail', (_e, no: number, itemId: string) =>
    inspectionSvc.createJobFromFailedItem(no, itemId)
  );
  handle('tasks:inspectionReportHtml', (_e, no: number) => docSvc.renderInspectionReportHtml(no));
  handle('tasks:inspectionChecklistHtml', (_e, no: number) =>
    docSvc.renderInspectionChecklistHtml(no)
  );

  // Accounts (Invoices, Bills, Transactions) — listPage only
  handle('invoices:listPage', (_e, businessId: number, query?) =>
    accSvc.listInvoicesPage(businessId, query || {})
  );
  handle('invoices:listUnpaid', (_e, businessId: number) =>
    accSvc.listUnpaidInvoices(businessId)
  );
  handle('invoices:listReport', (_e, businessId: number, query?) =>
    accSvc.listInvoicesReport(businessId, query || {})
  );
  handle('invoices:stats', (_e, businessId: number) => accSvc.getInvoiceStats(businessId));
  handle('invoices:get', (_e, number: string, businessId?: number) =>
    accSvc.getInvoiceByNumber(number, businessId)
  );
  handle('invoices:create', (_e, draft) => accSvc.createInvoice(draft));
  handle(
    'invoices:update',
    (_e, number: string, businessId: number, draft) =>
      accSvc.updateDraftInvoice(number, businessId, draft)
  );
  handle(
    'invoices:previewCategoryNumber',
    (_e, businessId: number, chartAccountId: number) =>
      accSvc.previewCategoryInvoiceNumber(businessId, chartAccountId)
  );
  handle(
    'invoices:markIssued',
    (_e, number: string, businessId: number, dueDate?: string | null) =>
      accSvc.markInvoiceIssued(number, businessId, dueDate)
  );
  handle(
    'invoices:receivePayment',
    (_e, number: string, businessId: number, paidDate?: string, amountCents?: number | null) =>
      accSvc.receiveInvoicePayment(number, businessId, paidDate, amountCents)
  );
  handle('repeating:list', (_e, businessId: number) =>
    repeatingSvc.listRepeatingInvoices(businessId)
  );
  handle('repeating:save', (_e, input) => repeatingSvc.saveRepeatingInvoice(input));
  handle('repeating:setActive', (_e, id: number, active: boolean) =>
    repeatingSvc.setRepeatingInvoiceActive(id, active)
  );
  handle('repeating:delete', (_e, id: number) => repeatingSvc.deleteRepeatingInvoice(id));
  handle('repeating:generateDue', (_e, businessId: number) =>
    repeatingSvc.generateDueRepeatingInvoices(businessId)
  );

  handle('bills:listPage', (_e, businessId: number, query?) =>
    accSvc.listBillsPage(businessId, query || {})
  );
  handle('bills:stats', (_e, businessId: number) => accSvc.getBillStats(businessId));
  handle('bills:get', (_e, no: number) => accSvc.getBill(no));
  handle('bills:openAttachment', async (_e, no: number) => {
    const checked = accSvc.openBillAttachment(no);
    if (!checked.ok || !checked.path) return checked;
    const err = await shell.openPath(checked.path);
    if (err) return { ok: false, error: 'Could not open file' };
    return { ok: true };
  });
  handle('bills:create', (_e, bill) => accSvc.saveBill(bill));
  handle('bills:pay', (_e, nos: number[]) => accSvc.payBills(nos));
  handle('bills:delete', (_e, no: number) => accSvc.deleteBill(no));
  handle('bills:locate', (_e, no: number) => accSvc.locateBill(no));

  handle('transactions:listPage', (_e, businessId: number, query?) =>
    accSvc.listTransactionsPage(businessId, query || {})
  );
  handle('transactions:listReport', (_e, businessId: number, query?) =>
    accSvc.listTransactionsReport(businessId, query || {})
  );
  handle('transactions:stats', (_e, businessId: number, query?) =>
    accSvc.getTransactionStats(businessId, query || {})
  );
  handle('transactions:addReceipt', (_e, invoiceNumber: string, businessId: number) =>
    accSvc.receiveInvoicePayment(invoiceNumber, businessId)
  );
  handle('transactions:addPayment', (_e, billNo: number) => accSvc.payBills([billNo]));
  handle('transactions:getForReverse', (_e, businessId: number, auditNo: number) =>
    accSvc.getTransactionForReverse(businessId, auditNo)
  );
  handle('transactions:reverse', (_e, auditNo: number) =>
    accSvc.reverseTransaction(auditNo)
  );
  handle('transactions:parseBankCsv', (_e, businessId: number, csvText: string) =>
    accSvc.parseBankCsvAndMatch(businessId, csvText)
  );

  // Payroll
  handle('payroll:suggestPeriod', (_e, employeeId: number) =>
    paySvc.suggestPayslipPeriod(employeeId)
  );
  handle('payroll:defaultPeriod', (_e, businessId: number) =>
    paySvc.getDefaultPayPeriod(businessId)
  );
  handle('payroll:calculateRun', (_e, businessId: number) =>
    paySvc.calculatePayRun(businessId)
  );
  handle('payroll:previewPayslip', (_e, employeeId: number, options) =>
    paySvc.previewPayslip(employeeId, options)
  );
  handle('payroll:generatePayslip', (_e, employeeId: number, options) =>
    paySvc.generatePayslip(employeeId, options)
  );
  handle('payroll:listPayslipsPage', (_e, businessId: number, query?) =>
    paySvc.listPayslipsPage(businessId, query || {})
  );
  handle('payroll:getPayslip', (_e, id: number) => paySvc.getPayslip(id));
  handle('payroll:deletePayslip', (_e, id: number) => paySvc.deletePayslip(id));
  handle('payroll:replacePayslip', (_e, id: number, options) =>
    paySvc.replacePayslip(id, options)
  );
  handle('payroll:adminSnapshot', () => payrollCfg.getPayrollAdminSnapshot());
  handle('payroll:saveSettings', (_e, partial: Record<string, unknown>) =>
    payrollCfg.savePayrollSettings(partial)
  );
  handle('payroll:prefillHours', (_e, employeeId: number, periodStart: string, periodEnd: string) =>
    paySvc.prefillPayslipHoursForEmployee(employeeId, periodStart, periodEnd)
  );
  handle('workPattern:list', (_e, contactId: number) => workPatternSvc.listWorkPatterns(contactId));
  handle('workPattern:save', (_e, contactId: number, input) =>
    workPatternSvc.saveWorkPattern(contactId, input)
  );
  handle('workPattern:delete', (_e, id: number) => workPatternSvc.deleteWorkPattern(id));
  handle('workPattern:listRates', (_e, contactId: number) => workPatternSvc.listRateHistory(contactId));
  handle('workPattern:saveRate', (_e, contactId: number, input) =>
    workPatternSvc.saveRateHistoryRow(contactId, input)
  );
  handle('payrollLists:save', (_e, item) => payrollLists.savePayrollListItem(item));
  handle('payrollLists:remove', (_e, id: number) => payrollLists.removePayrollListItem(id));
  handle('payrollLists:hide', (_e, id: number) => payrollLists.hidePayrollListItem(id));
  handle('payrollLists:restore', (_e, id: number) => payrollLists.restorePayrollListItem(id));

  // Search (FTS5) — prefers dbWorker readonly connection
  handle('search:query', async (_e, businessId: number, q: string, limit?: number) =>
    searchSvc.searchBusinessAsync(businessId, q, limit)
  );

  // Reports & Dashboard
  handle('reports:dashboard', async (_e, businessId: number) =>
    await new Promise((resolve, reject) => {
      setImmediate(() => {
        try {
          resolve(reportSvc.getDashboardData(businessId));
        } catch (err) {
          reject(err);
        }
      });
    })
  );
  handle('reports:run', async (_e, reportKey: string, businessId: number, filters) =>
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
  handle('reports:listSaved', () => reportSvc.listSavedReports());
  handle('reports:saveCustom', (_e, name: string, def) =>
    reportSvc.saveReportDefinition(name, def)
  );
  handle('reports:runCustom', (_e, def, businessId: number) =>
    reportSvc.runCustomReport(def, businessId)
  );
  handle('reports:history', (_e, businessId: number, filters?) =>
    historySvc.listHistory(businessId, filters || {})
  );
  handle('reports:historyCsv', (_e, businessId: number, filters?) =>
    historySvc.historyCsv(businessId, filters || {})
  );
  handle('reports:historyHtml', (_e, businessId: number, filters?, title?: string) =>
    historySvc.historyHtml(businessId, filters || {}, title)
  );
  handle('reports:exportCsv', async (_e, reportKey: string, businessId: number, filters) =>
    await new Promise<string>((resolve, reject) => {
      setImmediate(() => {
        try {
          resolve(reportSvc.exportReportCsv(reportKey, businessId, filters || {}));
        } catch (err) {
          reject(err);
        }
      });
    })
  );

  // Notifications
  handle('notifications:list', async (_e, businessId: number) =>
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
  handle('notifications:dismiss', (_e, key: string, businessId: number) =>
    notifSvc.dismissNotification(key, businessId)
  );
  handle('notifications:dismissAll', (_e, businessId: number) =>
    notifSvc.dismissAllNotifications(businessId)
  );

  // Backup
  handle('backup:status', () => backupSvc.getBackupStatus());
  handle('backup:runNow', () => backupSvc.runBackupNow(true));
  handle('backup:saveSettings', (_e, s) => backupSvc.saveBackupSettings(s));
  handle('backup:history', () => backupSvc.listBackupHistory());
  handle('backup:restore', async (_e, filePath: string) => {
    const res = await backupSvc.restoreBackupFromZip(filePath);
    if (res.ok && onRestartRequested) {
      onRestartRequested();
    }
    return res;
  });
  handle('backup:pickFolder', async () => {
    const win = BrowserWindow.getFocusedWindow();
    const res = await dialog.showOpenDialog(win || undefined!, {
      properties: ['openDirectory', 'createDirectory'],
    });
    return res.canceled ? null : res.filePaths[0];
  });
  handle('backup:pickZip', async () => {
    const win = BrowserWindow.getFocusedWindow();
    const res = await dialog.showOpenDialog(win || undefined!, {
      properties: ['openFile'],
      filters: [{ name: 'Backup Archive', extensions: ['zip'] }],
    });
    return res.canceled ? null : res.filePaths[0];
  });
  handle('backup:openDriveLink', (_e, url: string) => {
    if (url && /^https?:\/\//i.test(url.trim())) {
      return shell.openExternal(url.trim());
    }
    return false;
  });
  handle('backup:saveDriveCredentials', (_e, clientId: string, clientSecret?: string) => {
    driveSvc.saveDriveCredentials(clientId, clientSecret);
    return backupSvc.getBackupStatus();
  });
  handle('backup:connectDrive', async (_e, clientId: string, clientSecret?: string) => {
    await driveSvc.connectGoogleDrive(clientId, clientSecret);
    return backupSvc.getBackupStatus();
  });
  handle('backup:disconnectDrive', () => {
    driveSvc.disconnectGoogleDrive();
    return backupSvc.getBackupStatus();
  });
  handle('backup:openDriveFolder', () => driveSvc.openDriveFolder());

  // Documents
  handle(
    'documents:render',
    (
      _e,
      kind: 'invoice' | 'bill' | 'payslip' | 'contact',
      id: string | number,
      businessId: number,
      templateId?: number
    ) => docSvc.renderDocumentByKind(kind, id, businessId, templateId)
  );
  handle('documents:renderPayslipObj', (_e, payslip, templateName?: string) =>
    docSvc.renderPayslipHtml(payslip, templateName)
  );
  handle('documents:print', (_e, html: string) => docSvc.printDocumentHtml(html));
  handle(
    'documents:savePdf',
    (_e, html: string, suggestedName: string, options?: { landscape?: boolean; pageNumbers?: boolean }) =>
      docSvc.saveDocumentPdf(html, suggestedName, options)
  );

  // Templates & Portfolio
  handle('templates:list', (_e, businessId: number) =>
    portfolioSvc.listTemplates(businessId)
  );
  handle(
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
  handle('templates:remove', (_e, id: number) => portfolioSvc.removeTemplate(id));
  handle('templates:setNextInvoiceNo', (_e, businessId: number, nextNo: number) =>
    portfolioSvc.setNextInvoiceNumber(businessId, nextNo)
  );

  handle('portfolio:listFees', (_e, businessId: number) =>
    portfolioSvc.listFees(businessId)
  );
  handle('portfolio:saveFee', (_e, fee) => portfolioSvc.saveFee(fee));
  handle('portfolio:removeFee', (_e, id: number, businessId: number) =>
    portfolioSvc.removeFee(id, businessId)
  );
  handle('portfolio:listAccounts', (_e, businessId: number) =>
    portfolioSvc.listChartAccounts(businessId)
  );
  handle('portfolio:saveAccount', (_e, acc) => portfolioSvc.saveChartAccount(acc));
  handle('portfolio:removeAccounts', (_e, ids: number[], businessId: number) =>
    portfolioSvc.removeChartAccounts(ids, businessId)
  );

  // Audit — listPage + streaming CSV only
  handle('audit:listPage', (_e, query?) => auditSvc.listAuditPage(query || {}));
  handle('e2e:seedPagingReachability', () => {
    if (process.env.PBM_E2E !== '1' && !process.env.PBM_DATA_DIR) {
      throw new Error('e2e:seedPagingReachability is disabled outside E2E');
    }
    // Lazy require keeps production preload surface clean
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { seedPagingReachability } = require('../seed/paging-reachability') as typeof import('../seed/paging-reachability');
    return seedPagingReachability();
  });
  handle('audit:exportCsv', (_e, query?) => auditSvc.exportAuditCsv(query || {}));
}

import { contextBridge, ipcRenderer } from 'electron';
import {
  Business,
  ContactType,
  Payslip,
  PriceMode,
  SettingsMap,
} from '../shared/types';
import type { SaveContactInput } from '../main/services/contacts';
import type { PayslipPreviewOptions } from '../main/services/payroll';

const api = {
  auth: {
    login: (username: string, password: string) =>
      ipcRenderer.invoke('auth:login', username, password),
    changeDefaultPassword: (
      username: string,
      current: string,
      next: string,
      repeat: string
    ) => ipcRenderer.invoke('auth:changeDefaultPassword', username, current, next, repeat),
    logClientError: (payload: { source?: string; message?: string; detail?: string }) =>
      ipcRenderer.invoke('auth:logClientError', payload),
    adminLogin: (password: string) => ipcRenderer.invoke('auth:adminLogin', password),
    changeUserPassword: (current: string, next: string, repeat: string) =>
      ipcRenderer.invoke('auth:changeUserPassword', current, next, repeat),
    changeAdminPassword: (current: string, next: string, repeat: string) =>
      ipcRenderer.invoke('auth:changeAdminPassword', current, next, repeat),
    changeUsername: (currentAdminPassword: string, newUsername: string) =>
      ipcRenderer.invoke('auth:changeUsername', currentAdminPassword, newUsername),
    lock: () => ipcRenderer.invoke('auth:lock'),
    clearAdmin: () => ipcRenderer.invoke('auth:clearAdmin'),
    getUsername: () => ipcRenderer.invoke('auth:getUsername'),
    onLocked: (callback: () => void) => {
      const listener = () => callback();
      ipcRenderer.on('session:locked', listener);
      return () => ipcRenderer.removeListener('session:locked', listener);
    },
  },
  settings: {
    getAll: (): Promise<SettingsMap> => ipcRenderer.invoke('settings:getAll'),
    save: (partial: Partial<SettingsMap>): Promise<SettingsMap> =>
      ipcRenderer.invoke('settings:save', partial),
  },
  businesses: {
    list: (): Promise<Business[]> => ipcRenderer.invoke('businesses:list'),
    save: (business: Partial<Business>) => ipcRenderer.invoke('businesses:save', business),
    delete: (id: number) => ipcRenderer.invoke('businesses:delete', id),
    setLogo: (id: number, fileBytes: Uint8Array, fileName: string) =>
      ipcRenderer.invoke('businesses:setLogo', id, fileBytes, fileName),
    removeLogo: (id: number) => ipcRenderer.invoke('businesses:removeLogo', id),
  },
  lists: {
    list: (listKey?: string, includeInactive = true) =>
      ipcRenderer.invoke('lists:list', listKey, includeInactive),
    adminList: (listKey: string) => ipcRenderer.invoke('lists:adminList', listKey),
    save: (item: { id?: number; list_key: string; name: string }) =>
      ipcRenderer.invoke('lists:save', item),
    remove: (id: number) => ipcRenderer.invoke('lists:remove', id),
    hide: (id: number) => ipcRenderer.invoke('lists:hide', id),
    restore: (id: number) => ipcRenderer.invoke('lists:restore', id),
  },
  tax: {
    listCodes: () => ipcRenderer.invoke('tax:listCodes'),
    saveCode: (code: Record<string, unknown>) => ipcRenderer.invoke('tax:saveCode', code),
    listScales: () => ipcRenderer.invoke('tax:listScales'),
    saveScale: (scale: Record<string, unknown>) => ipcRenderer.invoke('tax:saveScale', scale),
    deleteScale: (id: number) => ipcRenderer.invoke('tax:deleteScale', id),
  },
  holidays: {
    list: () => ipcRenderer.invoke('holidays:list'),
    add: (date: string, name: string) => ipcRenderer.invoke('holidays:add', date, name),
    remove: (date: string) => ipcRenderer.invoke('holidays:remove', date),
  },
  contacts: {
    listPage: (businessId: number, query?: Record<string, unknown>) =>
      ipcRenderer.invoke('contacts:listPage', businessId, query),
    stats: (businessId: number) => ipcRenderer.invoke('contacts:stats', businessId),
    get: (id: number) => ipcRenderer.invoke('contacts:get', id),
    save: (contact: SaveContactInput) => ipcRenderer.invoke('contacts:save', contact),
    folio: (id: number) => ipcRenderer.invoke('contacts:folio', id),
    archive: (id: number, archived = true) =>
      ipcRenderer.invoke('contacts:archive', id, archived),
    deletePermanent: (id: number, confirmName?: string) =>
      ipcRenderer.invoke('contacts:deletePermanent', id, confirmName),
    leaveBalances: (id: number) => ipcRenderer.invoke('contacts:leaveBalances', id),
    addAttachment: (id: number, fileName: string, fileBytes: Uint8Array) =>
      ipcRenderer.invoke('contacts:addAttachment', id, fileName, fileBytes),
    listAttachments: (id: number) => ipcRenderer.invoke('contacts:listAttachments', id),
    openFile: (kind: 'attachment' | 'document', id: number) =>
      ipcRenderer.invoke('contacts:openFile', kind, id),
    nextEmployeeNo: () => ipcRenderer.invoke('contacts:nextEmployeeNo'),
  },
  properties: {
    list: (businessId: number) => ipcRenderer.invoke('properties:list', businessId),
    save: (prop: Record<string, unknown>) => ipcRenderer.invoke('properties:save', prop),
    delete: (id: number, businessId: number) =>
      ipcRenderer.invoke('properties:delete', id, businessId),
  },
  leave: {
    list: (businessId: number) => ipcRenderer.invoke('leave:list', businessId),
    preview: (firstDay: string, lastDay: string) =>
      ipcRenderer.invoke('leave:preview', firstDay, lastDay),
    record: (entry: Record<string, unknown>) => ipcRenderer.invoke('leave:record', entry),
    cancel: (id: number) => ipcRenderer.invoke('leave:cancel', id),
  },
  jobs: {
    listPage: (businessId: number, query?: Record<string, unknown>) =>
      ipcRenderer.invoke('jobs:listPage', businessId, query),
    get: (no: number) => ipcRenderer.invoke('jobs:get', no),
    create: (job: Record<string, unknown>) => ipcRenderer.invoke('jobs:create', job),
    advance: (no: number, payload: Record<string, unknown>) =>
      ipcRenderer.invoke('jobs:advance', no, payload),
    listPresets: (businessId: number) => ipcRenderer.invoke('jobs:listPresets', businessId),
    savePreset: (businessId: number, name: string, payload: Record<string, unknown>) =>
      ipcRenderer.invoke('jobs:savePreset', businessId, name, payload),
    deletePreset: (id: number) => ipcRenderer.invoke('jobs:deletePreset', id),
    update: (no: number, input: Record<string, unknown>) => ipcRenderer.invoke('jobs:update', no, input),
    updateQuote: (no: number, payload: Record<string, unknown>) =>
      ipcRenderer.invoke('jobs:updateQuote', no, payload),
    hold: (no: number) => ipcRenderer.invoke('jobs:hold', no),
    resume: (no: number) => ipcRenderer.invoke('jobs:resume', no),
    cancel: (no: number, reason: string) => ipcRenderer.invoke('jobs:cancel', no, reason),
    assessDelete: (no: number) => ipcRenderer.invoke('jobs:assessDelete', no),
    delete: (no: number, typedJobNo: string) =>
      ipcRenderer.invoke('jobs:delete', no, typedJobNo),
    saveTemplate: (input: Record<string, unknown>) => ipcRenderer.invoke('jobs:saveTemplate', input),
    copyTemplate: (id: number) => ipcRenderer.invoke('jobs:copyTemplate', id),
    archiveTemplate: (id: number) => ipcRenderer.invoke('jobs:archiveTemplate', id),
    addPhotos: (no: number, photos: Array<{ fileName: string; fileBytes: Uint8Array; kind?: string }>) =>
      ipcRenderer.invoke('jobs:addPhotos', no, photos),
    openPhoto: (id: number) => ipcRenderer.invoke('jobs:openPhoto', id),
  },
  tasks: {
    listPage: (businessId: number, query?: Record<string, unknown>) =>
      ipcRenderer.invoke('tasks:listPage', businessId, query),
    save: (task: Record<string, unknown>) => ipcRenderer.invoke('tasks:save', task),
    setStatus: (no: number, status: number) => ipcRenderer.invoke('tasks:setStatus', no, status),
    delete: (no: number) => ipcRenderer.invoke('tasks:delete', no),
    listPresets: (businessId: number) => ipcRenderer.invoke('tasks:listPresets', businessId),
    savePreset: (businessId: number, name: string, payload: Record<string, unknown>) =>
      ipcRenderer.invoke('tasks:savePreset', businessId, name, payload),
    deletePreset: (id: number) => ipcRenderer.invoke('tasks:deletePreset', id),
    getInspection: (no: number) => ipcRenderer.invoke('tasks:getInspection', no),
    saveInspection: (input: Record<string, unknown>) => ipcRenderer.invoke('tasks:saveInspection', input),
    updateInspection: (no: number, input: Record<string, unknown>) =>
      ipcRenderer.invoke('tasks:updateInspection', no, input),
    rescheduleInspection: (no: number, dueDate: string, dueTime: string) =>
      ipcRenderer.invoke('tasks:rescheduleInspection', no, dueDate, dueTime),
    saveInspectionChecklist: (no: number, snapshot: Record<string, unknown>) =>
      ipcRenderer.invoke('tasks:saveInspectionChecklist', no, snapshot),
    completeInspection: (
      no: number,
      snapshot?: Record<string, unknown>,
      options?: { createJobs?: boolean; skipJobsReason?: string }
    ) => ipcRenderer.invoke('tasks:completeInspection', no, snapshot, options),
    cancelInspection: (no: number, reason: string, stopSeries?: boolean) =>
      ipcRenderer.invoke('tasks:cancelInspection', no, reason, stopSeries),
    addInspectionPhoto: (no: number, itemId: string, fileName: string, fileBytes: Uint8Array) =>
      ipcRenderer.invoke('tasks:addInspectionPhoto', no, itemId, fileName, fileBytes),
    removeInspectionPhoto: (id: number) => ipcRenderer.invoke('tasks:removeInspectionPhoto', id),
    openInspectionPhoto: (id: number) => ipcRenderer.invoke('tasks:openInspectionPhoto', id),
    createJobFromFail: (no: number, itemId: string) =>
      ipcRenderer.invoke('tasks:createJobFromFail', no, itemId),
    inspectionReportHtml: (no: number) => ipcRenderer.invoke('tasks:inspectionReportHtml', no),
    inspectionChecklistHtml: (no: number) =>
      ipcRenderer.invoke('tasks:inspectionChecklistHtml', no),
  },
  invoices: {
    listPage: (businessId: number, query?: Record<string, unknown>) =>
      ipcRenderer.invoke('invoices:listPage', businessId, query),
    listUnpaid: (businessId: number) => ipcRenderer.invoke('invoices:listUnpaid', businessId),
    listReport: (businessId: number, query?: Record<string, unknown>) =>
      ipcRenderer.invoke('invoices:listReport', businessId, query),
    stats: (businessId: number) => ipcRenderer.invoke('invoices:stats', businessId),
    get: (number: string, businessId?: number) =>
      ipcRenderer.invoke('invoices:get', number, businessId),
    create: (draft: {
      business_id: number;
      client_id: number;
      property_id?: number | null;
      reference?: string;
      issue_date?: string;
      due_date?: string;
      allow_unset_due_date?: boolean;
      price_mode?: PriceMode;
      is_draft?: boolean;
      job_no?: number | null;
      chart_account_id?: number | null;
      contact_mode?: 'Owner' | 'Company';
      show_client_address?: number;
      show_mobile?: number;
      show_building_name?: number;
      show_property_address?: number;
      lines: Array<{
        description: string;
        quantity: number;
        unit_price_cents: number;
        tax_code_id?: number | null;
        line_mode?: 'qty' | 'hrs';
      }>;
    }) => ipcRenderer.invoke('invoices:create', draft),
    update: (
      number: string,
      businessId: number,
      draft: {
        client_id: number;
        property_id?: number | null;
        reference?: string;
        issue_date?: string;
        due_date?: string;
        price_mode?: PriceMode;
        chart_account_id?: number | null;
        contact_mode?: 'Owner' | 'Company';
        show_client_address?: number;
        show_mobile?: number;
        show_building_name?: number;
        show_property_address?: number;
        lines: Array<{
          description: string;
          quantity: number;
          unit_price_cents: number;
          tax_code_id?: number | null;
          line_mode?: 'qty' | 'hrs';
        }>;
      }
    ) => ipcRenderer.invoke('invoices:update', number, businessId, draft),
    previewCategoryNumber: (businessId: number, chartAccountId: number) =>
      ipcRenderer.invoke('invoices:previewCategoryNumber', businessId, chartAccountId),
    markIssued: (number: string, businessId: number, dueDate?: string | null) =>
      ipcRenderer.invoke('invoices:markIssued', number, businessId, dueDate),
    receivePayment: (
      number: string,
      businessId: number,
      paidDate?: string,
      amountCents?: number | null
    ) => ipcRenderer.invoke('invoices:receivePayment', number, businessId, paidDate, amountCents),
  },
  repeating: {
    list: (businessId: number) => ipcRenderer.invoke('repeating:list', businessId),
    save: (input: Record<string, unknown>) => ipcRenderer.invoke('repeating:save', input),
    setActive: (id: number, active: boolean) =>
      ipcRenderer.invoke('repeating:setActive', id, active),
    delete: (id: number) => ipcRenderer.invoke('repeating:delete', id),
    generateDue: (businessId: number) =>
      ipcRenderer.invoke('repeating:generateDue', businessId),
  },
  bills: {
    listPage: (businessId: number, query?: Record<string, unknown>) =>
      ipcRenderer.invoke('bills:listPage', businessId, query),
    stats: (businessId: number) => ipcRenderer.invoke('bills:stats', businessId),
    get: (no: number) => ipcRenderer.invoke('bills:get', no),
    openAttachment: (no: number) => ipcRenderer.invoke('bills:openAttachment', no),
    create: (bill: Record<string, unknown>) => ipcRenderer.invoke('bills:create', bill),
    pay: (nos: number[]) => ipcRenderer.invoke('bills:pay', nos),
    delete: (no: number) => ipcRenderer.invoke('bills:delete', no),
    locate: (no: number) => ipcRenderer.invoke('bills:locate', no),
  },
  transactions: {
    listPage: (businessId: number, query?: Record<string, unknown>) =>
      ipcRenderer.invoke('transactions:listPage', businessId, query),
    listReport: (businessId: number, query?: Record<string, unknown>) =>
      ipcRenderer.invoke('transactions:listReport', businessId, query),
    stats: (businessId: number, query?: Record<string, unknown>) =>
      ipcRenderer.invoke('transactions:stats', businessId, query),
    addReceipt: (invoiceNumber: string, businessId: number) =>
      ipcRenderer.invoke('transactions:addReceipt', invoiceNumber, businessId),
    addPayment: (billNo: number) => ipcRenderer.invoke('transactions:addPayment', billNo),
    getForReverse: (businessId: number, auditNo: number) =>
      ipcRenderer.invoke('transactions:getForReverse', businessId, auditNo),
    reverse: (auditNo: number) => ipcRenderer.invoke('transactions:reverse', auditNo),
    parseBankCsv: (businessId: number, csvText: string) =>
      ipcRenderer.invoke('transactions:parseBankCsv', businessId, csvText),
  },
  payroll: {
    defaultPeriod: (businessId: number) =>
      ipcRenderer.invoke('payroll:defaultPeriod', businessId),
    suggestPeriod: (employeeId: number) =>
      ipcRenderer.invoke('payroll:suggestPeriod', employeeId),
    calculateRun: (businessId: number) => ipcRenderer.invoke('payroll:calculateRun', businessId),
    previewPayslip: (employeeId: number, options: PayslipPreviewOptions) =>
      ipcRenderer.invoke('payroll:previewPayslip', employeeId, options),
    generatePayslip: (employeeId: number, options: PayslipPreviewOptions) =>
      ipcRenderer.invoke('payroll:generatePayslip', employeeId, options),
    listPayslipsPage: (businessId: number, query?: Record<string, unknown>) =>
      ipcRenderer.invoke('payroll:listPayslipsPage', businessId, query),
    getPayslip: (id: number) => ipcRenderer.invoke('payroll:getPayslip', id),
    deletePayslip: (id: number) => ipcRenderer.invoke('payroll:deletePayslip', id),
    replacePayslip: (id: number, options: PayslipPreviewOptions) =>
      ipcRenderer.invoke('payroll:replacePayslip', id, options),
    adminSnapshot: () => ipcRenderer.invoke('payroll:adminSnapshot'),
    saveSettings: (partial: Record<string, unknown>) =>
      ipcRenderer.invoke('payroll:saveSettings', partial),
    prefillHours: (employeeId: number, periodStart: string, periodEnd: string) =>
      ipcRenderer.invoke('payroll:prefillHours', employeeId, periodStart, periodEnd),
  },
  workPattern: {
    list: (contactId: number) => ipcRenderer.invoke('workPattern:list', contactId),
    save: (contactId: number, input: Record<string, unknown>) =>
      ipcRenderer.invoke('workPattern:save', contactId, input),
    delete: (id: number) => ipcRenderer.invoke('workPattern:delete', id),
    listRates: (contactId: number) => ipcRenderer.invoke('workPattern:listRates', contactId),
    saveRate: (contactId: number, input: Record<string, unknown>) =>
      ipcRenderer.invoke('workPattern:saveRate', contactId, input),
  },
  payrollLists: {
    save: (item: Record<string, unknown>) => ipcRenderer.invoke('payrollLists:save', item),
    remove: (id: number) => ipcRenderer.invoke('payrollLists:remove', id),
    hide: (id: number) => ipcRenderer.invoke('payrollLists:hide', id),
    restore: (id: number) => ipcRenderer.invoke('payrollLists:restore', id),
  },
  search: {
    query: (businessId: number, q: string, limit?: number) =>
      ipcRenderer.invoke('search:query', businessId, q, limit),
  },
  reports: {
    dashboard: (businessId: number) => ipcRenderer.invoke('reports:dashboard', businessId),
    run: (reportKey: string, businessId: number, filters?: Record<string, unknown>) =>
      ipcRenderer.invoke('reports:run', reportKey, businessId, filters),
    listSaved: () => ipcRenderer.invoke('reports:listSaved'),
    saveCustom: (name: string, def: Record<string, unknown>) =>
      ipcRenderer.invoke('reports:saveCustom', name, def),
    runCustom: (def: Record<string, unknown>, businessId: number) =>
      ipcRenderer.invoke('reports:runCustom', def, businessId),
    exportCsv: (reportKey: string, businessId: number, filters?: Record<string, unknown>) =>
      ipcRenderer.invoke('reports:exportCsv', reportKey, businessId, filters),
    history: (businessId: number, filters?: Record<string, unknown>) =>
      ipcRenderer.invoke('reports:history', businessId, filters),
    historyCsv: (businessId: number, filters?: Record<string, unknown>) =>
      ipcRenderer.invoke('reports:historyCsv', businessId, filters),
    historyHtml: (businessId: number, filters?: Record<string, unknown>, title?: string) =>
      ipcRenderer.invoke('reports:historyHtml', businessId, filters, title),
  },
  notifications: {
    list: (businessId: number) => ipcRenderer.invoke('notifications:list', businessId),
    dismiss: (key: string, businessId: number) =>
      ipcRenderer.invoke('notifications:dismiss', key, businessId),
    dismissAll: (businessId: number) => ipcRenderer.invoke('notifications:dismissAll', businessId),
  },
  backup: {
    status: () => ipcRenderer.invoke('backup:status'),
    runNow: () => ipcRenderer.invoke('backup:runNow'),
    saveSettings: (s: Record<string, unknown>) => ipcRenderer.invoke('backup:saveSettings', s),
    history: () => ipcRenderer.invoke('backup:history'),
    restore: (filePath: string) => ipcRenderer.invoke('backup:restore', filePath),
    pickFolder: () => ipcRenderer.invoke('backup:pickFolder'),
    pickZip: () => ipcRenderer.invoke('backup:pickZip'),
    openDriveLink: (url: string) => ipcRenderer.invoke('backup:openDriveLink', url),
    saveDriveCredentials: (clientId: string, clientSecret?: string) =>
      ipcRenderer.invoke('backup:saveDriveCredentials', clientId, clientSecret),
    connectDrive: (clientId: string, clientSecret?: string) =>
      ipcRenderer.invoke('backup:connectDrive', clientId, clientSecret),
    disconnectDrive: () => ipcRenderer.invoke('backup:disconnectDrive'),
    openDriveFolder: () => ipcRenderer.invoke('backup:openDriveFolder'),
  },
  documents: {
    render: (
      kind: 'invoice' | 'bill' | 'payslip' | 'contact',
      id: string | number,
      businessId: number,
      templateId?: number
    ) => ipcRenderer.invoke('documents:render', kind, id, businessId, templateId),
    renderPayslipObj: (payslip: Payslip, templateName?: string) =>
      ipcRenderer.invoke('documents:renderPayslipObj', payslip, templateName),
    print: (html: string) => ipcRenderer.invoke('documents:print', html),
    savePdf: (html: string, suggestedName: string, options?: { landscape?: boolean; pageNumbers?: boolean }) =>
      ipcRenderer.invoke('documents:savePdf', html, suggestedName, options),
  },
  templates: {
    list: (businessId: number) => ipcRenderer.invoke('templates:list', businessId),
    upload: (
      businessId: number,
      kind: 'invoice' | 'bill' | 'payslip',
      fileName: string,
      fileBytes: Uint8Array,
      customName?: string
    ) => ipcRenderer.invoke('templates:upload', businessId, kind, fileName, fileBytes, customName),
    remove: (id: number) => ipcRenderer.invoke('templates:remove', id),
    setNextInvoiceNo: (businessId: number, nextNo: number) =>
      ipcRenderer.invoke('templates:setNextInvoiceNo', businessId, nextNo),
  },
  portfolio: {
    listFees: (businessId: number) => ipcRenderer.invoke('portfolio:listFees', businessId),
    saveFee: (fee: Record<string, unknown>) => ipcRenderer.invoke('portfolio:saveFee', fee),
    removeFee: (id: number, businessId: number) =>
      ipcRenderer.invoke('portfolio:removeFee', id, businessId),
    listAccounts: (businessId: number) => ipcRenderer.invoke('portfolio:listAccounts', businessId),
    saveAccount: (acc: Record<string, unknown>) => ipcRenderer.invoke('portfolio:saveAccount', acc),
    removeAccounts: (ids: number[], businessId: number) =>
      ipcRenderer.invoke('portfolio:removeAccounts', ids, businessId),
  },
  audit: {
    listPage: (query?: Record<string, unknown>) => ipcRenderer.invoke('audit:listPage', query),
    exportCsv: (query?: Record<string, unknown>) => ipcRenderer.invoke('audit:exportCsv', query),
  },
  app: {
    reloadMain: () => ipcRenderer.invoke('app:reloadMain'),
  },
};

contextBridge.exposeInMainWorld('api', api);

export type WindowApi = typeof api;

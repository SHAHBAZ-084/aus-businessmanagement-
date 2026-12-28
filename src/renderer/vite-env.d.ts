/// <reference types="vite/client" />

import type {
  BackupRow,
  BackupStatus,
  Bill,
  Business,
  Contact,
  ContactType,
  Invoice,
  Job,
  LeaveEntry,
  ListItem,
  Payslip,
  PriceMode,
  Property,
  SettingsMap,
  Task,
  TaxCode,
  TaxScale,
  Transaction,
  NotificationItem,
  Fee,
  ChartAccount,
  TemplateRecord,
  AuditEntry,
} from '../shared/types';

type OkResult<T = unknown> = { ok: boolean; error?: string } & T;

type ListPageResult<T> = {
  rows: T[];
  nextCursor: string | null;
  total?: number;
  page?: number;
  pageSize?: number;
};

interface WindowApi {
  auth: {
    login: (username: string, password: string) => Promise<{
      ok: boolean;
      username?: string;
      must_change_password?: boolean;
    }>;
    changeDefaultPassword: (
      username: string,
      current: string,
      next: string,
      repeat: string
    ) => Promise<OkResult<{ username?: string }>>;
    logClientError: (payload: { source?: string; message?: string; detail?: string }) => Promise<{
      ok: boolean;
    }>;
    adminLogin: (password: string) => Promise<{ ok: boolean }>;
    changeUserPassword: (current: string, next: string, repeat: string) => Promise<OkResult>;
    changeAdminPassword: (current: string, next: string, repeat: string) => Promise<OkResult>;
    changeUsername: (currentAdminPassword: string, newUsername: string) => Promise<OkResult>;
    lock: () => Promise<{ ok: boolean }>;
    clearAdmin: () => Promise<{ ok: boolean }>;
    getUsername: () => Promise<string>;
    onLocked?: (callback: () => void) => () => void;
  };
  settings: {
    getAll: () => Promise<SettingsMap>;
    save: (partial: Partial<SettingsMap>) => Promise<SettingsMap>;
  };
  businesses: {
    list: () => Promise<Business[]>;
    save: (business: Partial<Business>) => Promise<OkResult<{ business?: Business }>>;
    delete: (id: number) => Promise<OkResult>;
    setLogo: (id: number, fileBytes: Uint8Array, fileName: string) => Promise<OkResult>;
    removeLogo: (id: number) => Promise<OkResult>;
  };
  lists: {
    list: (listKey?: string, includeInactive?: boolean) => Promise<ListItem[]>;
    adminList: (listKey: string) => Promise<ListItem[]>;
    save: (item: { id?: number; list_key: string; name: string }) => Promise<
      OkResult<{ item?: ListItem }>
    >;
    remove: (id: number) => Promise<OkResult<{ inUse?: boolean }>>;
    hide: (id: number) => Promise<OkResult>;
    restore: (id: number) => Promise<OkResult>;
  };
  tax: {
    listCodes: () => Promise<TaxCode[]>;
    saveCode: (code: Record<string, unknown>) => Promise<OkResult>;
    listScales: () => Promise<TaxScale[]>;
    saveScale: (scale: Record<string, unknown>) => Promise<OkResult>;
    deleteScale: (id: number) => Promise<OkResult>;
  };
  holidays: {
    list: () => Promise<Array<{ date: string; name: string }>>;
    add: (date: string, name: string) => Promise<OkResult>;
    remove: (date: string) => Promise<OkResult>;
  };
  contacts: {
    listPage: (
      businessId: number,
      query?: Record<string, unknown>
    ) => Promise<ListPageResult<Contact> & { summary?: { clients: number; contractors: number; employees: number; doc_alerts: number } }>;
    stats: (businessId: number) => Promise<{
      clients: number;
      contractors: number;
      employees: number;
      alerts: number;
    }>;
    get: (id: number) => Promise<Contact | null>;
    save: (contact: Record<string, unknown>) => Promise<OkResult<{ contact?: Contact }>>;
    folio: (id: number) => Promise<{
      contact: Contact;
      rows: Array<{
        audit_no: string;
        date: string;
        ref: string;
        type: string;
        property: string;
        summary: string;
        debit_cents: number;
        credit_cents: number;
        paid_date: string | null;
        status: 'Pending' | 'Paid' | null;
      }>;
      summary: {
        opening_cents: number;
        money_in_cents: number;
        money_out_cents: number;
        payments_pending_cents: number;
        uncleared_cents: number;
        balance_cents: number;
      };
    } | null>;
    archive: (id: number, archived?: boolean) => Promise<OkResult>;
    deletePermanent: (
      id: number,
      confirmName?: string
    ) => Promise<OkResult<{ needsConfirm?: boolean }>>;
    leaveBalances: (
      id: number
    ) => Promise<Array<{ leave_type_name: string; hours: number }>>;
    addAttachment: (
      id: number,
      fileName: string,
      fileBytes: Uint8Array
    ) => Promise<{ id: number; file_name: string; file_path: string }>;
    listAttachments: (id: number) => Promise<Array<{ id: number; file_name: string }>>;
    openFile: (kind: 'attachment' | 'document', id: number) => Promise<OkResult>;
    nextEmployeeNo: () => Promise<string>;
  };
  properties: {
    list: (businessId: number) => Promise<Property[]>;
    save: (prop: Record<string, unknown>) => Promise<OkResult<{ property?: Property }>>;
    delete: (id: number, businessId: number) => Promise<OkResult>;
  };
  leave: {
    list: (businessId: number) => Promise<LeaveEntry[]>;
    preview: (
      firstDay: string,
      lastDay: string
    ) => Promise<{ working_days: number; hours: number }>;
    record: (entry: Record<string, unknown>) => Promise<
      OkResult<{ entry?: LeaveEntry }> & {
        needs_confirm?: boolean;
        warnings?: string[];
      }
    >;
    cancel: (id: number) => Promise<OkResult>;
  };
  jobs: {
    listPage: (
      businessId: number,
      query?: Record<string, unknown>
    ) => Promise<ListPageResult<Job>>;
    get: (no: number) => Promise<Job | null>;
    create: (job: Record<string, unknown>) => Promise<OkResult<{ job?: Job; warnings?: string[] }>>;
    advance: (
      no: number,
      payload: Record<string, unknown>
    ) => Promise<OkResult<{ job?: Job; warnings?: string[]; createdInvoiceNumber?: string }>>;
    listPresets: (businessId: number) => Promise<unknown[]>;
    savePreset: (
      businessId: number,
      name: string,
      payload: Record<string, unknown>
    ) => Promise<OkResult>;
    deletePreset: (id: number) => Promise<OkResult>;
    update: (
      no: number,
      input: Record<string, unknown>
    ) => Promise<OkResult<{ job?: Job; warnings?: string[] }>>;
    updateQuote: (
      no: number,
      payload: Record<string, unknown>
    ) => Promise<OkResult<{ job?: Job }>>;
    hold: (no: number) => Promise<OkResult<{ job?: Job }>>;
    resume: (no: number) => Promise<OkResult<{ job?: Job }>>;
    cancel: (no: number, reason: string) => Promise<OkResult<{ job?: Job; warning?: string }>>;
    assessDelete: (
      no: number
    ) => Promise<{ can_delete: boolean; links: string[]; message: string | null }>;
    delete: (
      no: number,
      typedJobNo: string
    ) => Promise<OkResult<{ links?: string[]; suggest_cancel?: boolean }>>;
    saveTemplate: (input: Record<string, unknown>) => Promise<OkResult<{ id?: number }>>;
    copyTemplate: (id: number) => Promise<OkResult<{ id?: number }>>;
    archiveTemplate: (id: number) => Promise<OkResult>;
    addPhotos: (
      no: number,
      photos: Array<{ fileName: string; fileBytes: Uint8Array; kind?: string }>
    ) => Promise<OkResult<{ job?: Job }>>;
    openPhoto: (id: number) => Promise<OkResult<{ path?: string }>>;
  };
  tasks: {
    listPage: (
      businessId: number,
      query?: Record<string, unknown>
    ) => Promise<ListPageResult<Task>>;
    save: (task: Record<string, unknown>) => Promise<OkResult<{ task?: Task }>>;
    setStatus: (no: number, status: number) => Promise<OkResult>;
    delete: (no: number) => Promise<OkResult>;
    listPresets: (businessId: number) => Promise<unknown[]>;
    savePreset: (
      businessId: number,
      name: string,
      payload: Record<string, unknown>
    ) => Promise<OkResult>;
    deletePreset: (id: number) => Promise<OkResult>;
    getInspection: (no: number) => Promise<(Task & { snapshot?: unknown; photos?: unknown[] }) | null>;
    saveInspection: (input: Record<string, unknown>) => Promise<OkResult<{ task?: Task }>>;
    updateInspection: (
      no: number,
      input: Record<string, unknown>
    ) => Promise<OkResult<{ task?: Task }>>;
    rescheduleInspection: (
      no: number,
      dueDate: string,
      dueTime: string
    ) => Promise<OkResult<{ task?: Task }>>;
    saveInspectionChecklist: (
      no: number,
      snapshot: Record<string, unknown>
    ) => Promise<OkResult<{ task?: Task }>>;
    completeInspection: (
      no: number,
      snapshot?: Record<string, unknown>,
      options?: { createJobs?: boolean; skipJobsReason?: string }
    ) => Promise<
      OkResult<{
        task?: Task;
        next_task_no?: number;
        needs_job_decision?: boolean;
        failed_without_jobs?: Array<{ id: string; text: string; note: string }>;
      }>
    >;
    cancelInspection: (
      no: number,
      reason: string,
      stopSeries?: boolean
    ) => Promise<OkResult<{ task?: Task; next_task_no?: number }>>;
    addInspectionPhoto: (
      no: number,
      itemId: string,
      fileName: string,
      fileBytes: Uint8Array
    ) => Promise<OkResult<{ photo_id?: number; task?: Task }>>;
    removeInspectionPhoto: (id: number) => Promise<OkResult<{ task?: Task }>>;
    openInspectionPhoto: (id: number) => Promise<OkResult<{ path?: string }>>;
    createJobFromFail: (
      no: number,
      itemId: string
    ) => Promise<OkResult<{ job_no?: number; task?: Task }>>;
    inspectionReportHtml: (no: number) => Promise<string>;
    inspectionChecklistHtml: (no: number) => Promise<string>;
  };
  invoices: {
    listPage: (
      businessId: number,
      query?: Record<string, unknown>
    ) => Promise<ListPageResult<Invoice>>;
    listUnpaid: (businessId: number) => Promise<Invoice[]>;
    listReport: (
      businessId: number,
      query?: Record<string, unknown>
    ) => Promise<{ rows: Invoice[]; count: number; total_cents: number }>;
    stats: (businessId: number) => Promise<{
      overdue: number;
      due: number;
      paid: number;
      draft: number;
      total_due_cents: number;
    }>;
    get: (number: string, businessId?: number) => Promise<Invoice | null>;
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
    }) => Promise<OkResult<{ invoice?: Invoice }>>;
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
    ) => Promise<OkResult<{ invoice?: Invoice }>>;
    previewCategoryNumber: (
      businessId: number,
      chartAccountId: number
    ) => Promise<{
      ok: boolean;
      error?: string;
      number?: string;
      account_number?: number;
      account_name?: string;
    }>;
    markIssued: (
      number: string,
      businessId: number,
      dueDate?: string | null
    ) => Promise<OkResult>;
    receivePayment: (
      number: string,
      businessId: number,
      paidDate?: string,
      amountCents?: number | null
    ) => Promise<OkResult>;
  };
  repeating: {
    list: (businessId: number) => Promise<
      Array<{
        id: number;
        business_id: number;
        client_id: number;
        client_name?: string;
        description: string;
        amount_cents: number;
        next_date: string;
        every: 'Weekly' | 'Monthly';
        active: number;
      }>
    >;
    save: (input: Record<string, unknown>) => Promise<OkResult>;
    setActive: (id: number, active: boolean) => Promise<OkResult>;
    delete: (id: number) => Promise<OkResult>;
    generateDue: (
      businessId: number
    ) => Promise<{ ok: boolean; created: number; error?: string }>;
  };
  bills: {
    listPage: (
      businessId: number,
      query?: Record<string, unknown>
    ) => Promise<ListPageResult<Bill>>;
    stats: (businessId: number) => Promise<{
      overdue: number;
      due: number;
      paid: number;
      total_due_cents: number;
    }>;
    get: (no: number) => Promise<Bill | null>;
    openAttachment: (no: number) => Promise<OkResult>;
    create: (bill: Record<string, unknown>) => Promise<OkResult<{ bill?: Bill }>>;
    pay: (nos: number[]) => Promise<OkResult<{ count?: number }>>;
    delete: (no: number) => Promise<OkResult>;
    locate: (no: number) => Promise<
      OkResult<{ bill_no?: number; tab?: 'Due' | 'Paid'; page?: number }>
    >;
  };
  transactions: {
    listPage: (
      businessId: number,
      query?: Record<string, unknown>
    ) => Promise<ListPageResult<Transaction>>;
    listReport: (
      businessId: number,
      query?: Record<string, unknown>
    ) => Promise<{
      rows: Transaction[];
      in_cents: number;
      out_cents: number;
      net_cents: number;
    }>;
    stats: (
      businessId: number,
      query?: Record<string, unknown>
    ) => Promise<{ in_cents: number; out_cents: number }>;
    addReceipt: (invoiceNumber: string, businessId: number) => Promise<OkResult>;
    addPayment: (billNo: number) => Promise<OkResult>;
    getForReverse: (
      businessId: number,
      auditNo: number
    ) => Promise<
      OkResult<{
        transaction?: Transaction & { invoice_number: string | null; voided_at: string | null };
      }>
    >;
    reverse: (auditNo: number) => Promise<OkResult>;
    parseBankCsv: (businessId: number, csvText: string) => Promise<unknown>;
  };
  payroll: {
    defaultPeriod: (businessId: number) => Promise<{
      period_start: string;
      period_end: string;
      date_paid: string;
      closed: boolean;
      payroll_configured: boolean;
    }>;
    suggestPeriod: (employeeId: number) => Promise<{
      period_start: string;
      period_end: string;
      date_paid: string;
      suggested_length_days: number;
    }>;
    calculateRun: (businessId: number) => Promise<{
      period: {
        period_start: string;
        period_end: string;
        date_paid: string;
        closed: boolean;
      };
      rows: Array<{
        employee_id: number;
        employee_name: string;
        employee_no: string;
        hours_label: string;
        gross_cents: number;
        tax_cents: number;
        tax_method: string;
        super_cents: number;
        net_cents: number;
        payslip: Payslip;
      }>;
      totals: {
        gross_cents: number;
        tax_cents: number;
        super_cents: number;
        net_cents: number;
        any_fallback: boolean;
        fallback_count: number;
      };
    }>;
    previewPayslip: (
      employeeId: number,
      options: Record<string, unknown>
    ) => Promise<
      { ok: true; payslip: Payslip; warnings: string[] } | { ok: false; errors: string[] }
    >;
    prefillHours: (
      employeeId: number,
      periodStart: string,
      periodEnd: string
    ) => Promise<{
      hours_by_pay_item_id: Record<number, number>;
      warnings: string[];
      roster_days: Array<{
        date: string;
        hours: number;
        cycle_week: 1 | 2;
        weekday: string;
        is_public_holiday: boolean;
      }>;
    }>;
    generatePayslip: (
      employeeId: number,
      options: Record<string, unknown>
    ) => Promise<OkResult<{ payslip?: Payslip; errors?: string[] }>>;
    listPayslipsPage: (
      businessId: number,
      query?: Record<string, unknown>
    ) => Promise<ListPageResult<Payslip>>;
    getPayslip: (id: number) => Promise<Payslip | null>;
    deletePayslip: (id: number) => Promise<OkResult>;
    replacePayslip: (
      id: number,
      options: Record<string, unknown>
    ) => Promise<OkResult<{ payslip?: Payslip; errors?: string[] }>>;
    adminSnapshot: () => Promise<Record<string, unknown>>;
    saveSettings: (partial: Record<string, unknown>) => Promise<OkResult>;
  };
  workPattern: {
    list: (contactId: number) => Promise<unknown[]>;
    save: (contactId: number, input: Record<string, unknown>) => Promise<OkResult>;
    delete: (id: number) => Promise<OkResult>;
    listRates: (contactId: number) => Promise<unknown[]>;
    saveRate: (contactId: number, input: Record<string, unknown>) => Promise<OkResult>;
  };
  payrollLists: {
    save: (item: Record<string, unknown>) => Promise<OkResult<{ item?: ListItem }>>;
    remove: (id: number) => Promise<OkResult<{ inUse?: boolean }>>;
    hide: (id: number) => Promise<OkResult>;
    restore: (id: number) => Promise<OkResult>;
  };
  search: {
    query: (
      businessId: number,
      q: string,
      limit?: number
    ) => Promise<{
      rows: Array<{
        entity_type: 'contact' | 'job' | 'invoice' | 'bill';
        entity_id: number;
        business_id: number;
        label: string;
      }>;
      nextCursor: string | null;
    }>;
  };
  reports: {
    dashboard: (businessId: number) => Promise<any>;
    run: (
      reportKey: string,
      businessId: number,
      filters?: Record<string, unknown>
    ) => Promise<{
      key: string;
      title: string;
      columns: string[];
      rows: Array<{ cells: Array<string | number> }>;
      nextCursor?: string | null;
      totals?: Record<string, number | string>;
      totalRowCount?: number;
    }>;
    exportCsv: (
      reportKey: string,
      businessId: number,
      filters?: Record<string, unknown>
    ) => Promise<string>;
    history: (
      businessId: number,
      filters?: Record<string, unknown>
    ) => Promise<{
      rows: Array<{
        kind: 'job' | 'inspection';
        no: number;
        date: string;
        summary: string;
        property_id: number | null;
        property_address: string;
        person_id: number | null;
        person_name: string;
        status: number;
        status_label: string;
      }>;
      total: number;
      page: number;
    }>;
    historyCsv: (businessId: number, filters?: Record<string, unknown>) => Promise<string>;
    historyHtml: (
      businessId: number,
      filters?: Record<string, unknown>,
      title?: string
    ) => Promise<string>;
    listSaved: () => Promise<unknown[]>;
    saveCustom: (name: string, def: Record<string, unknown>) => Promise<OkResult>;
    runCustom: (
      def: Record<string, unknown>,
      businessId: number
    ) => Promise<{
      title: string;
      columns: string[];
      rows: Array<{ cells: Array<string | number> }>;
    }>;
  };
  notifications: {
    list: (
      businessId: number
    ) => Promise<
      NotificationItem[] | { items: NotificationItem[]; otherBusinessesCount: number }
    >;
    dismiss: (key: string, businessId: number) => Promise<OkResult>;
    dismissAll: (businessId: number) => Promise<OkResult>;
  };
  backup: {
    status: () => Promise<BackupStatus>;
    runNow: () => Promise<OkResult>;
    saveSettings: (s: Record<string, unknown>) => Promise<OkResult>;
    history: () => Promise<BackupRow[]>;
    restore: (filePath: string) => Promise<OkResult>;
    pickFolder: () => Promise<string | null>;
    pickZip: () => Promise<string | null>;
    openDriveLink: (url: string) => Promise<OkResult>;
    saveDriveCredentials: (
      clientId: string,
      clientSecret?: string
    ) => Promise<BackupStatus>;
    connectDrive: (clientId: string, clientSecret?: string) => Promise<BackupStatus>;
    disconnectDrive: () => Promise<BackupStatus>;
    openDriveFolder: () => Promise<OkResult>;
  };
  documents: {
    render: (
      kind: 'invoice' | 'bill' | 'payslip' | 'contact',
      id: string | number,
      businessId: number,
      templateId?: number
    ) => Promise<string>;
    renderPayslipObj: (payslip: Payslip, templateName?: string) => Promise<string>;
    print: (html: string) => Promise<OkResult>;
    savePdf: (
      html: string,
      suggestedName: string,
      options?: { landscape?: boolean; pageNumbers?: boolean }
    ) => Promise<OkResult<{ canceled?: boolean }>>;
  };
  templates: {
    list: (businessId: number) => Promise<TemplateRecord[]>;
    upload: (
      businessId: number,
      kind: 'invoice' | 'bill' | 'payslip',
      fileName: string,
      fileBytes: Uint8Array,
      customName?: string
    ) => Promise<OkResult>;
    remove: (id: number) => Promise<OkResult>;
    setNextInvoiceNo: (businessId: number, nextNo: number) => Promise<OkResult>;
  };
  portfolio: {
    listFees: (businessId: number) => Promise<Fee[]>;
    saveFee: (fee: Record<string, unknown>) => Promise<OkResult>;
    removeFee: (id: number, businessId: number) => Promise<OkResult>;
    listAccounts: (businessId: number) => Promise<ChartAccount[]>;
    saveAccount: (acc: Record<string, unknown>) => Promise<OkResult>;
    removeAccounts: (ids: number[], businessId: number) => Promise<OkResult>;
  };
  audit: {
    listPage: (
      query?: Record<string, unknown>
    ) => Promise<ListPageResult<AuditEntry>>;
    exportCsv: (query?: Record<string, unknown>) => Promise<string>;
  };
  app: {
    reloadMain: () => Promise<{ ok: boolean; error?: string }>;
  };
}

declare global {
  interface Window {
    api: WindowApi;
  }
}

export {};

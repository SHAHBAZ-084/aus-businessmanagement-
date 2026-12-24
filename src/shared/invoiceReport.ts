import { formatDateAU, formatDueDate, formatMoney, getTodayISO, isOverdueDueDate } from './calc';
import {
  buildListReportCsv,
  buildListReportHtml,
  escapeReportHtml,
  reportDollars,
} from './listReport';
import type { PrintBranch } from './printLayout';

export type InvoiceReportRow = {
  number: string;
  client_name?: string | null;
  property_address?: string | null;
  reference?: string | null;
  issue_date: string;
  due_date: string;
  paid_date: string | null;
  is_draft: number;
  total_cents: number;
  amount_paid_cents?: number | null;
};

const REPORT_HEADERS = [
  'Invoice #',
  'Client',
  'Property',
  'Ref',
  'Issue date',
  'Due date',
  'Paid date',
  'Status',
  'Amount',
  'Balance',
] as const;

function reportBalanceCents(row: InvoiceReportRow): number {
  if (row.is_draft) return row.total_cents || 0;
  return Math.max(0, (row.total_cents || 0) - (row.amount_paid_cents || 0));
}

export function invoiceReportStatus(inv: InvoiceReportRow, today = getTodayISO()): string {
  if (inv.is_draft) return 'Draft';
  if (reportBalanceCents(inv) <= 0 && (inv.total_cents || 0) > 0) return 'Paid';
  if ((inv.amount_paid_cents || 0) > 0) return 'Partially paid';
  return isOverdueDueDate(inv.due_date, today) ? 'Overdue' : 'Due';
}

export function invoiceReportTotals(rows: InvoiceReportRow[]): {
  count: number;
  total_cents: number;
} {
  return {
    count: rows.length,
    total_cents: rows.reduce((sum, row) => sum + reportBalanceCents(row), 0),
  };
}

export function buildInvoiceReportCsv(
  rows: InvoiceReportRow[],
  totals = invoiceReportTotals(rows)
): string {
  return buildListReportCsv(
    [...REPORT_HEADERS],
    rows.map((row) => [
      row.number,
      row.client_name || '',
      row.property_address || '',
      row.reference || '',
      formatDateAU(row.issue_date),
      formatDueDate(row.due_date),
      row.paid_date ? formatDateAU(row.paid_date) : '',
      invoiceReportStatus(row),
      reportDollars(row.total_cents),
      reportDollars(reportBalanceCents(row)),
    ]),
    [
      ['Invoices', '', '', '', '', '', '', String(totals.count), '', ''],
      ['Total', '', '', '', '', '', '', '', '', reportDollars(totals.total_cents)],
    ]
  );
}

export function buildInvoiceReportHtml(input: {
  businessName: string;
  periodLabel: string;
  generatedDate?: string;
  rows: InvoiceReportRow[];
  totals?: { count: number; total_cents: number };
  branch?: PrintBranch;
}): string {
  const totals = input.totals || invoiceReportTotals(input.rows);
  return buildListReportHtml({
    businessName: input.businessName,
    branch: input.branch,
    fallbackTitle: 'Invoices',
    periodLabel: input.periodLabel,
    generatedDate: input.generatedDate,
    headers: REPORT_HEADERS.map((label) => ({
      label,
      numeric: label === 'Amount' || label === 'Balance',
    })),
    colWidths: ['10%', '13%', '14%', '9%', '9%', '9%', '9%', '9%', '9%', '9%'],
    rows: input.rows.map((row) => [
      escapeReportHtml(row.number),
      escapeReportHtml(row.client_name || ''),
      escapeReportHtml(row.property_address || ''),
      escapeReportHtml(row.reference || ''),
      escapeReportHtml(formatDateAU(row.issue_date)),
      escapeReportHtml(formatDueDate(row.due_date)),
      escapeReportHtml(row.paid_date ? formatDateAU(row.paid_date) : ''),
      escapeReportHtml(invoiceReportStatus(row)),
      escapeReportHtml(formatMoney(row.total_cents)),
      escapeReportHtml(formatMoney(reportBalanceCents(row))),
    ]),
    emptyLabel: 'No invoices',
    footerRows: [
      { label: `Invoices: ${totals.count}`, values: [''] },
      { label: 'Total', values: [escapeReportHtml(formatMoney(totals.total_cents))] },
    ],
  });
}

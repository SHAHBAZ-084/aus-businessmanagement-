import { formatDateAU, formatMoney, getTodayISO } from './calc';
import {
  buildListReportCsv,
  buildListReportHtml,
  escapeReportHtml,
  reportDollars,
} from './listReport';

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
] as const;

export function invoiceReportStatus(inv: InvoiceReportRow, today = getTodayISO()): string {
  if (inv.paid_date) return 'Paid';
  if (inv.is_draft) return 'Draft';
  return inv.due_date < today ? 'Overdue' : 'Due';
}

export function invoiceReportTotals(rows: InvoiceReportRow[]): {
  count: number;
  total_cents: number;
} {
  return {
    count: rows.length,
    total_cents: rows.reduce((sum, row) => sum + (row.total_cents || 0), 0),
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
      formatDateAU(row.due_date),
      row.paid_date ? formatDateAU(row.paid_date) : '',
      invoiceReportStatus(row),
      reportDollars(row.total_cents),
    ]),
    [
      ['Invoices', '', '', '', '', '', '', String(totals.count), ''],
      ['Total', '', '', '', '', '', '', '', reportDollars(totals.total_cents)],
    ]
  );
}

export function buildInvoiceReportHtml(input: {
  businessName: string;
  periodLabel: string;
  generatedDate?: string;
  rows: InvoiceReportRow[];
  totals?: { count: number; total_cents: number };
}): string {
  const totals = input.totals || invoiceReportTotals(input.rows);
  return buildListReportHtml({
    businessName: input.businessName,
    fallbackTitle: 'Invoices',
    periodLabel: input.periodLabel,
    generatedDate: input.generatedDate,
    headers: REPORT_HEADERS.map((label) => ({ label, numeric: label === 'Amount' })),
    colWidths: ['11%', '14%', '16%', '10%', '10%', '10%', '10%', '9%', '10%'],
    rows: input.rows.map((row) => [
      escapeReportHtml(row.number),
      escapeReportHtml(row.client_name || ''),
      escapeReportHtml(row.property_address || ''),
      escapeReportHtml(row.reference || ''),
      escapeReportHtml(formatDateAU(row.issue_date)),
      escapeReportHtml(formatDateAU(row.due_date)),
      escapeReportHtml(row.paid_date ? formatDateAU(row.paid_date) : ''),
      escapeReportHtml(invoiceReportStatus(row)),
      escapeReportHtml(formatMoney(row.total_cents)),
    ]),
    emptyLabel: 'No invoices',
    footerRows: [
      { label: `Invoices: ${totals.count}`, values: [''] },
      { label: 'Total', values: [escapeReportHtml(formatMoney(totals.total_cents))] },
    ],
  });
}

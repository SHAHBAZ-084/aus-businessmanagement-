import { formatDateAU, formatMoney } from './calc';
import {
  buildListReportCsv,
  buildListReportHtml,
  escapeReportHtml,
  reportDollars,
} from './listReport';
import type { PrintBranch } from './printLayout';

export type TransactionReportRow = {
  audit_no: number;
  date: string;
  ref: string;
  type: string;
  property_address?: string | null;
  summary: string;
  amount_cents: number;
};

export type TransactionReportTotals = {
  in_cents: number;
  out_cents: number;
  net_cents: number;
};

const REPORT_HEADERS = [
  'Audit #',
  'Date',
  'Ref',
  'Type',
  'Property',
  'Summary',
  'Money in',
  'Money out',
] as const;

function moneyInCents(row: TransactionReportRow): number {
  return row.type === 'Receipt' ? row.amount_cents : 0;
}

function moneyOutCents(row: TransactionReportRow): number {
  return row.type === 'Payment' ? row.amount_cents : 0;
}

export function transactionReportTotals(rows: TransactionReportRow[]): TransactionReportTotals {
  let in_cents = 0;
  let out_cents = 0;
  for (const row of rows) {
    in_cents += moneyInCents(row);
    out_cents += moneyOutCents(row);
  }
  return { in_cents, out_cents, net_cents: in_cents - out_cents };
}

export function buildTransactionReportCsv(
  rows: TransactionReportRow[],
  totals: TransactionReportTotals = transactionReportTotals(rows)
): string {
  return buildListReportCsv(
    [...REPORT_HEADERS],
    rows.map((row) => [
      row.audit_no,
      formatDateAU(row.date),
      row.ref || '',
      row.type,
      row.property_address || '',
      row.summary || '',
      moneyInCents(row) ? reportDollars(moneyInCents(row)) : '',
      moneyOutCents(row) ? reportDollars(moneyOutCents(row)) : '',
    ]),
    [
      ['Totals', '', '', '', '', '', reportDollars(totals.in_cents), reportDollars(totals.out_cents)],
      ['Net', '', '', '', '', '', reportDollars(totals.net_cents), ''],
    ]
  );
}

export function buildTransactionReportHtml(input: {
  businessName: string;
  periodLabel: string;
  generatedDate?: string;
  rows: TransactionReportRow[];
  totals?: TransactionReportTotals;
  branch?: PrintBranch;
}): string {
  const totals = input.totals || transactionReportTotals(input.rows);
  return buildListReportHtml({
    businessName: input.businessName,
    branch: input.branch,
    fallbackTitle: 'Transactions',
    periodLabel: input.periodLabel,
    generatedDate: input.generatedDate,
    headers: REPORT_HEADERS.map((label) => ({
      label,
      numeric: label === 'Money in' || label === 'Money out',
    })),
    colWidths: ['8%', '10%', '10%', '9%', '20%', '23%', '10%', '10%'],
    rows: input.rows.map((row) => {
      const inn = moneyInCents(row);
      const out = moneyOutCents(row);
      return [
        escapeReportHtml(String(row.audit_no)),
        escapeReportHtml(formatDateAU(row.date)),
        escapeReportHtml(row.ref || ''),
        escapeReportHtml(row.type),
        escapeReportHtml(row.property_address || ''),
        escapeReportHtml(row.summary || ''),
        inn ? escapeReportHtml(formatMoney(inn)) : '',
        out ? escapeReportHtml(formatMoney(out)) : '',
      ];
    }),
    emptyLabel: 'No transactions',
    footerRows: [
      {
        label: 'Totals',
        values: [
          escapeReportHtml(formatMoney(totals.in_cents)),
          escapeReportHtml(formatMoney(totals.out_cents)),
        ],
      },
      {
        label: 'Net',
        values: [escapeReportHtml(formatMoney(totals.net_cents)), ''],
      },
    ],
  });
}

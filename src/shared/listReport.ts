import { escapeCsvCell } from './csv';
import { buildReportTableHtml, type PrintBranch } from './printLayout';

export function escapeReportHtml(value: string): string {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function reportDollars(cents: number): number {
  return Math.round(cents) / 100;
}

export function buildListReportCsv(
  headers: string[],
  rows: Array<Array<string | number>>,
  footerRows: Array<Array<string | number>>
): string {
  const lines = [
    headers.map((h) => escapeCsvCell(h)).join(','),
    ...rows.map((row) => row.map((cell) => escapeCsvCell(cell)).join(',')),
    ...footerRows.map((row) => row.map((cell) => escapeCsvCell(cell)).join(',')),
  ];
  return `\uFEFF${lines.join('\r\n')}`;
}

export function buildListReportHtml(input: {
  businessName: string;
  fallbackTitle: string;
  periodLabel: string;
  generatedDate?: string;
  headers: Array<{ label: string; numeric?: boolean }>;
  colWidths: string[];
  rows: string[][];
  emptyLabel: string;
  footerRows: Array<{ label: string; values: string[] }>;
  branch?: PrintBranch;
}): string {
  return buildReportTableHtml({
    branch: input.branch || { name: input.businessName },
    title: input.fallbackTitle,
    periodLabel: input.periodLabel,
    generatedDate: input.generatedDate,
    headers: input.headers,
    rows: input.rows,
    emptyLabel: input.emptyLabel,
    footerRows: input.footerRows,
  });
}

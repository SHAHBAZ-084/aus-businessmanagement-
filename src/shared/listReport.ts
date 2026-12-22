import { formatDateAU, getTodayISO } from './calc';
import { escapeCsvCell } from './csv';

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
}): string {
  const generated = formatDateAU(input.generatedDate || getTodayISO());
  const colCount = input.headers.length;
  const body = input.rows
    .map(
      (row) => `<tr>${row
        .map((cell, i) => `<td${input.headers[i]?.numeric ? ' class="num"' : ''}>${cell}</td>`)
        .join('')}</tr>`
    )
    .join('');
  const footer = input.footerRows
    .map((row) => {
      const valueCells = row.values
        .map((value) => `<td class="num">${value}</td>`)
        .join('');
      const span = Math.max(1, colCount - row.values.length);
      return `<tr><td colspan="${span}">${escapeReportHtml(row.label)}</td>${valueCells}</tr>`;
    })
    .join('');

  return `<div class="tx-report">
    <style>
      .tx-report { font-family: "Segoe UI", Arial, sans-serif; color: #111; font-size: 11px; }
      .tx-report h1 { font-size: 18px; margin: 0 0 4px; }
      .tx-report .meta { margin: 0 0 12px; color: #333; }
      .tx-report table { width: 100%; border-collapse: collapse; table-layout: fixed; }
      .tx-report thead { display: table-header-group; }
      .tx-report th, .tx-report td {
        border: 1px solid #bbb;
        padding: 4px 5px;
        text-align: left;
        vertical-align: top;
        white-space: normal;
        overflow-wrap: anywhere;
        word-break: break-word;
      }
      .tx-report th { background: #f2f2f2; font-weight: 700; }
      .tx-report td.num, .tx-report th.num { text-align: right; }
      .tx-report tfoot td { font-weight: 700; background: #f7f7f7; }
      .tx-report tr { break-inside: avoid; page-break-inside: avoid; }
    </style>
    <h1>${escapeReportHtml(input.businessName || input.fallbackTitle)}</h1>
    <p class="meta">Period: ${escapeReportHtml(input.periodLabel)}<br>Generated: ${escapeReportHtml(generated)}</p>
    <table>
      <colgroup>
        ${input.colWidths.map((w) => `<col style="width:${w}">`).join('')}
      </colgroup>
      <thead>
        <tr>
          ${input.headers
            .map((h) => `<th${h.numeric ? ' class="num"' : ''}>${escapeReportHtml(h.label)}</th>`)
            .join('')}
        </tr>
      </thead>
      <tbody>
        ${body || `<tr><td colspan="${colCount}">${escapeReportHtml(input.emptyLabel)}</td></tr>`}
      </tbody>
      <tfoot>
        ${footer}
      </tfoot>
    </table>
  </div>`;
}

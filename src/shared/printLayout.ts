import { formatDateAU, getTodayISO } from './calc';

export type PrintBranch = {
  name?: string | null;
  abn?: string | null;
  address?: string | null;
  phone?: string | null;
  email?: string | null;
  logo_data_url?: string | null;
};

export function escapePrintHtml(value: string): string {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function detailLine(label: string, value: string | null | undefined): string {
  const text = String(value || '').trim();
  if (!text) return '';
  return `<div>${escapePrintHtml(label)}: ${escapePrintHtml(text)}</div>`;
}

/** Logo when present; otherwise the branch name, neatly. */
export function renderBranchMark(branch: PrintBranch, heightPx = 72): string {
  const name = String(branch.name || '').trim() || 'Business';
  if (branch.logo_data_url) {
    return `<img class="doc-logo" src="${branch.logo_data_url}" alt="${escapePrintHtml(name)}" style="height:${heightPx}px;max-width:${heightPx * 4}px;object-fit:contain">`;
  }
  return `<div class="doc-branch-name">${escapePrintHtml(name)}</div>`;
}

export function renderDocumentHeader(input: {
  branch: PrintBranch;
  title: string;
  detail?: string;
  generatedDate?: string;
}): string {
  const branch = input.branch || {};
  const name = String(branch.name || '').trim();
  const generated = formatDateAU(input.generatedDate || getTodayISO());
  const hasLogo = Boolean(branch.logo_data_url);
  const details = [
    hasLogo && name ? `<div class="doc-branch-name">${escapePrintHtml(name)}</div>` : '',
    detailLine('ABN', branch.abn),
    branch.address ? `<div>${escapePrintHtml(branch.address)}</div>` : '',
    detailLine('Phone', branch.phone),
    detailLine('Email', branch.email),
  ]
    .filter(Boolean)
    .join('');

  return `<header class="doc-head">
    <div class="doc-brand">
      ${renderBranchMark(branch)}
      ${details}
    </div>
    <div class="doc-meta">
      <div class="doc-title">${escapePrintHtml(input.title)}</div>
      ${input.detail ? `<div class="doc-detail">${escapePrintHtml(input.detail)}</div>` : ''}
      <div class="doc-generated">Generated ${escapePrintHtml(generated)}</div>
    </div>
  </header>`;
}

export const PRINT_LAYOUT_CSS = `
  @page { size: A4; margin: 14mm 12mm 16mm; }
  body { margin: 0; font-family: "Segoe UI", Arial, sans-serif; color: #111; background: #fff; }
  .pp, .tx-report { background: #fff; color: #111; }
  .doc-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 18px; margin: 0 0 16px; padding: 0 0 10px; border-bottom: 2px solid #222; page-break-inside: avoid; }
  .doc-brand { flex: 1 1 auto; min-width: 0; font-size: 12px; line-height: 1.35; }
  .doc-logo { display: block; height: 72px; max-width: 240px; width: auto; object-fit: contain; margin: 0 0 6px; }
  .doc-branch-name { font-size: 18px; font-weight: 800; margin: 0 0 4px; }
  .doc-meta { flex: 0 1 46%; text-align: right; }
  .doc-title { font-size: 20px; font-weight: 800; margin: 0 0 4px; }
  .doc-detail, .doc-generated { font-size: 12px; margin: 2px 0; }
  table { width: 100%; border-collapse: collapse; }
  thead { display: table-header-group; }
  tfoot { display: table-footer-group; }
  tr, img, .doc-head { break-inside: avoid; page-break-inside: avoid; }
  th, td { text-align: left; vertical-align: top; overflow-wrap: anywhere; word-break: break-word; }
  th.r, td.r, th.num, td.num, .r, .num { text-align: right; }
  tfoot td, .tot, .tot-table b, b.total { font-weight: 700; }
  .tx-report table { table-layout: fixed; font-size: 11px; }
  .tx-report th, .tx-report td { border: 1px solid #bbb; padding: 4px 5px; }
  .tx-report th { background: #f2f2f2; font-weight: 700; }
  .tx-report tfoot td { background: #f7f7f7; }
`;

export function buildReportTableHtml(input: {
  branch: PrintBranch;
  title: string;
  periodLabel?: string;
  generatedDate?: string;
  headers: Array<{ label: string; numeric?: boolean }>;
  rows: string[][];
  emptyLabel: string;
  footerRows?: Array<{ label: string; values: string[] }>;
}): string {
  const colCount = input.headers.length;
  const body = input.rows
    .map(
      (row) =>
        `<tr>${row
          .map((cell, i) => `<td${input.headers[i]?.numeric ? ' class="num"' : ''}>${cell}</td>`)
          .join('')}</tr>`
    )
    .join('');
  const footer = (input.footerRows || [])
    .map((row) => {
      const valueCells = row.values.map((value) => `<td class="num">${value}</td>`).join('');
      const span = Math.max(1, colCount - row.values.length);
      return `<tr><td colspan="${span}"><b>${escapePrintHtml(row.label)}</b></td>${valueCells}</tr>`;
    })
    .join('');

  return `<div class="pp tx-report">
    ${renderDocumentHeader({
      branch: input.branch,
      title: input.title,
      detail: input.periodLabel,
      generatedDate: input.generatedDate,
    })}
    <table>
      <thead>
        <tr>
          ${input.headers
            .map((h) => `<th${h.numeric ? ' class="num"' : ''}>${escapePrintHtml(h.label)}</th>`)
            .join('')}
        </tr>
      </thead>
      <tbody>
        ${body || `<tr><td colspan="${colCount}">${escapePrintHtml(input.emptyLabel)}</td></tr>`}
      </tbody>
      ${footer ? `<tfoot>${footer}</tfoot>` : ''}
    </table>
  </div>`;
}

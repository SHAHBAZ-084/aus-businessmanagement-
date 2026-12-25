import fs from 'fs';
import path from 'path';
import { BrowserWindow, dialog } from 'electron';
import Database from 'better-sqlite3';
import { getDb, getSubFilesDir } from '../db';
import { Business, Contact, Invoice, Payslip } from '../../shared/types';
// Invoice used when overlaying snapshot party/property onto the live row
import { formatDateAU, formatDueDate, formatMoney, getTodayISO } from '../../shared/calc';
import { PRINT_LAYOUT_CSS, renderDocumentHeader } from '../../shared/printLayout';
import { getBusiness } from './businesses';
import { getAllSettings } from './settings';
import { getInvoiceByNumber, getBill } from './accounts';
import { invoiceBalanceCents, invoiceIsPartiallyPaid, invoicePaidCents } from '../../shared/invoicePay';
import {
  invoiceAddressLines,
  invoiceContactMode,
  invoiceMobileLine,
  invoicePropertyLines,
  invoiceRecipientName,
  invoiceShowOn,
} from '../../shared/invoiceTo';
import { getPayslip } from './payroll';
import { getContact } from './contacts';
import { getInspection, resizeInspectionPhoto } from './inspections';
import { INSPECTION_REPEAT_LABELS, isInspectionRepeat } from '../../shared/inspections';

function escapeHtml(s: string): string {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function invoiceToHtml(inv: Invoice): string {
  const lines = ['To'];
  const name = invoiceRecipientName({
    contactMode: inv.contact_mode,
    firstName: inv.client_first_name,
    lastName: inv.client_last_name,
    company: inv.client_company,
  });
  if (name) lines.push(`<b>${escapeHtml(name)}</b>`);
  if (invoiceShowOn(inv.show_client_address)) {
    for (const line of invoiceAddressLines(inv.billing_address)) {
      lines.push(escapeHtml(line));
    }
  }
  const mobile = invoiceMobileLine(inv.client_mobile, inv.show_mobile);
  if (mobile) lines.push(escapeHtml(mobile));
  for (const line of invoicePropertyLines({
    propertyId: inv.property_id,
    buildingName: inv.property_building,
    address: inv.property_address,
    showBuilding: inv.show_building_name,
    showAddress: inv.show_property_address,
  })) {
    lines.push(escapeHtml(line));
  }
  return lines.join('<br>');
}

/** Unit price on tax invoices is always exclusive of GST. */
function unitPriceExTaxCents(l: {
  quantity: number;
  unit_price_cents: number;
  net_cents: number;
}): number {
  const qty = Number(l.quantity) || 0;
  if (qty > 0) return Math.round(Number(l.net_cents) / qty);
  return Number(l.unit_price_cents) || 0;
}

function renderLogoHtml(biz: Business, heightPx: number): string {
  if (biz.logo_data_url) {
    return `<img src="${biz.logo_data_url}" alt="${escapeHtml(biz.name)}" style="height:${heightPx}px;max-width:${heightPx * 4}px;object-fit:contain">`;
  }
  const initials =
    biz.name.length <= 4
      ? biz.name
      : biz.name
          .split(/\s+/)
          .filter(Boolean)
          .map((w) => w[0])
          .join('')
          .slice(0, 4)
          .toUpperCase();
  return `<span style="display:inline-block;font-weight:800;letter-spacing:2px;color:#1f7f6e;border:3px solid #1f7f6e;border-radius:6px;padding:0 10px;line-height:1.25;font-size:${Math.round(heightPx * 0.6)}px">${escapeHtml(initials || 'BIZ')}</span>`;
}

function applyTemplatePlaceholders(
  rawHtml: string,
  scalars: Record<string, string>,
  loops: Record<string, Array<Record<string, string>>>
): string {
  let out = rawHtml;
  for (const [loopName, items] of Object.entries(loops)) {
    const re = new RegExp(`\\{\\{#${loopName}\\}\\}([\\s\\S]*?)\\{\\{\\/${loopName}\\}\\}`, 'g');
    out = out.replace(re, (_m, inner: string) =>
      items
        .map((item) => {
          let row = inner;
          for (const [k, v] of Object.entries(item)) {
            row = row.split(`{{${k}}}`).join(escapeHtml(v));
          }
          return row;
        })
        .join('')
    );
  }
  for (const [k, v] of Object.entries(scalars)) {
    if (k === 'business.logo') {
      out = out.split(`{{${k}}}`).join(v);
    } else {
      out = out.split(`{{${k}}}`).join(escapeHtml(v));
    }
  }
  return out;
}

function businessFromSnapshot(snap: {
  business: Record<string, unknown>;
}): Business {
  const b = snap.business;
  const logoPath = (b.logo_snapshot_path as string) || (b.logo_path as string) || null;
  let logo_data_url: string | null = null;
  if (logoPath && fs.existsSync(logoPath)) {
    const buf = fs.readFileSync(logoPath);
    const ext = path.extname(logoPath).toLowerCase();
    const mime = ext === '.png' ? 'image/png' : ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : 'image/png';
    logo_data_url = `data:${mime};base64,${buf.toString('base64')}`;
  }
  return {
    id: 0,
    name: String(b.name || ''),
    legal_name: String(b.legal_name || ''),
    abn: String(b.abn || ''),
    address: String(b.address || ''),
    phone: String(b.phone || ''),
    email: String(b.email || ''),
    licence_no: '',
    bank_account_name: String(b.bank_account_name || ''),
    bank_name: String(b.bank_name || ''),
    bsb: String(b.bsb || ''),
    account_no: String(b.account_no || ''),
    eft_enabled: 1,
    logo_path: logoPath,
    logo_data_url,
    color_name: 'Blue',
    next_invoice_no: 1,
    sort: 0,
  };
}

export function renderInvoiceHtml(
  invoiceNumber: string,
  businessId: number,
  templateId?: number,
  db: Database.Database = getDb()
): string {
  const inv = getInvoiceByNumber(invoiceNumber, businessId, db);
  if (!inv) return '<div class="pp"><p>Invoice not found.</p></div>';
  const snapRow = db
    .prepare('SELECT doc_snapshot_json, is_draft FROM invoices WHERE id = ?')
    .get(inv.id) as { doc_snapshot_json: string | null; is_draft: number } | undefined;
  const useSnap = snapRow && !snapRow.is_draft && snapRow.doc_snapshot_json;
  const snap = useSnap ? (JSON.parse(snapRow!.doc_snapshot_json!) as {
    business: Record<string, unknown>;
    settings: Record<string, unknown>;
    party: Record<string, string | null>;
    property: { address: string | null; building_name: string | null };
    gst_text: string;
  }) : null;
  const biz = snap ? businessFromSnapshot(snap) : getBusiness(inv.business_id, db)!;
  const settings = snap
    ? {
        ...getAllSettings(db),
        payment_instructions: String(snap.settings.payment_instructions || ''),
        show_gst_on_docs: Boolean(snap.settings.show_gst_on_docs),
        show_job_no_on_invoices: Boolean(snap.settings.show_job_no_on_invoices),
        gst_pct: Number(snap.settings.gst_pct) || 10,
      }
    : getAllSettings(db);
  if (snap) {
    (inv as Invoice & { client_name?: string }).client_name = snap.party.name || inv.client_name;
    if (snap.party.first_name != null) inv.client_first_name = String(snap.party.first_name || '');
    if (snap.party.last_name != null) inv.client_last_name = String(snap.party.last_name || '');
    if (snap.party.company != null) inv.client_company = String(snap.party.company || '');
    if (snap.party.billing_address != null) inv.billing_address = String(snap.party.billing_address || '');
    if (snap.party.mobile != null) inv.client_mobile = String(snap.party.mobile || '');
    if (snap.party.contact_mode) inv.contact_mode = invoiceContactMode(snap.party.contact_mode);
    if (snap.property.address) {
      (inv as Invoice & { property_address?: string }).property_address = snap.property.address;
    }
    if (snap.property.building_name != null) {
      inv.property_building = snap.property.building_name || '';
    }
  }
  const lines = inv.lines || [];
  const isTaxIncluded = inv.price_mode === 'inclusive';
  const hasGstFreeLine = lines.some((l) => l.rate_used === 0);
  const allHrs = lines.length > 0 && lines.every((l) => l.line_mode === 'hrs');
  const allQty = lines.every((l) => l.line_mode !== 'hrs');
  const qtyHead = allHrs ? 'Hours' : allQty ? 'Quantity' : 'Quantity / Hours';
  const rateHead = allHrs ? 'Rate' : allQty ? 'Unit Price' : 'Unit Price / Rate';
  const invoiceRefCode = (inv.invoice_ref_code || '').trim();
  const paymentRef = (inv.reference || '').trim();

  // Check uploaded template
  const tplRow = templateId
    ? (db.prepare('SELECT file_path FROM templates WHERE id = ?').get(templateId) as
        | { file_path: string | null }
        | undefined)
    : (db
        .prepare(
          "SELECT file_path FROM templates WHERE business_id = ? AND kind = 'invoice' AND is_default = 0 ORDER BY id DESC LIMIT 1"
        )
        .get(inv.business_id) as { file_path: string | null } | undefined);

  if (tplRow?.file_path) {
    const abs = path.join(getSubFilesDir('templates'), path.basename(tplRow.file_path));
    if (fs.existsSync(abs)) {
      const tplHtml = fs.readFileSync(abs, 'utf-8');
      const gstText =
        inv.gst_cents > 0 && settings.show_gst_on_docs
          ? isTaxIncluded
            ? `Includes GST %${settings.gst_pct}: ${formatMoney(inv.gst_cents)}`
            : `GST %${settings.gst_pct}: ${formatMoney(inv.gst_cents)}`
          : inv.gst_cents === 0 && !isTaxIncluded
            ? 'Excludes taxes'
            : '';
      return applyTemplatePlaceholders(
        tplHtml,
        {
          'business.name': biz.name,
          'business.address': biz.address,
          'business.abn': biz.abn,
          'business.logo': renderLogoHtml(biz, 108),
          'bank.name': biz.bank_name,
          'bank.bsb': biz.bsb,
          'bank.account': biz.account_no,
          'bank.account_name': biz.bank_account_name,
          'doc.number': inv.number,
          'doc.reference': invoiceRefCode || inv.reference,
          'doc.date': formatDateAU(inv.issue_date),
          'doc.due_date': formatDueDate(inv.due_date),
          'contact.name': inv.client_name || '',
          'property.address': inv.property_address || '',
          'property.building': inv.property_building || '',
          gst_text: gstText,
          total: formatMoney(inv.total_cents),
          'invoice.paid_to_date': formatMoney(invoicePaidCents(inv)),
          'invoice.balance_due': formatMoney(invoiceBalanceCents(inv)),
        },
        {
          lines: lines.map((l) => ({
            description: l.description,
            quantity: String(l.quantity),
            // Unit price is always ex-GST (matches Amount when qty = 1)
            unit_price: formatMoney(unitPriceExTaxCents(l)),
            amount: formatMoney(l.net_cents),
          })),
        }
      );
    }
  }

  const lineRows = lines
    .map((l) => {
      const star = isTaxIncluded && l.rate_used === 0 ? ' *' : '';
      const unitExTax = unitPriceExTaxCents(l);
      const hrs = l.line_mode === 'hrs';
      const qtyLabel =
        !allHrs && !allQty
          ? `<div style="font-size:11px;color:#666">${hrs ? 'Hours' : 'Quantity'}</div>`
          : '';
      const rateLabelLine =
        !allHrs && !allQty
          ? `<div style="font-size:11px;color:#666">${hrs ? 'Rate' : 'Unit Price'}</div>`
          : '';
      return `<tr>
        <td>${escapeHtml(l.description)}${star}</td>
        <td class="r">${qtyLabel}${l.quantity}</td>
        <td class="r">${rateLabelLine}${formatMoney(unitExTax)}</td>
        <td class="r">${formatMoney(l.net_cents)}</td>
      </tr>`;
    })
    .join('');

  // Totals match Add Invoice: Subtotal (ex GST), GST, Total — amounts flush with Amount column.
  const rates = Array.from(new Set(lines.filter((l) => l.rate_used > 0).map((l) => l.rate_used)));
  const rateLabel = rates.length === 1 ? `GST %${rates[0]}` : `GST %${settings.gst_pct}`;
  const partialPayRows = invoiceIsPartiallyPaid(inv)
    ? `
        <tr><td class="tot-gap"></td><td colspan="2" class="r">Paid to date</td><td class="r">${formatMoney(invoicePaidCents(inv))}</td></tr>
        <tr><td class="tot-gap"></td><td colspan="2" class="r"><b>Balance due</b></td><td class="r"><b>${formatMoney(invoiceBalanceCents(inv))}</b></td></tr>`
    : '';
  let totalsHtml = '';
  if (inv.gst_cents > 0 && (isTaxIncluded ? settings.show_gst_on_docs : true)) {
    totalsHtml = `
      <table class="tot-table">
        <tr><td class="tot-gap"></td><td colspan="2" class="r">Subtotal</td><td class="r">${formatMoney(inv.net_cents)}</td></tr>
        <tr><td class="tot-gap"></td><td colspan="2" class="r">${rateLabel}</td><td class="r">${formatMoney(inv.gst_cents)}</td></tr>
        <tr><td class="tot-gap"></td><td colspan="2" class="r"><b>Total</b></td><td class="r"><b>${formatMoney(inv.total_cents)}</b></td></tr>${partialPayRows}
      </table>
    `;
  } else if (!isTaxIncluded && inv.gst_cents === 0) {
    totalsHtml = `
      <table class="tot-table">
        <tr><td class="tot-gap"></td><td colspan="2" class="r" style="color:#666;font-size:12px">Excludes taxes</td><td class="r"></td></tr>
        <tr><td class="tot-gap"></td><td colspan="2" class="r"><b>Total</b></td><td class="r"><b>${formatMoney(inv.total_cents)}</b></td></tr>${partialPayRows}
      </table>
    `;
  } else {
    totalsHtml = `
      <table class="tot-table">
        <tr><td class="tot-gap"></td><td colspan="2" class="r"><b>Total</b></td><td class="r"><b>${formatMoney(inv.total_cents)}</b></td></tr>${partialPayRows}
      </table>
    `;
  }

  const gstFreeNote =
    isTaxIncluded && hasGstFreeLine
      ? '<p style="font-size:12px;color:#555">* GST free</p>'
      : '';

  const eftRefLine = paymentRef ? `Ref: ${escapeHtml(paymentRef)}` : '';
  const eftBlock = biz.eft_enabled
    ? `<p>Invoice payments can be made by EFT.<br>
         Bank: ${escapeHtml(biz.bank_name)}<br>
         BSB: ${escapeHtml(biz.bsb)}<br>
         Account No: ${escapeHtml(biz.account_no)}<br>
         Account Name: ${escapeHtml(biz.bank_account_name)}${
           eftRefLine ? `<br>\n         ${eftRefLine}` : ''
         }</p>`
    : paymentRef
      ? `<p>Ref: ${escapeHtml(paymentRef)}</p>`
      : '';

  const instrBlock = settings.payment_instructions
    ? `<p style="white-space:pre-line">${escapeHtml(settings.payment_instructions)}</p>`
    : '';

  const jobSuffix =
    settings.show_job_no_on_invoices && inv.job_no ? ` (Job #${inv.job_no})` : '';

  return `<div class="pp">
    <div class="inv-head">
      <div class="tt">TAX INVOICE</div>
      <div class="inv-logo">${renderLogoHtml(biz, 96)}</div>
      <p class="inv-to">${invoiceToHtml(inv)}</p>
      <div class="ri">
        <div><b>${escapeHtml(biz.name)}</b></div>
        <div>${escapeHtml(biz.address)}</div>
        <div class="ri-meta">
          <div><b>Invoice No:</b> ${escapeHtml(inv.number)}</div>
          <div><b>Invoice Ref:</b> ${escapeHtml(invoiceRefCode)}${jobSuffix}</div>
          <div><b>Date:</b> ${formatDateAU(inv.issue_date)}</div>
          <div><b>ABN:</b> ${escapeHtml(biz.abn)}</div>
        </div>
      </div>
    </div>
    <table>
      <tr><th>Description</th><th class="r">${qtyHead}</th><th class="r">${rateHead}</th><th class="r">Amount</th></tr>
      ${lineRows}
    </table>
    ${gstFreeNote}
    ${totalsHtml}
    <p><b>Due Date: ${formatDueDate(inv.due_date)}</b></p>
    <p>Thank you for choosing ${escapeHtml(biz.name)}. We appreciate your business.</p>
    ${eftBlock}
    ${instrBlock}
  </div>`;
}

export function renderPayslipHtml(
  payslip: Payslip,
  templateName?: string,
  db: Database.Database = getDb()
): string {
  const biz = getBusiness(payslip.business_id, db)!;
  const contact = getContact(payslip.employee_id, db);
  const emp = contact?.employee;
  const snapRow =
    payslip.id > 0
      ? (db
          .prepare('SELECT doc_snapshot_json FROM payslips WHERE id = ?')
          .get(payslip.id) as { doc_snapshot_json: string | null } | undefined)
      : undefined;
  const snap = snapRow?.doc_snapshot_json
    ? (JSON.parse(snapRow.doc_snapshot_json) as {
        party?: { super_fund?: string | null; member_number?: string | null };
        hide_empty_super?: boolean;
      })
    : null;
  const superFund = snap ? String(snap.party?.super_fund || '') : emp?.super_fund || '';
  const superMember = snap ? String(snap.party?.member_number || '') : emp?.super_member_no || '';
  const hideEmptySuper = payslip.id <= 0 || Boolean(snap?.hide_empty_super);

  const tplToUse = templateName || payslip.template_name;
  const tplRow = db
    .prepare(
      "SELECT file_path, is_default FROM templates WHERE business_id = ? AND kind = 'payslip' AND name = ? LIMIT 1"
    )
    .get(payslip.business_id, tplToUse) as
    | { file_path: string | null; is_default: number }
    | undefined;

  const f2 = (n: number) =>
    n.toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const bsbClean = (contact?.pay_bsb || '').replace(/-/g, '');
  const accLast4 = (contact?.pay_account || '').slice(-4);
  const bankMasked = `${bsbClean} - *****${accLast4}`;

  const annualRow = payslip.leave.find((l) => l.name.toLowerCase().includes('annual'));
  const lslRow = payslip.leave.find((l) => l.name.toLowerCase().includes('long service'));

  if (tplRow && !tplRow.is_default && tplRow.file_path) {
    const abs = path.join(getSubFilesDir('templates'), path.basename(tplRow.file_path));
    if (fs.existsSync(abs)) {
      const tplHtml = fs.readFileSync(abs, 'utf-8');
      return `${renderDocumentHeader({
        branch: biz,
        title: 'PAYSLIP',
        detail: `${formatDateAU(payslip.period_start)} – ${formatDateAU(payslip.period_end)}`,
        generatedDate: getTodayISO(),
      })}${applyTemplatePlaceholders(
        tplHtml,
        {
          'business.legal_name': biz.legal_name || biz.name,
          'business.abn': biz.abn,
          'period.start': formatDateAU(payslip.period_start),
          'period.end': formatDateAU(payslip.period_end),
          date_paid: formatDateAU(payslip.date_paid),
          'employee.id': emp?.employee_no || '',
          'employee.name': contact?.name || '',
          'employee.address1': emp?.address1 || '',
          'employee.address2': emp?.address2 || '',
          'employee.role': emp?.role_name || '',
          rate: formatMoney(payslip.base_rate_cents || payslip.lines[0]?.rate_cents || 0),
          hours: payslip.hours.toFixed(2),
          gross: formatMoney(payslip.gross_cents),
          net: formatMoney(payslip.net_cents),
          super: formatMoney(payslip.super_cents),
          tax: formatMoney(payslip.tax_cents),
          ytd_gross: formatMoney(payslip.ytd_gross_cents),
          ytd_tax: formatMoney(payslip.ytd_tax_cents),
          ytd_super: formatMoney(payslip.ytd_super_cents),
          'bank.masked': bankMasked,
          'super.fund':
            superFund || (hideEmptySuper ? '' : 'NO FUND SUPPLIED'),
          'super.member': superMember,
          'leave.annual.accrued': annualRow ? `${annualRow.accrued.toFixed(2)} hours` : '0.00 hours',
          'leave.annual.taken': annualRow ? `${annualRow.taken} hours` : '0 hours',
          'leave.annual.remaining': annualRow
            ? `${f2(annualRow.remaining).replace(/\.00$/, '')} hours`
            : '0 hours',
          'leave.lsl.accrued': lslRow ? `${lslRow.accrued.toFixed(2)} hours` : '0.00 hours',
          'leave.lsl.remaining': lslRow ? `${lslRow.remaining.toFixed(1)} hours` : '0.0 hours',
        },
        {
          wages: payslip.lines.map((l, idx) => ({
            name: l.name,
            hours: l.hours.toFixed(2),
            rate: formatMoney(l.rate_cents),
            amount: formatMoney(l.amount_cents),
            ytd: idx === 0 || l.ytd_cents > 0 ? formatMoney(l.ytd_cents) : '',
          })),
        }
      )}`;
    }
  }

  // Built-in Standard payslip (Section 12.3 + R.8)
  const legalUpper = (biz.legal_name || biz.name).toUpperCase();
  const empUpper = (contact?.name || '').toUpperCase();
  const fund = superFund || (hideEmptySuper ? '' : 'NO FUND SUPPLIED');
  const baseRate = payslip.base_rate_cents || payslip.lines[0]?.rate_cents || 0;

  const leaveRowsHtml = payslip.leave
    .map((l) => {
      const rem = l.name.toLowerCase().includes('long service')
        ? `${l.remaining.toFixed(1)} hours`
        : `${f2(l.remaining).replace(/\.?0+$/, '')} hours`;
      return `<tr>
        <td>${escapeHtml(l.name)}</td>
        <td>${l.accrued.toFixed(2)} hours</td>
        <td>${Number(l.taken.toFixed(2))} hours</td>
        <td>${rem}</td>
      </tr>`;
    })
    .join('');

  return `<div class="pp ps">
    ${renderDocumentHeader({
      branch: biz,
      title: 'PAYSLIP',
      detail: `${formatDateAU(payslip.period_start)} – ${formatDateAU(payslip.period_end)}`,
      generatedDate: getTodayISO(),
    })}
    <div class="pbx">
      <b>${escapeHtml(legalUpper)}</b>
      <div class="r2"><span>ABN:</span><span>${escapeHtml(biz.abn)}</span></div>
      <div class="r2"><span>Period Starting:</span><span>${formatDateAU(payslip.period_start)}</span></div>
      <div class="r2"><span>Period Ending:</span><span>${formatDateAU(payslip.period_end)}</span></div>
      <div class="r2"><span>Date Paid:</span><span>${formatDateAU(payslip.date_paid)}</span></div>
      <div class="r2"><span>Employee Id:</span><span>${escapeHtml(emp?.employee_no || '')}</span></div>
    </div>
    <div class="pcl">
      <div style="padding-top:42px;font-size:12.5px">
        ${escapeHtml(empUpper)}<br><br>
        ${escapeHtml(emp?.address1 || '')}<br><br>
        ${escapeHtml(emp?.address2 || '')}
      </div>
      <div class="psm">
        <div class="r2"><span>Job Title:</span><span>${escapeHtml(emp?.role_name || '')}</span></div>
        <div class="r2"><span>Base Pay Rate:</span><span>${formatMoney(baseRate)}</span></div>
        <div class="r2"><span>Hours Paid:</span><span>${payslip.hours.toFixed(2)}</span></div>
        <div class="r2"><span>Gross Earnings:</span><span>${formatMoney(payslip.gross_cents)}</span></div>
        <div class="r2"><span>Net Payment:</span><span>${formatMoney(payslip.net_cents)}</span></div>
        <div class="r2"><span>Super Payments:</span><span>${formatMoney(payslip.super_cents)}</span></div>
      </div>
    </div>
    <table class="pt3" style="margin-top:26px">
      <tr><th class="h" style="width:40%">Pay Slip Components</th><th>Hours/Units</th><th>Rate</th><th>This Pay</th><th>Year To Date</th></tr>
      <tr class="bar"><td colspan="5" style="padding:3px"></td></tr>
      <tr class="hh"><td colspan="5">Wages and Earnings</td></tr>
      ${payslip.lines
        .map(
          (l, idx) => `<tr>
            <td>${escapeHtml(l.name)}</td>
            <td>${l.hours.toFixed(2)}</td>
            <td>${formatMoney(l.rate_cents)}</td>
            <td>${formatMoney(l.amount_cents)}</td>
            <td>${idx === 0 || l.ytd_cents > 0 ? formatMoney(l.ytd_cents) : ''}</td>
          </tr>`
        )
        .join('')}
      <tr class="nn"><td colspan="5">Notes: ${escapeHtml(legalUpper)} (${payslip.hours.toFixed(2)} hours)</td></tr>
      <tr class="bar"><td colspan="3"></td><td>${formatMoney(payslip.gross_cents)}</td><td>${formatMoney(payslip.ytd_gross_cents)}</td></tr>
      <tr class="hh"><td colspan="5">Taxes</td></tr>
      <tr><td>PAYG</td><td></td><td></td><td>${formatMoney(payslip.tax_cents)}</td><td>${formatMoney(payslip.ytd_tax_cents)}</td></tr>
      <tr class="bar"><td colspan="3"></td><td>${formatMoney(payslip.tax_cents)}</td><td>${formatMoney(payslip.ytd_tax_cents)}</td></tr>
      <tr class="hh"><td colspan="5">Superannuation Breakdown</td></tr>
      <tr><td>SG</td><td></td><td></td><td>${formatMoney(payslip.super_cents)}</td><td>${formatMoney(payslip.ytd_super_cents)}</td></tr>
      <tr class="bar"><td colspan="3"></td><td>${formatMoney(payslip.super_cents)}</td><td>${formatMoney(payslip.ytd_super_cents)}</td></tr>
    </table>
    <table class="pt3" style="margin-top:20px">
      <tr><th class="h" style="width:55%">Bank Payments</th><th>Account</th><th>This Pay</th></tr>
      <tr class="bar"><td colspan="3" style="padding:3px"></td></tr>
      <tr><td>${escapeHtml(empUpper)}</td><td>${escapeHtml(bankMasked)}</td><td>${formatMoney(payslip.net_cents)}</td></tr>
    </table>
    ${
      hideEmptySuper && !fund && !superMember
        ? `<table class="pt3" style="margin-top:20px">
      <tr><th class="h" style="width:55%">Super Contributions</th><th></th><th>This Pay</th></tr>
      <tr class="bar"><td colspan="3" style="padding:3px"></td></tr>
      <tr><td>Super Guarantee</td><td></td><td>${formatMoney(payslip.super_cents)}</td></tr>
    </table>`
        : `<table class="pt3" style="margin-top:20px">
      <tr><th class="h" style="width:55%">Super Contributions</th><th>Member Number</th><th>This Pay</th></tr>
      <tr class="bar"><td colspan="3" style="padding:3px"></td></tr>
      <tr><td>${escapeHtml(fund)}${fund ? ' &nbsp;&nbsp;&nbsp;&nbsp;&nbsp; ' : ''}Super Guarantee</td><td>${escapeHtml(superMember)}</td><td>${formatMoney(payslip.super_cents)}</td></tr>
    </table>`
    }
    <table class="pt3" style="margin-top:20px">
      <tr><th class="h" style="width:45%">Leave Details</th><th>Accrued</th><th>Taken</th><th>Remaining</th></tr>
      <tr class="bar"><td colspan="4" style="padding:3px"></td></tr>
      ${leaveRowsHtml}
    </table>
  </div>`;
}

export function renderDocumentByKind(
  kind: 'invoice' | 'bill' | 'payslip' | 'contact',
  idOrNumber: string | number,
  businessId: number,
  templateId?: number,
  db: Database.Database = getDb()
): string {
  if (kind === 'invoice') {
    return renderInvoiceHtml(String(idOrNumber), businessId, templateId, db);
  }
  if (kind === 'payslip') {
    const slip = getPayslip(Number(idOrNumber), db);
    if (!slip) return '<div class="pp"><p>Payslip not found.</p></div>';
    return renderPayslipHtml(slip, undefined, db);
  }
  if (kind === 'bill') {
    const b = getBill(Number(idOrNumber), db);
    if (!b) return '<div class="pp"><p>Bill not found.</p></div>';
    const biz = getBusiness(b.business_id, db)!;
    const isTaxInc = b.price_mode === 'inclusive';
    const rows = (b.lines || [])
      .map(
        (l) => `<tr>
          <td>${escapeHtml(b.owner_name || b.supplier_name || '')}</td>
          <td>${escapeHtml(b.chart_account)}</td>
          <td>${escapeHtml(l.description)}</td>
          <td class="r">${formatMoney(l.net_cents)}</td>
          ${isTaxInc ? `<td class="r">${formatMoney(l.gst_cents)}</td>` : ''}
          <td class="r">${formatMoney(l.total_cents)}</td>
        </tr>`
      )
      .join('');
    return `<div class="pp">
    ${renderDocumentHeader({
      branch: biz,
      title: `BILL #${b.bill_no}`,
      detail: b.reference ? `Reference ${b.reference}` : '',
      generatedDate: getTodayISO(),
    })}
      <p><b>Contractor:</b> ${escapeHtml(b.supplier_name || '')}<br>
      <b>Reference:</b> ${escapeHtml(b.reference)}<br>
      <b>Created:</b> ${formatDateAU(b.created_date)} &nbsp; <b>Due:</b> ${formatDueDate(b.due_date)}</p>
      <table>
        <tr><th>Contact</th><th>Chart Account</th><th>Detail</th><th class="r">Net</th>${isTaxInc ? '<th class="r">Tax</th>' : ''}<th class="r">Amount</th></tr>
        ${rows}
      </table>
      ${!isTaxInc ? '<div class="tot" style="color:#666;font-size:12px">Excludes taxes</div>' : ''}
      <div class="tot"><b>Total: ${formatMoney(b.total_cents)}</b></div>
      <p>${b.paid_date ? `Paid ${formatDateAU(b.paid_date)}` : 'No payment'}</p>
    </div>`;
  }
  const c = getContact(Number(idOrNumber), db);
  if (!c) return '<div class="pp"><p>Contact not found.</p></div>';
  return renderContactCardHtml(c, db);
}

function renderContactCardHtml(c: Contact, db: Database.Database): string {
  const biz = getBusiness(c.business_id, db);
  return `<div class="pp">
    ${renderDocumentHeader({
      branch: biz || { name: '' },
      title: 'CONTACT DETAILS',
      detail: `${c.name} (${c.folio_code})`,
      generatedDate: getTodayISO(),
    })}
    <div class="tt">${escapeHtml(c.name)}</div>
    <div class="sb">${escapeHtml(c.type)} (${escapeHtml(c.folio_code)})</div>
    <table>
      <tr><th>Field</th><th>Value</th></tr>
      <tr><td>Full name</td><td>${escapeHtml(c.name)}</td></tr>
      <tr><td>Mobile</td><td>${escapeHtml(c.mobile)}</td></tr>
      <tr><td>Email</td><td>${escapeHtml(c.email)}</td></tr>
      <tr><td>${c.type === 'Employee' ? 'TFN' : 'ABN'}</td><td>${escapeHtml(c.abn)}</td></tr>
      <tr><td>Balance</td><td>${formatMoney(c.balance_cents || 0)}</td></tr>
    </table>
  </div>`;
}

function wrapPrintHtml(innerHtml: string, landscape = false): string {
  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<style>
  ${PRINT_LAYOUT_CSS}
  @page { size: A4 ${landscape ? 'landscape' : 'portrait'}; margin: 14mm 12mm 16mm; }
  body { margin: 0; font-family: "Nunito Sans", "Segoe UI", Arial, sans-serif; color: #111; background: #fff; }
  .pp { background: #fff; color: #111; font-size: 13.5px; }
  .pp .inv-head { display: grid; grid-template-columns: minmax(0, 1fr) max-content; column-gap: 16px; align-items: start; margin: 6px 0 16px; }
  .pp .inv-head .tt { text-align: center; font-size: 24px; font-weight: 800; margin: 0; padding-top: 6px; }
  .pp .tt { text-align: center; font-size: 24px; font-weight: 800; margin: 0; }
  .pp .sb { text-align: center; font-weight: 700; font-size: 12px; margin-top: 4px; }
  .pp .inv-head .ri { width: max-content; max-width: 48vw; text-align: left; }
  .pp .ri { flex: 0 0 auto; align-self: flex-start; width: max-content; max-width: 48%; margin: 0 0 0 auto; text-align: left; }
  .pp .inv-logo { margin: 0 0 8px; display: block; }
  .pp .inv-logo img { display: block; height: 96px; max-width: 220px; width: auto; object-fit: contain; object-position: left top; }
  .pp .ri .ri-meta { text-align: left; margin-top: 20px; }
  .pp .ri .ri-meta > div { text-align: left; white-space: nowrap; }
  .pp .ri .inv-gap { height: 8px; }
  .pp .inv-head .inv-to { margin: 0; min-width: 0; text-align: left; line-height: 1.45; overflow-wrap: break-word; }
  .pp table { width: 100%; border-collapse: collapse; margin: 16px 0; }
  .pp th { text-align: left; border-bottom: 2px solid #888; padding: 6px 4px; }
  .pp td { padding: 8px 4px; }
  .pp .r { text-align: right; }
  .pp .tot { text-align: right; border-top: 1px solid #888; padding-top: 8px; }
  .pp .tot-table { width: 100%; border-collapse: collapse; margin: 0 0 8px; }
  .pp .tot-table td { padding: 6px 4px; border-top: 1px solid #888; vertical-align: baseline; }
  .pp .tot-table tr:first-child td { border-top: 1px solid #888; }
  .pp .tot-table td.tot-gap { width: 50%; padding-left: 0; padding-right: 0; }
  .pp .tot-table tr + tr td.tot-gap { border-top-color: transparent; }
  .pp.ps { font-family: Arial, Helvetica, sans-serif; font-size: 12px; }
  .pp.ps .pbx { float: right; width: 46%; background: #f4f4f4; padding: 12px 14px; font-size: 12.5px; }
  .pp.ps .pbx b { display: block; margin-bottom: 6px; font-size: 13.5px; }
  .pp .r2 { display: flex; justify-content: space-between; gap: 10px; padding: 2px 0; }
  .pp.ps .pcl { display: flex; justify-content: space-between; gap: 20px; clear: both; padding-top: 14px; }
  .pp.ps .psm { width: 46%; padding: 0 14px; font-size: 12.5px; }
  .pp .pt3 { width: 100%; border-collapse: collapse; margin: 14px 0 0; font-size: 12px; }
  .pp .pt3 th { text-align: right; font-size: 12.5px; padding: 3px 6px; border: 0; font-weight: 700; }
  .pp .pt3 th.h { text-align: left; font-size: 15px; }
  .pp .pt3 td { padding: 3px 6px; text-align: right; }
  .pp .pt3 td:first-child { text-align: left; }
  .pp .pt3 tr.bar td { background: #f4f4f4; padding: 5px 6px; font-weight: 700; }
  .pp .pt3 tr.hh td { font-weight: 700; padding-top: 12px; font-size: 13px; }
  .pp .pt3 tr.nn td { white-space: nowrap; font-size: 10.5px; padding-left: 20px; font-weight: 700; }
</style>
</head>
<body>${innerHtml}</body>
</html>`;
}

export function renderInspectionReportHtml(
  taskNo: number,
  db: Database.Database = getDb()
): string {
  const inspection = getInspection(taskNo, db);
  if (!inspection) return '<div class="pp"><p>Inspection not found.</p></div>';
  const biz = getBusiness(inspection.business_id, db)!;
  const snap = inspection.snapshot;
  const repeat = isInspectionRepeat(inspection.repeat_rule)
    ? INSPECTION_REPEAT_LABELS[inspection.repeat_rule]
    : 'Once';
  const fields = snap.custom_fields
    .map(
      (field) =>
        `<tr><td>${escapeHtml(field.label)}</td><td>${escapeHtml(snap.values[field.id] || '')}</td></tr>`
    )
    .join('');
  const items = snap.checklist
    .map((item) => {
      const photos = inspection.photos.filter((photo) => photo.item_id === item.id);
      const photoHtml = photos.length
        ? photos
            .map((photo) => {
              const resized = resizeInspectionPhoto(photo.file_path, 420, 55);
              if (resized.missing || !resized.dataUrl) {
                return `<p class="mu">Photo file missing: ${escapeHtml(photo.file_path.split(/[/\\]/).pop() || 'photo')}</p>`;
              }
              return `<img src="${resized.dataUrl}" alt="" style="max-width:220px;max-height:160px;margin:4px 6px 4px 0;object-fit:contain">`;
            })
            .join('')
        : '';
      return `<div style="margin:0 0 14px;page-break-inside:avoid">
        <p><b>${escapeHtml(item.text)}</b> · ${escapeHtml(item.result || '')}${item.job_no ? ` · Job #${item.job_no}` : ''}</p>
        ${item.note ? `<p>${escapeHtml(item.note)}</p>` : ''}
        ${photoHtml}
      </div>`;
    })
    .join('');
  return `<div class="pp">
    ${renderDocumentHeader({
      branch: biz,
      title: 'INSPECTION REPORT',
      detail: `Inspection #${inspection.task_no}`,
      generatedDate: getTodayISO(),
    })}
    <p><b>Inspection #${inspection.task_no}</b></p>
    <p><b>Template:</b> ${escapeHtml(inspection.template_name || inspection.summary)}<br>
    <b>Property:</b> ${escapeHtml(inspection.property_address || '')}<br>
    <b>Inspector:</b> ${escapeHtml(inspection.assignee || '')}<br>
    <b>Date:</b> ${formatDateAU(inspection.due_date)}${inspection.due_time ? ` ${escapeHtml(inspection.due_time)}` : ''}<br>
    <b>Repeat:</b> ${escapeHtml(repeat)}</p>
    ${fields ? `<table><tr><th>Field</th><th>Value</th></tr>${fields}</table>` : ''}
    ${items || '<p>No checklist items.</p>'}
  </div>`;
}

export function renderInspectionChecklistHtml(
  taskNo: number,
  db: Database.Database = getDb()
): string {
  const inspection = getInspection(taskNo, db);
  if (!inspection) return '<div class="pp"><p>Inspection not found.</p></div>';
  const biz = getBusiness(inspection.business_id, db)!;
  const snap = inspection.snapshot;
  const fields = snap.custom_fields
    .map(
      (field) =>
        `<tr><td>${escapeHtml(field.label)}</td><td style="height:22px"></td></tr>`
    )
    .join('');
  const rows = snap.checklist
    .map(
      (item) =>
        `<tr>
          <td>${escapeHtml(item.text)}</td>
          <td style="width:46px">☐ Pass</td>
          <td style="width:46px">☐ Fail</td>
          <td style="width:46px">☐ N/A</td>
          <td style="height:36px"></td>
        </tr>`
    )
    .join('');
  return `<div class="pp">
    ${renderDocumentHeader({
      branch: biz,
      title: 'INSPECTION CHECKLIST',
      detail: `Inspection #${inspection.task_no}`,
      generatedDate: getTodayISO(),
    })}
    <p><b>Inspection #${inspection.task_no}</b></p>
    <p><b>Template:</b> ${escapeHtml(inspection.template_name || inspection.summary)}<br>
    <b>Property:</b> ${escapeHtml(inspection.property_address || '')}<br>
    <b>Inspector:</b> ${escapeHtml(inspection.assignee || '')}<br>
    <b>Date:</b> ${formatDateAU(inspection.due_date)}${inspection.due_time ? ` ${escapeHtml(inspection.due_time)}` : ''}</p>
    <p>Fill this sheet on site. Mark Pass, Fail or N/A, write notes, and take photos of failed items.</p>
    ${fields ? `<table><tr><th>Field</th><th>Value</th></tr>${fields}</table>` : ''}
    ${rows ? `<table><tr><th>Item</th><th>Pass</th><th>Fail</th><th>N/A</th><th>Note</th></tr>${rows}</table>` : '<p>No checklist items.</p>'}
  </div>`;
}

async function createHiddenPrintWindow(html: string, landscape = false): Promise<BrowserWindow> {
  const win = new BrowserWindow({
    show: false,
    width: landscape ? 1123 : 794,
    height: landscape ? 794 : 1123,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  await win.loadURL(
    'data:text/html;charset=utf-8,' + encodeURIComponent(wrapPrintHtml(html, landscape))
  );
  return win;
}

export async function printDocumentHtml(html: string): Promise<{ ok: boolean }> {
  const win = await createHiddenPrintWindow(html);
  return new Promise((resolve) => {
    win.webContents.print(
      {
        silent: false,
        printBackground: true,
        header: '',
        footer: '',
      },
      (success) => {
      win.destroy();
      resolve({ ok: success });
    });
  });
}

export async function saveDocumentPdf(
  html: string,
  suggestedName: string,
  options?: { landscape?: boolean; pageNumbers?: boolean }
): Promise<{ ok: boolean; filePath?: string; canceled?: boolean }> {
  const landscape = Boolean(options?.landscape);
  const pageNumbers = options?.pageNumbers !== false;
  const res = await dialog.showSaveDialog({
    title: 'Save as PDF',
    defaultPath: suggestedName,
    filters: [{ name: 'PDF Document', extensions: ['pdf'] }],
  });
  if (res.canceled || !res.filePath) {
    return { ok: false, canceled: true };
  }
  const win = await createHiddenPrintWindow(html, landscape);
  try {
    const pdfBuf = await win.webContents.printToPDF({
      pageSize: 'A4',
      landscape,
      printBackground: true,
      displayHeaderFooter: pageNumbers,
      headerTemplate: '<span></span>',
      footerTemplate: pageNumbers
        ? '<div style="width:100%;font-size:9px;color:#444;text-align:center;padding:0 12mm;"><span class="pageNumber"></span> / <span class="totalPages"></span></div>'
        : '<span></span>',
      margins: pageNumbers
        ? { top: 0.55, bottom: 0.7, left: 0.5, right: 0.5 }
        : { top: 0.59, bottom: 0.59, left: 0.59, right: 0.59 },
    });
    fs.writeFileSync(res.filePath, pdfBuf);
    return { ok: true, filePath: res.filePath };
  } finally {
    win.destroy();
  }
}

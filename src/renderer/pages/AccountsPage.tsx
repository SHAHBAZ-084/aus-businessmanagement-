import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  calcDocumentLine,
  formatDateAU,
  formatDueDate,
  formatMoney,
  getTodayISO,
  isDueDateAfter,
  isDueDateOnOrAfter,
  isOverdueDueDate,
  sumDocumentLines,
} from '../../shared/calc';
import {
  nextInvoiceLineDescription,
  nextInvoiceLineUnitPrice,
  presetTexts,
  unitPriceForNewDefaultLine,
  lineUnitPriceMatchesPresetAnyMode,
  formatPresetUnitPriceField,
  findDescriptionPreset,
} from '../../shared/invoicePresets';
import { ChartAccountDescriptionPreset } from '../../shared/types';
import {
  Bill,
  Invoice,
  ListItem,
  Payslip,
  PriceMode,
  Property,
  TaxCode,
  TaxMethod,
  Transaction,
} from '../../shared/types';
import { TABLE_PAGE_SIZE } from '../../shared/paging';
import { periodEndOneMonthFromStart } from '../../shared/salaryPeriod';
import { salaryGrossBreakdown, type SalaryGrossBreakdown } from '../../shared/payrollHourlyAmounts';
import {
  effectiveWorkPatternOnDate,
  explainZeroPrefillHours,
  periodFarInFutureWarning,
  prefillFatalError,
  prefillHoursTotal,
} from '../../shared/payrollPrefillFormHints';
import type { WorkPatternRow } from '../../shared/workPattern';
import {
  buildInvoiceReportCsv,
  buildInvoiceReportHtml,
} from '../../shared/invoiceReport';
import {
  invoiceBalanceCents,
  invoiceIsFullyPaid,
  invoiceIsPartiallyPaid,
  invoicePaidCents,
  parseAmountToCents,
} from '../../shared/invoicePay';
import {
  buildTransactionReportCsv,
  buildTransactionReportHtml,
} from '../../shared/transactionReport';
import { AsyncSelect } from '../components/AsyncSelect';
import { DataTable } from '../components/DataTable';
import { TablePager } from '../components/TablePager';
import { FieldRow, Modal, Pill, Segmented, StatBoxes, Tabs } from '../components/UI';
import { DateField } from '../components/DateField';
import { DescriptionCombobox } from '../components/DescriptionCombobox';
import { NonNegativeInput } from '../components/NonNegativeInput';
import { isNegativeTypedValue, pastedTextIsNegative } from '../../shared/nonNegative';
import { isBuiltInPayslipHtml } from '../../shared/printHtml';
import { PayslipA4Preview } from '../components/PayslipA4Preview';
import { useAppStore } from '../store/useAppStore';
import {
  contactPickerLabel,
  makeChartAccountLoadPage,
  makeContactLoadPage,
  makeJobLoadPage,
} from '../utils/asyncPickers';

function invStatus(i: Invoice): string {
  if (i.is_draft) return 'Draft';
  if (invoiceIsFullyPaid(i)) return 'Paid';
  if (invoiceIsPartiallyPaid(i)) return 'Partially paid';
  return isOverdueDueDate(i.due_date) ? 'Overdue' : 'Due';
}

function transactionTabQuery(tab: string): Record<string, unknown> {
  const monthPrefix = getTodayISO().slice(0, 7);
  const q: Record<string, unknown> = { limit: 50 };
  if (tab === 'This Month') q.datePrefix = monthPrefix;
  else if (tab === 'Last Month') {
    const [y, m] = monthPrefix.split('-').map(Number);
    const lm = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
    q.datePrefix = lm;
  }
  return q;
}

/** Exact-day filter (overrides month prefix when set). */
function withExactDate(
  q: Record<string, unknown>,
  date: string
): Record<string, unknown> {
  if (!date) return q;
  const next = { ...q };
  delete next.datePrefix;
  next.dateFrom = date;
  next.dateTo = date;
  return next;
}

function monthBounds(iso: string, offsetMonths: number): { from: string; to: string } {
  const [y, m] = iso.split('-').map(Number);
  const start = new Date(y, m - 1 + offsetMonths, 1);
  const end = new Date(start.getFullYear(), start.getMonth() + 1, 0);
  const pad = (n: number) => String(n).padStart(2, '0');
  return {
    from: `${start.getFullYear()}-${pad(start.getMonth() + 1)}-01`,
    to: `${end.getFullYear()}-${pad(end.getMonth() + 1)}-${pad(end.getDate())}`,
  };
}

function ListSearch({
  value,
  onChange,
  placeholder,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
}) {
  return (
    <input
      className="in"
      style={{ width: 220 }}
      placeholder={placeholder || 'Search...'}
      aria-label={placeholder || 'Search'}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

function orderedBillDates(from: string, to: string): { from: string; to: string } {
  if (from && to && from > to) return { from: to, to: from };
  return { from, to };
}

function billHiddenByDates(dueDate: string, from: string, to: string): boolean {
  if (from && dueDate < from) return true;
  if (to && dueDate > to) return true;
  return false;
}

function BillsDateFilter({
  period,
  fromDate,
  toDate,
  onPeriod,
  onFrom,
  onTo,
  onClear,
}: {
  period: string;
  fromDate: string;
  toDate: string;
  onPeriod: (v: string) => void;
  onFrom: (v: string) => void;
  onTo: (v: string) => void;
  onClear: () => void;
}) {
  return (
    <div className="flt">
      <select
        className="in"
        aria-label="Bill date period"
        value={period}
        onChange={(e) => onPeriod(e.target.value)}
      >
        <option>All</option>
        <option>This Month</option>
        <option>Last Month</option>
        <option>This Year</option>
      </select>
      <DateField ariaLabel="From date" value={fromDate} onChange={onFrom} />
      <DateField ariaLabel="To date" value={toDate} onChange={onTo} />
      {fromDate || toDate ? (
        <button type="button" className="b ol" onClick={onClear}>
          Clear
        </button>
      ) : null}
    </div>
  );
}

function billPeriodBounds(period: string, today: string): { from: string; to: string } {
  if (period === 'This Month' || period === 'Last Month') {
    return monthBounds(today, period === 'Last Month' ? -1 : 0);
  }
  if (period === 'This Year') {
    const year = today.slice(0, 4);
    return { from: `${year}-01-01`, to: `${year}-12-31` };
  }
  return { from: '', to: '' };
}

function DateFilterBar({
  value,
  onChange,
  hint,
}: {
  value: string;
  onChange: (v: string) => void;
  hint?: string;
}) {
  return (
    <div className="row" style={{ gap: 8, marginTop: 0, marginBottom: 0, flexWrap: 'wrap' }}>
      <span className="mu">{hint || 'Date'}</span>
      <DateField ariaLabel={hint || 'Filter by date'} value={value} onChange={onChange} />
      {value ? (
        <button type="button" className="b ol" onClick={() => onChange('')}>
          Clear
        </button>
      ) : null}
    </div>
  );
}

function downloadTextFile(filename: string, text: string): void {
  const blob = new Blob([text], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function payItemLabel(item: ListItem): string {
  const mult = Number(item.meta?.multiplier ?? 1);
  if (mult !== 1) return `${item.name} (x${mult})`;
  return item.name;
}

function taxMethodPill(method: TaxMethod): React.ReactNode {
  if (method === 'table') return <Pill label="PAYG table" />;
  if (method === 'override') return <Pill label="Override" />;
  return <Pill label="Estimate" colour="o" />;
}

function ActionsMenu({
  label,
  items,
}: {
  label: string;
  items: Array<{ label: string; onClick: () => void; disabled?: boolean }>;
}) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    window.addEventListener('click', close);
    return () => window.removeEventListener('click', close);
  }, [open]);
  return (
    <div className="dd">
      <button
        type="button"
        className="b ol"
        onClick={(e) => {
          e.stopPropagation();
          setOpen((o) => !o);
        }}
      >
        {label}
      </button>
      {open ? (
        <div className="menu" style={{ display: 'block' }} onClick={(e) => e.stopPropagation()}>
          {items.map((it) => (
            <button
              key={it.label}
              type="button"
              disabled={it.disabled}
              onClick={() => {
                setOpen(false);
                it.onClick();
              }}
            >
              {it.label}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function AccountsPage() {
  const accSub = useAppStore((s) => s.accSub);
  if (accSub === 'tr') return <TransactionsView />;
  if (accSub === 'inv') return <InvoicesView />;
  if (accSub === 'bl') return <BillsView />;
  return <PayrollView />;
}

function TransactionsView() {
  const activeBusinessId = useAppStore((s) => s.activeBusinessId);
  const businesses = useAppStore((s) => s.businesses);
  const refreshTick = useAppStore((s) => s.refreshTick);
  const tabs = useAppStore((s) => s.tabs);
  const setTab = useAppStore((s) => s.setTab);
  const showToast = useAppStore((s) => s.showToast);
  const bumpRefresh = useAppStore((s) => s.bumpRefresh);
  const [rows, setRows] = useState<Transaction[]>([]);
  const [reverseOpen, setReverseOpen] = useState(false);
  const [reverseAudit, setReverseAudit] = useState('');
  const [reverseTxId, setReverseTxId] = useState<number | null>(null);
  const [reverseTxLabel, setReverseTxLabel] = useState('');
  const [reverseLookupError, setReverseLookupError] = useState('');
  const [confirmTx, setConfirmTx] = useState<
    (Transaction & { invoice_number: string | null }) | null
  >(null);
  const [reverseBusy, setReverseBusy] = useState(false);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [loadingPage, setLoadingPage] = useState(false);
  const [txStats, setTxStats] = useState({ in_cents: 0, out_cents: 0 });
  const [dateFilter, setDateFilter] = useState('');
  const [search, setSearch] = useState('');
  const reverseCancelRef = useRef<HTMLButtonElement>(null);
  const reverseLockRef = useRef(false);

  const tab = tabs.tr || 'This Month';

  useEffect(() => {
    setPage(1);
  }, [activeBusinessId, tab, dateFilter, search]);

  useEffect(() => {
    void (async () => {
      setLoadingPage(true);
      try {
        const q = withExactDate(
          { ...transactionTabQuery(tab), limit: TABLE_PAGE_SIZE, page, q: search.trim() },
          dateFilter
        );
        const [pg, st] = await Promise.all([
          window.api.transactions.listPage(activeBusinessId, q),
          window.api.transactions.stats(activeBusinessId, q),
        ]);
        setRows(pg.rows);
        setTotal(pg.total ?? pg.rows.length);
        setTxStats(st);
      } finally {
        setLoadingPage(false);
      }
    })();
  }, [activeBusinessId, refreshTick, tab, dateFilter, search, page]);

  const inn = txStats.in_cents;
  const out = txStats.out_cents;

  const reportQuery = () =>
    withExactDate(
      { ...transactionTabQuery(tab), q: search.trim() },
      dateFilter
    );

  const reportPeriodLabel = () => {
    if (dateFilter) return `${tab}, ${formatDateAU(dateFilter)}`;
    return tab;
  };

  const loadReport = async () => {
    const report = await window.api.transactions.listReport(activeBusinessId, reportQuery());
    const businessName =
      businesses.find((b) => b.id === activeBusinessId)?.name || 'Transactions';
    return { report, businessName };
  };

  const downloadReportCsv = async () => {
    const { report } = await loadReport();
    downloadTextFile(
      'transactions-report.csv',
      buildTransactionReportCsv(report.rows, {
        in_cents: report.in_cents,
        out_cents: report.out_cents,
        net_cents: report.net_cents,
      })
    );
  };

  useEffect(() => {
    if (confirmTx) reverseCancelRef.current?.focus();
  }, [confirmTx]);

  const reverseOptionLabel = (tx: Transaction) => {
    const amount =
      tx.type === 'Receipt' ? `+${formatMoney(tx.amount_cents)}` : `−${formatMoney(tx.amount_cents)}`;
    return `#${tx.audit_no} · ${formatDateAU(tx.date)} · ${tx.type} · ${tx.contact_name || '–'} · ${amount}`;
  };

  const loadReverseTransactions = async ({
    q,
    cursor,
  }: {
    q: string;
    cursor: string | null;
  }) => {
    const page = await window.api.transactions.listPage(activeBusinessId, {
      limit: 50,
      cursor,
      q: q.trim() || undefined,
    });
    return {
      rows: page.rows.map((tx) => ({ id: tx.audit_no, label: reverseOptionLabel(tx) })),
      nextCursor: page.nextCursor,
    };
  };

  const openReversePicker = () => {
    setReverseAudit('');
    setReverseTxId(null);
    setReverseTxLabel('');
    setReverseLookupError('');
    setConfirmTx(null);
    setReverseBusy(false);
    setReverseOpen(true);
  };

  const applyReverseLookup = async (raw: string) => {
    const text = String(raw || '').trim();
    if (!text) {
      setReverseTxId(null);
      setReverseTxLabel('');
      setReverseLookupError('');
      return;
    }
    const auditNo = Number(text.replace(/^#/, '').trim());
    if (!Number.isFinite(auditNo) || auditNo <= 0) {
      setReverseTxId(null);
      setReverseTxLabel('');
      setReverseLookupError('Transaction not found');
      return;
    }
    try {
      const res = await window.api.transactions.getForReverse(activeBusinessId, auditNo);
      if (!res.ok || !res.transaction) {
        setReverseTxId(null);
        setReverseTxLabel('');
        setReverseLookupError('Transaction not found');
        return;
      }
      setReverseTxId(res.transaction.audit_no);
      setReverseTxLabel(reverseOptionLabel(res.transaction));
      setReverseAudit(String(res.transaction.audit_no));
      setReverseLookupError('');
    } catch {
      setReverseTxId(null);
      setReverseTxLabel('');
      setReverseLookupError('Transaction not found');
    }
  };

  const lookupReverse = async () => {
    if (!reverseTxId) {
      setReverseLookupError('Transaction not found');
      return;
    }
    try {
      const res = await window.api.transactions.getForReverse(activeBusinessId, reverseTxId);
      if (!res.ok || !res.transaction) {
        setReverseTxId(null);
        setReverseTxLabel('');
        setReverseLookupError('Transaction not found');
        return;
      }
      setConfirmTx(res.transaction);
    } catch {
      setReverseLookupError('Transaction not found');
    }
  };

  const confirmReverse = async () => {
    if (!confirmTx || reverseLockRef.current) return;
    reverseLockRef.current = true;
    setReverseBusy(true);
    try {
      const res = await window.api.transactions.reverse(confirmTx.audit_no);
      if (!res.ok) {
        showToast(res.error || 'Could not reverse');
        return;
      }
      setConfirmTx(null);
      setReverseOpen(false);
      bumpRefresh();
      showToast('Transaction reversed');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      showToast(msg || 'Could not reverse');
    } finally {
      reverseLockRef.current = false;
      setReverseBusy(false);
    }
  };

  const reverseEffect = confirmTx
    ? confirmTx.invoice_number
      ? `Invoice ${confirmTx.invoice_number} will become unpaid`
      : confirmTx.bill_no
        ? `Bill #${confirmTx.bill_no} will become unpaid`
        : ''
    : '';

  const downloadReportPdf = async () => {
    const { report, businessName } = await loadReport();
    const branch = businesses.find((b) => b.id === activeBusinessId);
    const html = buildTransactionReportHtml({
      businessName,
      branch,
      periodLabel: reportPeriodLabel(),
      generatedDate: getTodayISO(),
      rows: report.rows,
      totals: {
        in_cents: report.in_cents,
        out_cents: report.out_cents,
        net_cents: report.net_cents,
      },
    });
    const res = await window.api.documents.savePdf(html, 'transactions-report.pdf', {
      landscape: true,
    });
    if (!res.ok && res.error) showToast(res.error);
  };

  return (
    <>
      <div className="row">
        <h1 className="ti" style={{ margin: 0 }}>
          Transactions
        </h1>
        <StatBoxes
          items={[
            { value: formatMoney(inn), label: 'money in', colour: 'g' },
            { value: formatMoney(out), label: 'money out', colour: 'r' },
            { value: formatMoney(inn - out), label: 'net', colour: 'b' },
          ]}
        />
      </div>
      <div className="row">
        <button type="button" className="b st" onClick={openReversePicker}>
          Reverse transaction
        </button>
        <ActionsMenu
          label="Download report ▾"
          items={[
            { label: 'PDF', onClick: () => void downloadReportPdf() },
            { label: 'CSV', onClick: () => void downloadReportCsv() },
          ]}
        />
      </div>
      <Tabs
        items={['This Month', 'Last Month', 'All']}
        active={tab}
        onChange={(v) => setTab('tr', v)}
      />
      <div className="row" style={{ marginTop: 8 }}>
        <DateFilterBar value={dateFilter} onChange={setDateFilter} hint="Date" />
        <span className="sp" />
        <ListSearch value={search} onChange={setSearch} placeholder="Search transactions..." />
      </div>
      <DataTable
        headers={['Audit #', 'Date', 'Ref', 'Type', 'Property', 'Summary', '>Amount']}
        rows={rows.map((x) => ({
          key: x.audit_no,
          cells: [
            `#${x.audit_no}`,
            formatDateAU(x.date),
            x.ref || '–',
            <Pill key="t" label={x.type} />,
            x.property_address?.split(',')[0] || '–',
            x.summary,
            x.type === 'Receipt' ? (
              <span className="gn">+{formatMoney(x.amount_cents)}</span>
            ) : (
              <span className="rt">−{formatMoney(x.amount_cents)}</span>
            ),
          ],
        }))}
      />
      <TablePager
        page={page}
        pageSize={TABLE_PAGE_SIZE}
        total={total}
        disabled={loadingPage}
        onChange={setPage}
      />

      {reverseOpen && !confirmTx ? (
        <Modal
          title="Reverse transaction"
          onClose={() => setReverseOpen(false)}
          width={640}
          footer={
            <>
              <button type="button" className="b ol" onClick={() => setReverseOpen(false)}>
                Cancel
              </button>
              <button
                type="button"
                className="b bl"
                disabled={!reverseTxId}
                onClick={() => void lookupReverse()}
              >
                Reverse
              </button>
            </>
          }
        >
          <FieldRow label="Audit #">
            <input
              className="in"
              aria-label="Audit number"
              value={reverseAudit}
              onChange={(e) => {
                const next = e.target.value;
                setReverseAudit(next);
                void applyReverseLookup(next);
              }}
            />
          </FieldRow>
          <FieldRow label="Transaction">
            <AsyncSelect
              value={reverseTxId}
              selectedLabel={reverseTxLabel}
              placeholder="Search audit #, ref, contact, amount…"
              loadPage={loadReverseTransactions}
              onChange={(id, item) => {
                if (id == null || id === '') {
                  setReverseAudit('');
                  setReverseTxId(null);
                  setReverseTxLabel('');
                  setReverseLookupError('');
                  return;
                }
                const auditNo = Number(id);
                setReverseAudit(String(auditNo));
                setReverseTxId(auditNo);
                setReverseTxLabel(item?.label || '');
                void applyReverseLookup(String(auditNo));
              }}
            />
          </FieldRow>
          {reverseLookupError ? <p className="rt">{reverseLookupError}</p> : null}
        </Modal>
      ) : null}

      {confirmTx ? (
        <Modal
          title="Confirm reverse"
          onClose={() => {
            if (!reverseBusy) setConfirmTx(null);
          }}
          width={480}
          footer={
            <>
              <button
                ref={reverseCancelRef}
                type="button"
                className="b ol"
                autoFocus
                disabled={reverseBusy}
                onClick={() => setConfirmTx(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="b bl"
                disabled={reverseBusy}
                onClick={() => void confirmReverse()}
              >
                Yes, reverse
              </button>
            </>
          }
        >
          <p>
            <b>Audit #</b> #{confirmTx.audit_no}
          </p>
          <p>
            <b>Date</b> {formatDateAU(confirmTx.date)}
          </p>
          <p>
            <b>Type</b> {confirmTx.type}
          </p>
          <p>
            <b>Contact</b> {confirmTx.contact_name || '–'}
          </p>
          <p>
            <b>Summary</b> {confirmTx.summary}
          </p>
          <p>
            <b>Amount</b>{' '}
            {confirmTx.type === 'Receipt'
              ? `+${formatMoney(confirmTx.amount_cents)}`
              : `−${formatMoney(confirmTx.amount_cents)}`}
          </p>
          {reverseEffect ? <p>{reverseEffect}</p> : null}
          <p>This cannot be undone from this screen.</p>
        </Modal>
      ) : null}
    </>
  );
}

function InvoicesView() {
  const activeBusinessId = useAppStore((s) => s.activeBusinessId);
  const businesses = useAppStore((s) => s.businesses);
  const refreshTick = useAppStore((s) => s.refreshTick);
  const accView = useAppStore((s) => s.accView);
  const setAccView = useAppStore((s) => s.setAccView);
  const tabs = useAppStore((s) => s.tabs);
  const setTab = useAppStore((s) => s.setTab);
  const showToast = useAppStore((s) => s.showToast);
  const bumpRefresh = useAppStore((s) => s.bumpRefresh);
  const [rows, setRows] = useState<Invoice[]>([]);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [loadingPage, setLoadingPage] = useState(false);
  const [stats, setStats] = useState({
    overdue: 0,
    due: 0,
    paid: 0,
    draft: 0,
    total_due_cents: 0,
  });
  const [preview, setPreview] = useState<string | null>(null);
  const [previewNo, setPreviewNo] = useState<string | null>(null);
  const [dateFilter, setDateFilter] = useState('');
  const [search, setSearch] = useState('');
  const [receiveOpen, setReceiveOpen] = useState(false);
  const [unpaid, setUnpaid] = useState<Invoice[]>([]);
  const [receiveSearch, setReceiveSearch] = useState('');
  const [selectedInv, setSelectedInv] = useState<string[]>([]);
  const [payDate, setPayDate] = useState(getTodayISO());
  const [savingPay, setSavingPay] = useState(false);
  const [previewSaving, setPreviewSaving] = useState(false);
  const [previewInv, setPreviewInv] = useState<Invoice | null>(null);
  const [issueOpen, setIssueOpen] = useState(false);
  const [issueDue, setIssueDue] = useState('');
  const [partialOpen, setPartialOpen] = useState(false);
  const [partialInvoice, setPartialInvoice] = useState<Invoice | null>(null);
  const [partialAmount, setPartialAmount] = useState('');
  const payLockRef = useRef(false);

  const tab = tabs.inv || 'Due';

  const invoiceQuery = (pageNo: number) =>
    withExactDate(
      { limit: TABLE_PAGE_SIZE, page: pageNo, status: tab, q: search.trim() },
      dateFilter
    );

  const reportQuery = () =>
    withExactDate({ status: tab, q: search.trim() }, dateFilter);

  const reportPeriodLabel = () => {
    const period = dateFilter ? `${tab}, ${formatDateAU(dateFilter)}` : tab;
    return search.trim() ? `${period}, search ${search.trim()}` : period;
  };

  const openReceivePayments = async () => {
    const rowsUnpaid = await window.api.invoices.listUnpaid(activeBusinessId);
    setUnpaid(rowsUnpaid);
    setSelectedInv([]);
    setReceiveSearch('');
    setPayDate(getTodayISO());
    setPartialOpen(false);
    setPartialInvoice(null);
    setPartialAmount('');
    setReceiveOpen(true);
  };

  const visibleUnpaid = unpaid.filter((inv) => {
    const q = receiveSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      inv.number.toLowerCase().includes(q) ||
      (inv.client_name || '').toLowerCase().includes(q)
    );
  });

  const refreshPreview = async (number: string) => {
    const [html, inv] = await Promise.all([
      window.api.documents.render('invoice', number, activeBusinessId),
      window.api.invoices.get(number, activeBusinessId),
    ]);
    setPreview(html);
    setPreviewNo(number);
    setPreviewInv(inv);
  };

  const saveReceivePayments = async () => {
    if (!selectedInv.length) {
      showToast('Tick at least one invoice');
      return;
    }
    if (payLockRef.current) return;
    payLockRef.current = true;
    setSavingPay(true);
    try {
      for (const number of selectedInv) {
        const res = await window.api.invoices.receivePayment(number, activeBusinessId, payDate);
        if (!res.ok) {
          showToast(res.error || 'Could not record payment');
          bumpRefresh();
          return;
        }
      }
      setReceiveOpen(false);
      bumpRefresh();
      showToast('Payment recorded');
    } finally {
      payLockRef.current = false;
      setSavingPay(false);
    }
  };

  const openPartialReceive = (inv: Invoice) => {
    setPartialInvoice(inv);
    setPartialAmount('');
    setPartialOpen(true);
  };

  const confirmPartialReceive = async () => {
    if (!partialInvoice || payLockRef.current) return;
    const parsed = parseAmountToCents(partialAmount);
    if (!parsed.ok || parsed.cents == null) {
      showToast(parsed.error || 'Enter a partial amount');
      return;
    }
    const balance = invoiceBalanceCents(partialInvoice);
    if (parsed.cents > balance) {
      showToast('Amount is more than the balance');
      return;
    }
    payLockRef.current = true;
    setSavingPay(true);
    try {
      const res = await window.api.invoices.receivePayment(
        partialInvoice.number,
        activeBusinessId,
        payDate,
        parsed.cents
      );
      if (!res.ok) {
        showToast(res.error || 'Could not record payment');
        return;
      }
      setPartialOpen(false);
      setReceiveOpen(false);
      bumpRefresh();
      if (previewNo === partialInvoice.number) {
        await refreshPreview(partialInvoice.number);
      }
      showToast('Payment recorded');
    } finally {
      payLockRef.current = false;
      setSavingPay(false);
    }
  };

  const downloadInvoiceCsv = async () => {
    const report = await window.api.invoices.listReport(activeBusinessId, reportQuery());
    downloadTextFile(
      'invoices-report.csv',
      buildInvoiceReportCsv(report.rows, { count: report.count, total_cents: report.total_cents })
    );
  };

  const downloadInvoicePdf = async () => {
    const report = await window.api.invoices.listReport(activeBusinessId, reportQuery());
    const branch = businesses.find((b) => b.id === activeBusinessId);
    const businessName = branch?.name || 'Invoices';
    const html = buildInvoiceReportHtml({
      businessName,
      branch,
      periodLabel: reportPeriodLabel(),
      generatedDate: getTodayISO(),
      rows: report.rows,
      totals: { count: report.count, total_cents: report.total_cents },
    });
    const res = await window.api.documents.savePdf(html, 'invoices-report.pdf', {
      landscape: true,
    });
    if (!res.ok && res.error) showToast(res.error);
  };

  useEffect(() => {
    setPage(1);
  }, [activeBusinessId, tab, dateFilter, search]);

  useEffect(() => {
    void (async () => {
      setLoadingPage(true);
      try {
        const [pg, st] = await Promise.all([
          window.api.invoices.listPage(activeBusinessId, invoiceQuery(page)),
          window.api.invoices.stats(activeBusinessId),
        ]);
        setRows(pg.rows);
        setTotal(pg.total ?? pg.rows.length);
        setStats(st);
      } finally {
        setLoadingPage(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeBusinessId, refreshTick, tab, dateFilter, search, page]);

  const openInv = async (n: string) => {
    await refreshPreview(n);
  };

  if (accView.kind === 'addInvoice') {
    return (
      <AddInvoiceForm
        editInvoiceNumber={accView.editInvoiceNumber}
        onBack={() => setAccView({ kind: 'list' })}
        onOpenDraft={(invoiceNumber) => {
          setAccView({ kind: 'list' });
          setTab('inv', 'Draft');
          void openInv(invoiceNumber);
        }}
      />
    );
  }

  return (
    <>
      <div className="row">
        <h1 className="ti" style={{ margin: 0 }}>
          Invoices
        </h1>
        <StatBoxes
          items={[
            {
              value: stats.overdue,
              label: 'overdue',
              colour: 'r',
              onClick: () => setTab('inv', 'Overdue'),
            },
            {
              value: stats.due,
              label: 'due',
              colour: 'o',
              onClick: () => setTab('inv', 'Due'),
            },
            {
              value: stats.paid,
              label: 'paid',
              colour: 'g',
              onClick: () => setTab('inv', 'Paid'),
            },
            {
              value: stats.draft,
              label: 'draft',
              colour: 'n',
              onClick: () => setTab('inv', 'Draft'),
            },
            {
              value: formatMoney(stats.total_due_cents),
              label: 'total due',
              colour: 'b',
            },
          ]}
        />
      </div>
      <div className="row">
        <button
          type="button"
          className="b st"
          onClick={() => setAccView({ kind: 'addInvoice' })}
        >
          Add Invoices
        </button>
        <button type="button" className="b st" onClick={() => void openReceivePayments()}>
          Receive Payments
        </button>
        <ActionsMenu
          label="Download report ▾"
          items={[
            { label: 'PDF', onClick: () => void downloadInvoicePdf() },
            { label: 'CSV', onClick: () => void downloadInvoiceCsv() },
          ]}
        />
      </div>
      <Tabs
        items={['Due', 'Overdue', 'Partially paid', 'Paid', 'Draft']}
        active={tab}
        onChange={(v) => setTab('inv', v)}
      />
      <div className="row" style={{ marginTop: 8 }}>
        <DateFilterBar value={dateFilter} onChange={setDateFilter} hint="Issue date" />
        <span className="sp" />
        <ListSearch value={search} onChange={setSearch} placeholder="Search invoices..." />
      </div>
      <DataTable
        headers={['Invoice #', 'Client', 'Property', 'Ref', 'Due', 'Status', '>Amount', '>Balance']}
        rows={rows.map((i) => {
          const st = invStatus(i);
          return {
            key: i.number,
            onClick: () => void openInv(i.number),
            cells: [
              i.number,
              i.client_name || '–',
              i.property_address?.split(',')[0] || '–',
              i.reference,
              formatDueDate(i.due_date),
              <Pill key="s" label={st} />,
              <b key="a" className={invoiceIsFullyPaid(i) ? 'gn' : st === 'Overdue' ? 'rt' : ''}>
                {formatMoney(i.total_cents)}
              </b>,
              formatMoney(invoiceBalanceCents(i)),
            ],
          };
        })}
      />
      <TablePager
        page={page}
        pageSize={TABLE_PAGE_SIZE}
        total={total}
        disabled={loadingPage}
        onChange={setPage}
      />

      {preview && previewNo ? (
        <Modal
          title=""
          onClose={() => {
            setPreview(null);
            setPreviewInv(null);
          }}
          width={760}
          footer={
            <>
              <span>
                {previewInv && !previewInv.is_draft && !invoiceIsFullyPaid(previewInv) ? (
                  <>
                    <button
                      type="button"
                      className="b bl"
                      disabled={previewSaving}
                      onClick={async () => {
                        if (payLockRef.current) return;
                        payLockRef.current = true;
                        setPreviewSaving(true);
                        try {
                          const res = await window.api.invoices.receivePayment(
                            previewNo,
                            activeBusinessId,
                            getTodayISO()
                          );
                          if (!res.ok) {
                            showToast(res.error || 'Could not record payment');
                            return;
                          }
                          bumpRefresh();
                          await refreshPreview(previewNo);
                          showToast('Payment recorded');
                        } finally {
                          payLockRef.current = false;
                          setPreviewSaving(false);
                        }
                      }}
                    >
                      Fully receive
                    </button>{' '}
                    <button
                      type="button"
                      className="b"
                      disabled={previewSaving}
                      onClick={() => openPartialReceive(previewInv)}
                    >
                      Partially receive
                    </button>
                  </>
                ) : null}{' '}
                {previewInv?.is_draft ? (
                  <>
                    <button
                      type="button"
                      className="b st"
                      onClick={() => {
                        setPreview(null);
                        setAccView({ kind: 'addInvoice', editInvoiceNumber: previewNo });
                      }}
                    >
                      Edit invoice
                    </button>{' '}
                    <button
                      type="button"
                      className="b"
                      onClick={() => {
                        bumpRefresh();
                        showToast('Saved as draft');
                      }}
                    >
                      Save as draft
                    </button>{' '}
                    <button
                      type="button"
                      className="b bl"
                      onClick={() => {
                        const dueOk = isDueDateOnOrAfter(previewInv.issue_date, previewInv.due_date);
                        setIssueDue(dueOk ? previewInv.due_date : '');
                        setIssueOpen(true);
                      }}
                    >
                      Issue invoice
                    </button>
                  </>
                ) : null}
              </span>
              <span>
                <button
                  type="button"
                  className="b"
                  onClick={() => void window.api.documents.print(preview)}
                >
                  Print
                </button>{' '}
                <button
                  type="button"
                  className="b"
                  onClick={() =>
                    void window.api.documents.savePdf(preview, `invoice-${previewNo}.pdf`, {
                      pageNumbers: false,
                    })
                  }
                >
                  Save as PDF
                </button>
              </span>
            </>
          }
        >
          <div dangerouslySetInnerHTML={{ __html: preview }} />
        </Modal>
      ) : null}

      {issueOpen && previewInv && previewNo ? (
        <Modal
          title="Issue invoice"
          onClose={() => setIssueOpen(false)}
          width={420}
          footer={
            <>
              <button type="button" className="b ol" onClick={() => setIssueOpen(false)}>
                Cancel
              </button>
              <button
                type="button"
                className="b bl"
                disabled={previewSaving}
                onClick={async () => {
                  if (!issueDue || !isDueDateOnOrAfter(previewInv.issue_date, issueDue)) {
                    showToast('Due date cannot be before the invoice date.');
                    return;
                  }
                  setPreviewSaving(true);
                  try {
                    const res = await window.api.invoices.markIssued(
                      previewNo,
                      activeBusinessId,
                      issueDue
                    );
                    if (!res.ok) {
                      showToast(res.error || 'Could not issue invoice');
                      return;
                    }
                    setIssueOpen(false);
                    bumpRefresh();
                    await refreshPreview(previewNo);
                    showToast(`Invoice ${previewNo} issued`);
                  } finally {
                    setPreviewSaving(false);
                  }
                }}
              >
                Issue invoice
              </button>
            </>
          }
        >
          <p>
            Issue invoice {previewNo}? A due date on or after {formatDateAU(previewInv.issue_date)} is
            required.
          </p>
          <FieldRow label="Due date">
            <DateField
              ariaLabel="Due date"
              value={issueDue}
              min={previewInv.issue_date}
              onChange={setIssueDue}
            />
          </FieldRow>
        </Modal>
      ) : null}

      {receiveOpen ? (
        <Modal
          title="Receive Payments"
          onClose={() => {
            if (!savingPay) setReceiveOpen(false);
          }}
          width={820}
          footer={
            <>
              <button
                type="button"
                className="b ol"
                disabled={savingPay}
                onClick={() => setReceiveOpen(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="b"
                disabled={savingPay}
                onClick={() => {
                  if (selectedInv.length !== 1) {
                    showToast('Tick exactly one invoice');
                    return;
                  }
                  const inv = unpaid.find((row) => row.number === selectedInv[0]);
                  if (!inv) {
                    showToast('Tick exactly one invoice');
                    return;
                  }
                  openPartialReceive(inv);
                }}
              >
                Partially received
              </button>
              <button
                type="button"
                className="b bl"
                disabled={savingPay}
                onClick={() => void saveReceivePayments()}
              >
                {savingPay ? 'Saving…' : 'Fully received'}
              </button>
            </>
          }
        >
          <FieldRow label="Payment date">
            <DateField
              ariaLabel="Payment date"
              value={payDate}
              onChange={(iso) => setPayDate(iso || getTodayISO())}
            />
          </FieldRow>
          <FieldRow label="Search">
            <input
              className="in"
              placeholder="Invoice number or client"
              aria-label="Search unpaid invoices"
              value={receiveSearch}
              onChange={(e) => setReceiveSearch(e.target.value)}
            />
          </FieldRow>
          {visibleUnpaid.length ? (
            <div style={{ maxHeight: 320, overflow: 'auto' }}>
              <DataTable
                headers={['', 'Invoice #', 'Client', 'Due', '>Amount', '>Balance']}
                rows={visibleUnpaid.map((inv) => ({
                  key: inv.number,
                  cells: [
                    <input
                      key="c"
                      type="checkbox"
                      className="ck"
                      checked={selectedInv.includes(inv.number)}
                      onChange={(e) => {
                        setSelectedInv((cur) =>
                          e.target.checked
                            ? [...cur, inv.number]
                            : cur.filter((n) => n !== inv.number)
                        );
                      }}
                    />,
                    inv.number,
                    inv.client_name || '–',
                    formatDueDate(inv.due_date),
                    formatMoney(inv.total_cents),
                    formatMoney(invoiceBalanceCents(inv)),
                  ],
                }))}
              />
            </div>
          ) : (
            <p className="mu">No unpaid invoices</p>
          )}
        </Modal>
      ) : null}

      {partialOpen && partialInvoice ? (
        <Modal
          title="Partially received"
          onClose={() => {
            if (!savingPay) setPartialOpen(false);
          }}
          width={480}
          footer={
            <>
              <button
                type="button"
                className="b ol"
                disabled={savingPay}
                onClick={() => setPartialOpen(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="b bl"
                disabled={savingPay}
                onClick={() => void confirmPartialReceive()}
              >
                Confirm
              </button>
            </>
          }
        >
          <p>
            <b>Total</b> {formatMoney(partialInvoice.total_cents)}
          </p>
          <p>
            <b>Already received</b> {formatMoney(invoicePaidCents(partialInvoice))}
          </p>
          <p>
            <b>Balance</b> {formatMoney(invoiceBalanceCents(partialInvoice))}
          </p>
          <FieldRow label="Enter partial amount">
            <input
              className="in"
              aria-label="Enter partial amount"
              value={partialAmount}
              onChange={(e) => {
                if (isNegativeTypedValue(e.target.value)) return;
                setPartialAmount(e.target.value);
              }}
              onPaste={(e) => {
                if (pastedTextIsNegative(e.clipboardData.getData('text'))) e.preventDefault();
              }}
            />
          </FieldRow>
          <p>
            <b>Balance after payment</b>{' '}
            {formatMoney(
              Math.max(
                0,
                invoiceBalanceCents(partialInvoice) -
                  (parseAmountToCents(partialAmount).cents || 0)
              )
            )}
          </p>
        </Modal>
      ) : null}
    </>
  );
}

function chartCategoryLabel(a: {
  mnemonic?: string | null;
  number: number;
  name: string;
}): string {
  return `${(a.mnemonic || '').trim() || a.number} — ${a.name}`;
}

function AddInvoiceForm({
  onBack,
  onOpenDraft,
  editInvoiceNumber,
}: {
  onBack: () => void;
  onOpenDraft?: (invoiceNumber: string) => void;
  editInvoiceNumber?: string;
}) {
  const activeBusinessId = useAppStore((s) => s.activeBusinessId);
  const settings = useAppStore((s) => s.settings);
  const showToast = useAppStore((s) => s.showToast);
  const bumpRefresh = useAppStore((s) => s.bumpRefresh);
  const [properties, setProperties] = useState<Property[]>([]);
  const [taxCodes, setTaxCodes] = useState<TaxCode[]>([]);
  const [chartAccounts, setChartAccounts] = useState<
    Array<{
      id: number;
      number: number;
      name: string;
      type: string;
      mnemonic?: string | null;
      descriptions?: string[];
      description_presets?: ChartAccountDescriptionPreset[];
    }>
  >([]);
  const [contactMode, setContactMode] = useState<'Owner' | 'Company'>('Owner');
  const [clientId, setClientId] = useState(0);
  const [clientLabel, setClientLabel] = useState('');
  const [chartAccountId, setChartAccountId] = useState(0);
  const [chartAccountLabel, setChartAccountLabel] = useState('');
  const [nextInvoiceNo, setNextInvoiceNo] = useState('');
  const [propertyId, setPropertyId] = useState<number | null>(null);
  const [clientAddress, setClientAddress] = useState('');
  const [clientMobile, setClientMobile] = useState('');
  const [showClientAddress, setShowClientAddress] = useState(true);
  const [showMobile, setShowMobile] = useState(true);
  const [showBuildingName, setShowBuildingName] = useState(true);
  const [showPropertyAddress, setShowPropertyAddress] = useState(true);
  const [date, setDate] = useState(getTodayISO());
  const [dueDate, setDueDate] = useState('');
  const [details, setDetails] = useState('');
  const [reference, setReference] = useState('');
  const [taxInc, setTaxInc] = useState(settings?.default_price_mode !== 'exclusive');
  const [lines, setLines] = useState([
    {
      description: '',
      quantity: 1 as string | number,
      unit_price: '',
      tax_code_id: 0 as number,
      line_mode: 'qty' as 'qty' | 'hrs',
    },
  ]);

  const loadClients = useMemo(
    () =>
      makeContactLoadPage(activeBusinessId, {
        type: 'Client',
        pickerMode: contactMode === 'Company' ? 'company' : 'owner',
      }),
    [activeBusinessId, contactMode]
  );

  const loadChartAccounts = useMemo(
    () => makeChartAccountLoadPage(activeBusinessId, { type: 'Income' }),
    [activeBusinessId]
  );

  const clientProperties = useMemo(() => {
    if (!clientId) return properties;
    return properties.filter((p) => p.owner_contact_id === clientId);
  }, [properties, clientId]);

  useEffect(() => {
    void (async () => {
      const [p, t, accounts] = await Promise.all([
        window.api.properties.list(activeBusinessId),
        window.api.tax.listCodes(),
        window.api.portfolio.listAccounts(activeBusinessId),
      ]);
      setProperties(p);
      setTaxCodes(t.filter((x) => x.active));
      const income = accounts.filter((a: { type: string }) => a.type === 'Income');
      setChartAccounts(income);
      if (!editInvoiceNumber && income[0] && !chartAccountId) {
        setChartAccountId(income[0].id);
        setChartAccountLabel(chartCategoryLabel(income[0]));
        const presets = income[0].description_presets || [];
        const presetTextsList = presetTexts(presets);
        if (presetTextsList[0]) {
          const gstRate =
            (t.find((x) => x.name === 'GST')?.rate_pct ?? Number(settings?.gst_pct)) || 10;
          setLines((ls) =>
            ls.map((line) =>
              line.description.trim()
                ? line
                : {
                    ...line,
                    description: nextInvoiceLineDescription('', [], presetTextsList),
                    unit_price: unitPriceForNewDefaultLine(presets, taxInc, Number(gstRate)),
                  }
            )
          );
        }
      }
      const gst = t.find((x) => x.name === 'GST') || t[0];
      if (gst && !editInvoiceNumber) setLines((ls) => ls.map((l) => ({ ...l, tax_code_id: gst.id })));
      if (editInvoiceNumber) {
        const inv = await window.api.invoices.get(editInvoiceNumber, activeBusinessId);
        if (inv && inv.is_draft) {
          const mode = inv.contact_mode === 'Company' ? 'Company' : 'Owner';
          setContactMode(mode);
          setClientId(inv.client_id);
          setClientLabel(
            mode === 'Company'
              ? inv.client_company || ''
              : [inv.client_first_name, inv.client_last_name].filter(Boolean).join(' ')
          );
          setPropertyId(inv.property_id);
          setShowClientAddress(inv.show_client_address !== 0);
          setShowMobile(inv.show_mobile !== 0);
          setShowBuildingName(inv.show_building_name !== 0);
          setShowPropertyAddress(inv.show_property_address !== 0);
          setDate(inv.issue_date);
          setDueDate(inv.due_date || '');
          setReference(inv.reference || '');
          setTaxInc(inv.price_mode !== 'exclusive');
          if (inv.chart_account_id) {
            const acc = income.find((a: { id: number }) => a.id === inv.chart_account_id);
            setChartAccountId(inv.chart_account_id);
            setChartAccountLabel(acc ? chartCategoryLabel(acc) : '');
          }
          const invLines = inv.lines || [];
          if (invLines.length) {
            setLines(
              invLines.map((l) => ({
                description: l.description,
                quantity: l.quantity,
                unit_price: (l.unit_price_cents / 100).toFixed(2),
                tax_code_id: l.tax_code_id || gst?.id || 0,
                line_mode: l.line_mode === 'hrs' ? 'hrs' : 'qty',
              }))
            );
          }
        }
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeBusinessId, editInvoiceNumber]);

  useEffect(() => {
    if (editInvoiceNumber) {
      setNextInvoiceNo(editInvoiceNumber);
      return;
    }
    if (!chartAccountId) {
      setNextInvoiceNo('');
      return;
    }
    void window.api.invoices
      .previewCategoryNumber(activeBusinessId, chartAccountId)
      .then((res) => setNextInvoiceNo(res.ok && res.number ? res.number : ''));
  }, [activeBusinessId, chartAccountId, editInvoiceNumber]);

  useEffect(() => {
    if (!clientId) {
      setClientAddress('');
      setClientMobile('');
      return;
    }
    let cancelled = false;
    void window.api.contacts.get(clientId).then((contact) => {
      if (cancelled) return;
      setClientAddress(contact?.billing_address || '');
      setClientMobile(contact?.mobile || '');
    });
    return () => {
      cancelled = true;
    };
  }, [clientId]);

  const selectedProperty = properties.find((property) => property.id === propertyId);
  const clientAddressEmpty = !clientAddress.trim();
  const clientMobileEmpty = !clientMobile.trim();
  const buildingNameEmpty = !propertyId || !String(selectedProperty?.building_name || '').trim();
  const propertyAddressEmpty = !propertyId || !String(selectedProperty?.address || '').trim();

  const priceMode: PriceMode = taxInc ? 'inclusive' : 'exclusive';
  const defaultGstRate =
    (taxCodes.find((t) => t.name === 'GST')?.rate_pct ?? Number(settings?.gst_pct)) || 10;

  const accountPresets = (accountId: number): ChartAccountDescriptionPreset[] =>
    chartAccounts.find((account) => account.id === accountId)?.description_presets || [];

  useEffect(() => {
    if (editInvoiceNumber) return;
    setLines((ls) =>
      ls.map((line) => {
        const presets = accountPresets(chartAccountId);
        const code = taxCodes.find((t) => t.id === line.tax_code_id);
        const rate = code?.rate_pct ?? defaultGstRate;
        if (!lineUnitPriceMatchesPresetAnyMode(line.unit_price, line.description, presets, Number(rate))) {
          return line;
        }
        const preset = findDescriptionPreset(presets, line.description);
        if (!preset || preset.unit_price_cents == null) return line;
        return {
          ...line,
          unit_price: formatPresetUnitPriceField(preset.unit_price_cents, taxInc, Number(rate)),
        };
      })
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps -- refresh preset display when tax mode changes
  }, [taxInc, editInvoiceNumber]);

  const computed = lines.map((l) => {
    const code = taxCodes.find((t) => t.id === l.tax_code_id);
    const rate = code?.rate_pct ?? (settings?.gst_pct || 10);
    const unit = Math.round(Number(l.unit_price || 0) * 100);
    return {
      ...l,
      unit_price_cents: unit,
      ...calcDocumentLine(Number(l.quantity) || 0, unit, Number(rate) || 0, priceMode),
      rate_used: Number(rate) || 0,
    };
  });
  const totals = sumDocumentLines(
    computed.map((l) => ({
      description: l.description,
      quantity: Number(l.quantity) || 0,
      unit_price_cents: l.unit_price_cents,
      tax_code_id: l.tax_code_id,
      rate_used: l.rate_used,
      net_cents: l.net_cents,
      gst_cents: l.gst_cents,
      total_cents: l.total_cents,
    }))
  );

  const save = async () => {
    if (!clientId) {
      showToast('Choose a client');
      return;
    }
    if (!chartAccountId) {
      showToast('Choose a chart of accounts category');
      return;
    }
    if (!dueDate || !isDueDateOnOrAfter(date, dueDate)) {
      showToast('Due date cannot be before the invoice date.');
      return;
    }
    const payloadLines = computed
      .filter((l) => l.description.trim())
      .map((l) => ({
        description: l.description || details || '',
        quantity: Number(l.quantity) || 1,
        unit_price_cents: l.unit_price_cents,
        tax_code_id: l.tax_code_id || null,
        line_mode: l.line_mode === 'hrs' ? ('hrs' as const) : ('qty' as const),
      }));
    let res: { ok: boolean; error?: string; invoice?: { number?: string } };
    try {
      res = editInvoiceNumber
        ? await window.api.invoices.update(editInvoiceNumber, activeBusinessId, {
            client_id: clientId,
            property_id: propertyId,
            issue_date: date,
            due_date: dueDate,
            price_mode: priceMode,
            chart_account_id: chartAccountId,
            contact_mode: contactMode,
            show_client_address: showClientAddress ? 1 : 0,
            show_mobile: showMobile ? 1 : 0,
            show_building_name: showBuildingName ? 1 : 0,
            show_property_address: showPropertyAddress ? 1 : 0,
            reference,
            lines: payloadLines,
          })
        : await window.api.invoices.create({
            business_id: activeBusinessId,
            client_id: clientId,
            property_id: propertyId,
            issue_date: date,
            due_date: dueDate,
            price_mode: priceMode,
            is_draft: true,
            chart_account_id: chartAccountId,
            contact_mode: contactMode,
            show_client_address: showClientAddress ? 1 : 0,
            show_mobile: showMobile ? 1 : 0,
            show_building_name: showBuildingName ? 1 : 0,
            show_property_address: showPropertyAddress ? 1 : 0,
            reference,
            lines: payloadLines,
          });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not save';
      showToast(message || 'Could not save');
      if (/sign in required/i.test(message)) {
        useAppStore.getState().showSessionLocked();
      }
      return;
    }
    if (!res.ok) {
      showToast(res.error || 'Could not save');
      return;
    }
    bumpRefresh();
    const savedNo = res.invoice?.number || editInvoiceNumber || '';
    if (savedNo && onOpenDraft) {
      showToast(`Invoice ${savedNo} saved as Draft`);
      onOpenDraft(savedNo);
    }
  };

  // Single-line shortcut: details + amount fills first line
  useEffect(() => {
    if (details && lines.length === 1 && !lines[0].description) {
      setLines([{ ...lines[0], description: details }]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [details]);

  return (
    <>
      <h1 className="ti">{editInvoiceNumber ? 'Edit Invoice' : 'Add Invoice'}</h1>
      <p className="mu">Invoices</p>
      <div className="form-wide inv-form">
        <FieldRow label="Date">
          <DateField ariaLabel="Invoice date" value={date} onChange={setDate} />
        </FieldRow>
        <FieldRow label="Due date">
          <DateField ariaLabel="Due date" value={dueDate} min={date} onChange={setDueDate} />
        </FieldRow>
        <FieldRow label="Contact">
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', width: '100%' }}>
            <Segmented
              options={['Owner', 'Company']}
              value={contactMode}
              onChange={(v) => {
                setContactMode(v as 'Owner' | 'Company');
                setClientId(0);
                setClientLabel('');
                setPropertyId(null);
              }}
            />
            <div style={{ flex: 1, minWidth: 0 }}>
              <AsyncSelect
                value={clientId || null}
                selectedLabel={clientLabel}
                placeholder={
                  contactMode === 'Company' ? 'Search companies…' : 'Search owners…'
                }
                loadPage={loadClients}
                onChange={(id, item) => {
                  setClientId(id ? Number(id) : 0);
                  setClientLabel(item?.label || '');
                  setPropertyId(null);
                }}
              />
            </div>
          </div>
        </FieldRow>
        <FieldRow label="Category">
          <AsyncSelect
            value={chartAccountId || null}
            selectedLabel={chartAccountLabel}
            placeholder="Search chart of accounts by code or name…"
            loadPage={loadChartAccounts}
            onChange={(id, item) => {
              const nextId = id ? Number(id) : 0;
              const previous = chartAccounts.find((account) => account.id === chartAccountId);
              const next = chartAccounts.find((account) => account.id === nextId);
              setChartAccountId(nextId);
              setChartAccountLabel(item?.label || '');
              setLines((ls) =>
                ls.map((line) => {
                  if (editInvoiceNumber) {
                    return {
                      ...line,
                      description: nextInvoiceLineDescription(
                        line.description,
                        presetTexts(previous?.description_presets || []),
                        presetTexts(next?.description_presets || [])
                      ),
                    };
                  }
                  const prevPresets = previous?.description_presets || [];
                  const nextPresets = next?.description_presets || [];
                  const nextDescription = nextInvoiceLineDescription(
                    line.description,
                    presetTexts(prevPresets),
                    presetTexts(nextPresets)
                  );
                  const code = taxCodes.find((tc) => tc.id === line.tax_code_id);
                  const rate = code?.rate_pct ?? defaultGstRate;
                  return {
                    ...line,
                    description: nextDescription,
                    unit_price: nextInvoiceLineUnitPrice(
                      line.unit_price,
                      line.description,
                      nextDescription,
                      prevPresets,
                      nextPresets,
                      taxInc,
                      Number(rate)
                    ),
                  };
                })
              );
            }}
          />
        </FieldRow>
        {nextInvoiceNo ? (
          <p className="mu" style={{ marginTop: -4 }}>
            {editInvoiceNumber ? 'Invoice number' : 'Next invoice number'}: <b>{nextInvoiceNo}</b>
          </p>
        ) : null}
        <FieldRow label="Property">
          <select
            className="in"
            value={propertyId || ''}
            onChange={(e) => setPropertyId(e.target.value ? Number(e.target.value) : null)}
          >
            <option value="">None</option>
            {clientProperties.map((p) => (
              <option key={p.id} value={p.id}>
                {p.address}
              </option>
            ))}
          </select>
        </FieldRow>
        <FieldRow label="Show under To">
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <label>
              <input type="checkbox" checked disabled /> Name (Owner or Company, as chosen)
            </label>
            <label>
              <input
                type="checkbox"
                checked={showClientAddress}
                disabled={clientAddressEmpty}
                onChange={(e) => setShowClientAddress(e.target.checked)}
              />{' '}
              Client address
            </label>
            <label>
              <input
                type="checkbox"
                checked={showMobile}
                disabled={clientMobileEmpty}
                onChange={(e) => setShowMobile(e.target.checked)}
              />{' '}
              Mobile
            </label>
            <label>
              <input
                type="checkbox"
                checked={showBuildingName}
                disabled={buildingNameEmpty}
                onChange={(e) => setShowBuildingName(e.target.checked)}
              />{' '}
              Building name
            </label>
            <label>
              <input
                type="checkbox"
                checked={showPropertyAddress}
                disabled={propertyAddressEmpty}
                onChange={(e) => setShowPropertyAddress(e.target.checked)}
              />{' '}
              Property address
            </label>
          </div>
        </FieldRow>
        <FieldRow label="Reference">
          <input
            className="in"
            value={reference}
            onChange={(e) => setReference(e.target.value)}
            placeholder="Optional"
          />
        </FieldRow>
        <p>
          <label>
            <input type="checkbox" checked={taxInc} onChange={(e) => setTaxInc(e.target.checked)} />{' '}
            Tax inc
          </label>
        </p>
        <div className="inv-lines">
          <div className="inv-lines-head">
            <span>Description</span>
            <span>
              {lines.every((l) => l.line_mode === 'hrs')
                ? 'Hrs'
                : lines.every((l) => l.line_mode !== 'hrs')
                  ? 'Qty'
                  : 'Qty / Hrs'}
            </span>
            <span>
              {lines.every((l) => l.line_mode === 'hrs')
                ? 'Hourly rate'
                : lines.every((l) => l.line_mode !== 'hrs')
                  ? 'Unit price'
                  : 'Unit price / Rate'}
            </span>
            <span>Tax</span>
            <span className="amt">Amount</span>
            <span />
            <span />
          </div>
          {lines.map((l, i) => (
            <div className="inv-line" key={i}>
              <div>
                <DescriptionCombobox
                  value={l.description}
                  options={
                    chartAccounts.find((account) => account.id === chartAccountId)?.descriptions || []
                  }
                  onChange={(description) => {
                    const presets = accountPresets(chartAccountId);
                    const code = taxCodes.find((t) => t.id === l.tax_code_id);
                    const rate = code?.rate_pct ?? defaultGstRate;
                    const next = [...lines];
                    next[i] = {
                      ...l,
                      description,
                      unit_price: editInvoiceNumber
                        ? l.unit_price
                        : nextInvoiceLineUnitPrice(
                            l.unit_price,
                            l.description,
                            description,
                            presets,
                            presets,
                            taxInc,
                            Number(rate)
                          ),
                    };
                    setLines(next);
                  }}
                />
              </div>
              <NonNegativeInput
                ariaLabel="Quantity"
                value={l.quantity}
                onValue={(value) => {
                  const next = [...lines];
                  next[i] = { ...l, quantity: value };
                  setLines(next);
                }}
              />
              <NonNegativeInput
                ariaLabel="Unit price"
                value={l.unit_price}
                onValue={(value) => {
                  const next = [...lines];
                  next[i] = { ...l, unit_price: value };
                  setLines(next);
                }}
              />
              <select
                className="in"
                value={l.tax_code_id}
                onChange={(e) => {
                  const next = [...lines];
                  next[i] = { ...l, tax_code_id: Number(e.target.value) };
                  setLines(next);
                }}
              >
                {taxCodes.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
              <span className="amt">{formatMoney(computed[i]?.total_cents || 0)}</span>
              <Segmented
                options={['Quantity', 'Hours']}
                value={l.line_mode === 'hrs' ? 'Hours' : 'Quantity'}
                onChange={(v) => {
                  const next = [...lines];
                  next[i] = { ...l, line_mode: v === 'Hours' ? 'hrs' : 'qty' };
                  setLines(next);
                }}
              />
              <button
                type="button"
                className="b ol inv-line-rm"
                onClick={() => setLines(lines.filter((_, j) => j !== i))}
              >
                ✕
              </button>
            </div>
          ))}
        </div>
        <button
          type="button"
          className="b ol"
          onClick={() =>
            (() => {
              const presets = accountPresets(chartAccountId);
              const gstId = taxCodes.find((t) => t.name === 'GST')?.id || 0;
              const gstRate =
                taxCodes.find((t) => t.id === gstId)?.rate_pct ?? defaultGstRate;
              setLines([
                ...lines,
                {
                  description: presets[0]?.description || '',
                  quantity: 1 as string | number,
                  unit_price: editInvoiceNumber
                    ? ''
                    : unitPriceForNewDefaultLine(presets, taxInc, Number(gstRate)),
                  tax_code_id: gstId,
                  line_mode: 'qty' as const,
                },
              ]);
            })()
          }
        >
          Add line
        </button>
        <div style={{ background: 'var(--hv)', borderRadius: 8, padding: 12, marginTop: 12 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <span>Subtotal (before GST)</span>
            <b>{formatMoney(totals.net_cents)}</b>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <span>GST</span>
            <b>{formatMoney(totals.gst_cents)}</b>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <span>Total</span>
            <b>{formatMoney(totals.total_cents)}</b>
          </div>
        </div>
        <div className="row" style={{ marginTop: 14 }}>
          <button type="button" className="b pl" onClick={() => void save()}>
            View Draft & Edit
          </button>
          <button type="button" className="b ol" onClick={onBack}>
            Back
          </button>
        </div>
      </div>
    </>
  );
}

function BillsView() {
  const activeBusinessId = useAppStore((s) => s.activeBusinessId);
  const refreshTick = useAppStore((s) => s.refreshTick);
  const accView = useAppStore((s) => s.accView);
  const setAccView = useAppStore((s) => s.setAccView);
  const tabs = useAppStore((s) => s.tabs);
  const setTab = useAppStore((s) => s.setTab);
  const showToast = useAppStore((s) => s.showToast);
  const bumpRefresh = useAppStore((s) => s.bumpRefresh);
  const [rows, setRows] = useState<Bill[]>([]);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [loadingPage, setLoadingPage] = useState(false);
  const [stats, setStats] = useState({
    overdue: 0,
    due: 0,
    paid: 0,
    total_due_cents: 0,
  });
  const [checked, setChecked] = useState<number[]>([]);
  const [detailBill, setDetailBill] = useState<Bill | null>(null);
  const [search, setSearch] = useState('');
  const [period, setPeriod] = useState('All');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const revealBillRef = useRef<number | null>(null);
  const revealPageRef = useRef<number | null>(null);

  const tab = tabs.bl === 'Paid' ? 'Paid' : 'Due';
  const today = getTodayISO();

  const applyPeriod = (next: string) => {
    setPeriod(next);
    const bounds = billPeriodBounds(next, today);
    setFromDate(bounds.from);
    setToDate(bounds.to);
  };

  const applyFromDate = (value: string) => {
    const next = orderedBillDates(value, toDate);
    setFromDate(next.from);
    setToDate(next.to);
    setPeriod('All');
  };

  const applyToDate = (value: string) => {
    const next = orderedBillDates(fromDate, value);
    setFromDate(next.from);
    setToDate(next.to);
    setPeriod('All');
  };

  const clearDates = () => {
    setFromDate('');
    setToDate('');
    setPeriod('All');
  };

  const billQuery = (pageNo: number) => {
    const q: Record<string, unknown> = {
      limit: TABLE_PAGE_SIZE,
      page: pageNo,
      status: tab,
      dateField: 'due',
      q: search.trim(),
    };
    if (fromDate) q.dateFrom = fromDate;
    if (toDate) q.dateTo = toDate;
    return q;
  };

  useEffect(() => {
    if (revealPageRef.current != null) {
      setPage(revealPageRef.current);
      revealPageRef.current = null;
      return;
    }
    setPage(1);
  }, [activeBusinessId, tab, search, period, fromDate, toDate]);

  const revealSavedBill = async (billNo: number) => {
    const [loc, bill] = await Promise.all([window.api.bills.locate(billNo), window.api.bills.get(billNo)]);
    if (!loc.ok || !loc.tab || !loc.page || !bill) return;
    const datesHide = billHiddenByDates(bill.due_date, fromDate, toDate);
    const nextFrom = datesHide ? '' : fromDate;
    const nextTo = datesHide ? '' : toDate;
    let pageNo = loc.page;
    if (nextFrom || nextTo) {
      pageNo = 1;
      for (let n = 1; n < 10000; n += 1) {
        const pg = await window.api.bills.listPage(activeBusinessId, {
          limit: TABLE_PAGE_SIZE,
          page: n,
          status: loc.tab,
          dateField: 'due',
          dateFrom: nextFrom || undefined,
          dateTo: nextTo || undefined,
        });
        if (pg.rows.some((row) => row.bill_no === billNo)) {
          pageNo = n;
          break;
        }
        if (n * TABLE_PAGE_SIZE >= (pg.total ?? 0)) break;
      }
    }
    const pageResetComing = Boolean(search) || datesHide || tab !== loc.tab;
    if (tab === loc.tab && !pageResetComing) {
      setPage(pageNo);
      return;
    }
    revealPageRef.current = pageNo;
    setSearch('');
    if (datesHide) {
      setFromDate('');
      setToDate('');
      setPeriod('All');
    }
    setTab('bl', loc.tab);
  };

  useEffect(() => {
    void (async () => {
      setLoadingPage(true);
      try {
        const [pg, st] = await Promise.all([
          window.api.bills.listPage(activeBusinessId, billQuery(page)),
          window.api.bills.stats(activeBusinessId),
        ]);
        setRows(pg.rows);
        setTotal(pg.total ?? pg.rows.length);
        setStats(st);
        setChecked([]);
      } finally {
        setLoadingPage(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeBusinessId, refreshTick, tab, search, period, fromDate, toDate, page]);

  if (accView.kind === 'addBill') {
    return (
      <AddBillForm
        onBack={() => {
          setAccView({ kind: 'list' });
          if (revealBillRef.current) void revealSavedBill(revealBillRef.current);
        }}
        onSaved={(billNo) => {
          revealBillRef.current = billNo;
        }}
      />
    );
  }

  return (
    <>
      <div className="row">
        <h1 className="ti" style={{ margin: 0 }}>
          Bills
        </h1>
        <StatBoxes
          items={[
            {
              value: stats.overdue,
              label: 'overdue',
              colour: 'r',
              onClick: () => setTab('bl', 'Due'),
            },
            {
              value: stats.due,
              label: 'due',
              colour: 'o',
              onClick: () => setTab('bl', 'Due'),
            },
            {
              value: stats.paid,
              label: 'paid',
              colour: 'g',
              onClick: () => setTab('bl', 'Paid'),
            },
            {
              value: formatMoney(stats.total_due_cents),
              label: 'total due',
              colour: 'b',
            },
          ]}
        />
      </div>
      <div className="row">
        <button type="button" className="b st" onClick={() => setAccView({ kind: 'addBill' })}>
          Add Bills
        </button>
        <button
          type="button"
          className="b st"
          onClick={async () => {
            if (!checked.length) {
              showToast('Tick the bills to pay first');
              return;
            }
            const res = await window.api.bills.pay(checked);
            if (!res.ok) {
              showToast(res.error || 'Could not pay bills');
              return;
            }
            setChecked([]);
            bumpRefresh();
            showToast(`${res.count ?? 0} bill(s) paid`);
          }}
        >
          Pay Bills
        </button>
      </div>
      <Tabs items={['Due', 'Paid']} active={tab} onChange={(v) => setTab('bl', v)} />
      <BillsDateFilter
        period={period}
        fromDate={fromDate}
        toDate={toDate}
        onPeriod={applyPeriod}
        onFrom={applyFromDate}
        onTo={applyToDate}
        onClear={clearDates}
      />
      <div className="row">
        <span className="sp" />
        <ListSearch value={search} onChange={setSearch} placeholder="Search bills..." />
      </div>
      <DataTable
        headers={[
          '',
          'Paid',
          'Bill #',
          'Contractor',
          'Property',
          'Ref',
          'Priority',
          'Due',
          'Detail',
          'Status',
          '>Amount',
        ]}
        rows={rows.map((b) => {
          const st = b.paid_date ? 'Paid' : isOverdueDueDate(b.due_date, today) ? 'Overdue' : 'Due';
          return {
            key: b.bill_no,
            onClick: async () => {
              const full = await window.api.bills.get(b.bill_no);
              if (full) setDetailBill(full);
            },
            cells: [
              <input
                key="c"
                type="checkbox"
                className="ck"
                disabled={Boolean(b.paid_date)}
                checked={checked.includes(b.bill_no)}
                onClick={(e) => e.stopPropagation()}
                onChange={(e) => {
                  setChecked((prev) =>
                    e.target.checked ? [...prev, b.bill_no] : prev.filter((n) => n !== b.bill_no)
                  );
                }}
                aria-label={`Select bill ${b.bill_no}`}
              />,
              b.paid_date ? formatDateAU(b.paid_date) : '',
              `#${b.bill_no}`,
              b.supplier_name || '–',
              b.property_address?.split(',')[0] || '–',
              b.reference,
              <Pill key="p" label={b.priority || 'Normal'} />,
              formatDueDate(b.due_date),
              b.details,
              <Pill key="s" label={st} />,
              <b key="a" className={b.paid_date ? 'gn' : st === 'Overdue' ? 'rt' : ''}>
                {formatMoney(b.total_cents)}
              </b>,
            ],
          };
        })}
      />
      <TablePager
        page={page}
        pageSize={TABLE_PAGE_SIZE}
        total={total}
        disabled={loadingPage}
        onChange={setPage}
      />

      {detailBill ? (
        <Modal
          title={`Bill #${detailBill.bill_no}`}
          onClose={() => setDetailBill(null)}
          width={760}
          footer={
            <>
              <span>
                {!detailBill.paid_date ? (
                  <>
                    <button
                      type="button"
                      className="b bl"
                      onClick={async () => {
                        await window.api.bills.pay([detailBill.bill_no]);
                        setDetailBill(null);
                        bumpRefresh();
                        showToast('Bill paid');
                      }}
                    >
                      Pay
                    </button>{' '}
                  </>
                ) : null}
                <button
                  type="button"
                  className="b ol"
                  onClick={async () => {
                    if (detailBill.paid_date) {
                      showToast('Reverse the payment before deleting this bill');
                      return;
                    }
                    if (!window.confirm(`Delete bill #${detailBill.bill_no}?`)) return;
                    const res = await window.api.bills.delete(detailBill.bill_no);
                    if (!res.ok) {
                      showToast(res.error || 'Could not delete bill');
                      return;
                    }
                    setDetailBill(null);
                    bumpRefresh();
                    showToast('Bill deleted');
                  }}
                >
                  Delete
                </button>{' '}
                {detailBill.paid_date ? null : (
                  <>
                    <button
                      type="button"
                      className="b ol"
                      onClick={() => {
                        const no = detailBill.bill_no;
                        setDetailBill(null);
                        setAccView({ kind: 'addBill', replaceBillNo: no });
                      }}
                    >
                      Edit & Replace
                    </button>{' '}
                  </>
                )}
                <button
                  type="button"
                  className="b ol"
                  onClick={() => {
                    const no = detailBill.bill_no;
                    setDetailBill(null);
                    setAccView({ kind: 'addBill', copyBillNo: no });
                  }}
                >
                  Copy
                </button>
              </span>
              <span>
                <button
                  type="button"
                  className="b"
                  onClick={async () => {
                    const html = await window.api.documents.render(
                      'bill',
                      detailBill.bill_no,
                      activeBusinessId
                    );
                    void window.api.documents.print(html);
                  }}
                >
                  Print
                </button>{' '}
                <button
                  type="button"
                  className="b"
                  onClick={async () => {
                    const html = await window.api.documents.render(
                      'bill',
                      detailBill.bill_no,
                      activeBusinessId
                    );
                    void window.api.documents.savePdf(html, `bill-${detailBill.bill_no}.pdf`);
                  }}
                >
                  Save as PDF
                </button>
              </span>
            </>
          }
        >
          <h2 className="sc">Bill Details</h2>
          <table className="kv">
            <tbody>
              <tr>
                <td>Bill #</td>
                <td>{detailBill.bill_no}</td>
              </tr>
              <tr>
                <td>Contractor</td>
                <td>{detailBill.supplier_name || '–'}</td>
              </tr>
              <tr>
                <td>Property</td>
                <td>{detailBill.property_address || '–'}</td>
              </tr>
              <tr>
                <td>Due</td>
                <td>{formatDueDate(detailBill.due_date)}</td>
              </tr>
              <tr>
                <td>Reference</td>
                <td>{detailBill.reference || '–'}</td>
              </tr>
              <tr>
                <td>Status</td>
                <td>
                  {detailBill.paid_date
                    ? `Paid ${formatDateAU(detailBill.paid_date)}`
                    : isOverdueDueDate(detailBill.due_date, today)
                      ? 'Overdue'
                      : 'Due'}
                </td>
              </tr>
              <tr>
                <td>Net</td>
                <td>{formatMoney(detailBill.net_cents)}</td>
              </tr>
              <tr>
                <td>GST</td>
                <td>{formatMoney(detailBill.gst_cents)}</td>
              </tr>
              <tr>
                <td>Total</td>
                <td>
                  <b>{formatMoney(detailBill.total_cents)}</b>
                </td>
              </tr>
              {detailBill.attachment_path ? (
                <tr>
                  <td>Attachment</td>
                  <td>
                    <button
                      type="button"
                      className="b ol"
                      onClick={async () => {
                        const res = await window.api.bills.openAttachment(detailBill.bill_no);
                        if (!res.ok) showToast(res.error || 'Could not open file');
                      }}
                    >
                      Open
                    </button>
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
          {detailBill.lines?.length ? (
            <>
              <h2 className="sc">Lines</h2>
              <DataTable
                headers={['Description', 'Qty', 'Unit', 'Net', 'GST', '>Total']}
                rows={detailBill.lines.map((l, i) => ({
                  key: i,
                  cells: [
                    l.description,
                    l.quantity,
                    formatMoney(l.unit_price_cents),
                    formatMoney(l.net_cents ?? 0),
                    formatMoney(l.gst_cents ?? 0),
                    formatMoney(l.total_cents ?? 0),
                  ],
                }))}
              />
            </>
          ) : detailBill.details ? (
            <p className="mu">{detailBill.details}</p>
          ) : null}
        </Modal>
      ) : null}
    </>
  );
}

function AddBillForm({
  onBack,
  onSaved,
}: {
  onBack: () => void;
  onSaved: (billNo: number) => void;
}) {
  const activeBusinessId = useAppStore((s) => s.activeBusinessId);
  const settings = useAppStore((s) => s.settings);
  const accView = useAppStore((s) => s.accView);
  const setAccView = useAppStore((s) => s.setAccView);
  const showToast = useAppStore((s) => s.showToast);
  const bumpRefresh = useAppStore((s) => s.bumpRefresh);
  const [properties, setProperties] = useState<Property[]>([]);
  const [accounts, setAccounts] = useState<Array<{ id: number; name: string }>>([]);
  const [taxCodes, setTaxCodes] = useState<TaxCode[]>([]);
  const [date, setDate] = useState(getTodayISO());
  const [dueDate, setDueDate] = useState('');
  const [supplierId, setSupplierId] = useState(0);
  const [supplierLabel, setSupplierLabel] = useState('');
  const [account, setAccount] = useState('');
  const [priority, setPriority] = useState('Normal');
  const [details, setDetails] = useState('');
  const [propertyId, setPropertyId] = useState<number | null>(null);
  const [jobNo, setJobNo] = useState<number | null>(null);
  const [jobLabel, setJobLabel] = useState('');
  const [createClientInvoice, setCreateClientInvoice] = useState(false);
  const [ref, setRef] = useState('');
  const [taxInc, setTaxInc] = useState(true);
  const [amount, setAmount] = useState('');
  const [taxCodeId, setTaxCodeId] = useState(0);
  useEffect(() => {
    const prefillNo = accView.replaceBillNo ?? accView.copyBillNo;
    if (!prefillNo) return;
    void (async () => {
      const b = await window.api.bills.get(prefillNo);
      if (!b) return;
      setDate(b.created_date);
      setDueDate(b.due_date || '');
      setSupplierId(b.supplier_id);
      setAccount(b.chart_account);
      setPriority(b.priority || 'Normal');
      setDetails(b.details);
      setPropertyId(b.property_id);
      setJobNo(b.job_no);
      const [supplier, job] = await Promise.all([
        window.api.contacts.get(b.supplier_id),
        b.job_no ? window.api.jobs.get(b.job_no) : Promise.resolve(null),
      ]);
      setSupplierLabel(supplier ? contactPickerLabel(supplier) : '');
      setJobLabel(job ? `#${job.job_no} ${job.summary || '–'}` : '');
      setRef(b.reference);
      setTaxInc(b.price_mode !== 'exclusive');
      const line = b.lines?.[0];
      if (line) {
        setAmount(String(line.unit_price_cents / 100));
        if (line.tax_code_id) setTaxCodeId(line.tax_code_id);
      } else {
        setAmount(String(b.total_cents / 100));
      }
    })();
  }, [accView.replaceBillNo, accView.copyBillNo]);

  const loadSuppliers = useMemo(
    () => makeContactLoadPage(activeBusinessId, { type: 'Contractor' }),
    [activeBusinessId]
  );
  const loadBillJobs = useMemo(
    () => makeJobLoadPage(activeBusinessId, { openOnly: true }),
    [activeBusinessId]
  );

  useEffect(() => {
    void (async () => {
      const [p, a, t] = await Promise.all([
        window.api.properties.list(activeBusinessId),
        window.api.portfolio.listAccounts(activeBusinessId),
        window.api.tax.listCodes(),
      ]);
      setProperties(p);
      const exp = a.filter((x: { type: string }) => x.type === 'Expense');
      setAccounts(exp);
      setTaxCodes(t.filter((x) => x.active));
      if (exp[0]) setAccount(exp[0].name);
      const gst = t.find((x) => x.name === 'GST') || t[0];
      if (gst) setTaxCodeId(gst.id);
    })();
  }, [activeBusinessId]);

  const advanceAfterSave = () => {
    setAccView({ kind: 'addBill' });
    setDetails('');
    setAmount('');
    setRef('');
    setDueDate('');
  };

  const save = async (): Promise<boolean> => {
    const cents = Math.round(Number(amount || 0) * 100);
    if (!(cents > 0)) {
      showToast('Enter an amount above 0');
      return false;
    }
    if (!dueDate) {
      showToast('Choose a due date after the bill date');
      return false;
    }
    if (!isDueDateAfter(date, dueDate)) {
      showToast('Due date must be after the bill date');
      return false;
    }
    const res = await window.api.bills.create({
      ...(accView.replaceBillNo ? { replace_bill_no: accView.replaceBillNo } : {}),
      business_id: activeBusinessId,
      supplier_id: supplierId,
      property_id: propertyId,
      reference: ref,
      created_date: date,
      due_date: dueDate,
      details,
      priority,
      chart_account: account,
      chart_account_id: accounts.find((a) => a.name === account)?.id ?? null,
      job_no: jobNo,
      create_client_invoice: createClientInvoice,
      price_mode: taxInc ? 'inclusive' : 'exclusive',
      lines: [
        {
          description: details || '–',
          quantity: 1,
          unit_price_cents: cents,
          tax_code_id: taxCodeId || null,
        },
      ],
    });
    if (!res.ok) {
      showToast(res.error || 'Could not save');
      return false;
    }
    bumpRefresh();
    const savedNo = res.bill?.bill_no;
    if (savedNo) onSaved(savedNo);
    const loc = savedNo ? await window.api.bills.locate(savedNo) : null;
    const where =
      loc?.ok && loc.tab && loc.page ? ` It is on the ${loc.tab} tab, page ${loc.page}.` : '';
    if (accView.replaceBillNo) {
      showToast(`Bill #${accView.replaceBillNo} replaced.${where}`);
      onBack();
      return false;
    }
    if (accView.copyBillNo) {
      showToast(`Bill copied as new bill.${where}`);
        setAccView({ kind: 'addBill' });
      setDetails('');
      setAmount('');
      setRef('');
      setDueDate('');
      return false;
    }
    showToast(`Bill saved. Ready for the next one.${where}`);
    return true;
  };

  return (
    <>
      <h1 className="ti">
        {accView.replaceBillNo
          ? `Edit & Replace Bill #${accView.replaceBillNo}`
          : accView.copyBillNo
            ? `Copy Bill #${accView.copyBillNo}`
            : 'Add Bills'}
      </h1>
      <p className="mu">Bills</p>
      <div className="form-wide" style={{ display: 'flex', gap: 24, flexWrap: 'wrap' }}>
      <div style={{ flex: '1 1 420px', minWidth: 280, maxWidth: 640 }}>
        <FieldRow label="Date">
          <DateField ariaLabel="Bill date" value={date} onChange={setDate} />
        </FieldRow>
        <FieldRow label="Due date">
          <DateField ariaLabel="Due date" value={dueDate} onChange={setDueDate} />
        </FieldRow>
        <FieldRow label="Contractor">
          <AsyncSelect
            value={supplierId || null}
            selectedLabel={supplierLabel}
            placeholder="Search contractors…"
            loadPage={loadSuppliers}
            onChange={(id, item) => {
              setSupplierId(id ? Number(id) : 0);
              setSupplierLabel(item?.label || '');
            }}
          />
        </FieldRow>
        <FieldRow label="Account">
          <select className="in" value={account} onChange={(e) => setAccount(e.target.value)}>
            {accounts.map((a) => (
              <option key={a.name} value={a.name}>
                {a.name}
              </option>
            ))}
          </select>
        </FieldRow>
        <FieldRow label="Priority">
          <select className="in" value={priority} onChange={(e) => setPriority(e.target.value)}>
            <option>Normal</option>
            <option>High</option>
          </select>
        </FieldRow>
        <FieldRow label="Details">
          <input className="in" value={details} onChange={(e) => setDetails(e.target.value)} />
        </FieldRow>
        <FieldRow label="Property or Folio">
          <select
            className="in"
            value={propertyId || ''}
            onChange={(e) => setPropertyId(e.target.value ? Number(e.target.value) : null)}
          >
            <option value="">None</option>
            {properties.map((p) => (
              <option key={p.id} value={p.id}>
                {p.address}
              </option>
            ))}
          </select>
        </FieldRow>
        <FieldRow label="Job to complete">
          <AsyncSelect
            value={jobNo}
            selectedLabel={jobLabel}
            placeholder="None"
            loadPage={loadBillJobs}
            onChange={(id, item) => {
              setJobNo(id != null ? Number(id) : null);
              setJobLabel(item?.label || '');
            }}
          />
        </FieldRow>
        <p>
          <label>
            <input
              type="checkbox"
              checked={createClientInvoice}
              onChange={(e) => setCreateClientInvoice(e.target.checked)}
            />{' '}
            Create client invoice
          </label>
        </p>
        <FieldRow label="Invoice reference #">
          <input className="in" value={ref} onChange={(e) => setRef(e.target.value)} />
        </FieldRow>
        <FieldRow label="Amount">
          <NonNegativeInput ariaLabel="Amount" value={amount} onValue={setAmount} />
        </FieldRow>
        <p>
          <label>
            <input type="checkbox" checked={taxInc} onChange={(e) => setTaxInc(e.target.checked)} />{' '}
            Tax inc
          </label>
        </p>
        <FieldRow label="Tax">
          <select
            className="in"
            value={taxCodeId}
            onChange={(e) => setTaxCodeId(Number(e.target.value))}
          >
            {taxCodes.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </FieldRow>
        <div className="row">
          <button
            type="button"
            className="b bl"
            onClick={async () => {
              if (await save()) advanceAfterSave();
            }}
          >
            Save and Next
          </button>
          <button type="button" className="b ol" onClick={onBack}>
            Back
          </button>
        </div>
      </div>
      </div>
    </>
  );
}

function PayrollView() {
  const activeBusinessId = useAppStore((s) => s.activeBusinessId);
  const settings = useAppStore((s) => s.settings);
  const refreshTick = useAppStore((s) => s.refreshTick);
  const showToast = useAppStore((s) => s.showToast);
  const bumpRefresh = useAppStore((s) => s.bumpRefresh);
  const [payslips, setPayslips] = useState<Payslip[]>([]);
  const [payslipPage, setPayslipPage] = useState(1);
  const [payslipTotal, setPayslipTotal] = useState(0);
  const [payslipsLoading, setPayslipsLoading] = useState(false);
  const [genOpen, setGenOpen] = useState(false);
  const [payItems, setPayItems] = useState<ListItem[]>([]);
  const [templates, setTemplates] = useState<Array<{ id: number; name: string }>>([]);
  const [genEmp, setGenEmp] = useState(0);
  const [genEmpLabel, setGenEmpLabel] = useState('');
  const [genTemplate, setGenTemplate] = useState('');
  const [genStart, setGenStart] = useState('');
  const [genEnd, setGenEnd] = useState('');
  const [genPaid, setGenPaid] = useState('');
  const [hoursByItem, setHoursByItem] = useState<Record<number, string | number>>({});
  const [genPayg, setGenPayg] = useState('');
  const [paygEdited, setPaygEdited] = useState(false);
  const [genPreview, setGenPreview] = useState<Payslip | null>(null);
  const [genPreviewErrors, setGenPreviewErrors] = useState<string[]>([]);
  const [genPreviewWarnings, setGenPreviewWarnings] = useState<string[]>([]);
  const [genPrefillError, setGenPrefillError] = useState('');
  const [genZeroHourHints, setGenZeroHourHints] = useState<string[]>([]);
  const [genPeriodFutureWarning, setGenPeriodFutureWarning] = useState('');
  const [genBlankSuperConfirmOpen, setGenBlankSuperConfirmOpen] = useState(false);
  const [confirmBlankTaxSuper, setConfirmBlankTaxSuper] = useState(false);
  const [genHighHoursConfirmOpen, setGenHighHoursConfirmOpen] = useState(false);
  const [confirmHighHours, setConfirmHighHours] = useState(false);
  const [rosterHint, setRosterHint] = useState('');
  const [previewHtml, setPreviewHtml] = useState<string | null>(null);
  const [previewSlip, setPreviewSlip] = useState<Payslip | null>(null);
  const [savedNote, setSavedNote] = useState(false);
  const [dateFilter, setDateFilter] = useState('');
  const [payslipSearch, setPayslipSearch] = useState('');
  const [editPayslipId, setEditPayslipId] = useState(0);
  const [editOldSlip, setEditOldSlip] = useState<Payslip | null>(null);
  const [payslipAdminOpen, setPayslipAdminOpen] = useState(false);
  const [payslipAdminPassword, setPayslipAdminPassword] = useState('');
  const [payslipAdminError, setPayslipAdminError] = useState('');
  const [payslipAdminBusy, setPayslipAdminBusy] = useState(false);
  const [payslipAdminAction, setPayslipAdminAction] = useState<{
    type: 'edit' | 'delete';
    slip: Payslip;
  } | null>(null);
  const [payslipDeleteConfirmOpen, setPayslipDeleteConfirmOpen] = useState(false);
  const [payslipReplaceConfirmOpen, setPayslipReplaceConfirmOpen] = useState(false);
  const [payrollConfigured, setPayrollConfigured] = useState(true);
  const [genPayBasis, setGenPayBasis] = useState<string>('Hourly');
  const [genSalaryBreakdown, setGenSalaryBreakdown] = useState<SalaryGrossBreakdown | null>(null);
  const lastPrefillRef = useRef<Record<number, number>>({});
  const hoursTouchedRef = useRef<Set<number>>(new Set());
  const fullHoursResetRef = useRef(false);

  const superPct = Number(settings?.super_pct ?? 12);
  const paygFallbackPct = Number(settings?.payg_fallback_pct ?? 20);

  const resetHoursForEmployee = useCallback(
    async (
      employeeId: number,
      items: ListItem[],
      periodStart: string,
      periodEnd: string,
      mergeWithUserEdits = false
    ) => {
      const active = items.filter((p) => p.active);
      let prefillWarnings: string[] = [];
      let rosterDays: Array<{ cycle_week?: number }> = [];
      let prefillMap: Record<number, number> = {};
      setGenPrefillError('');
      setGenZeroHourHints([]);
      setGenPeriodFutureWarning(
        periodFarInFutureWarning(periodStart, getTodayISO()) || ''
      );
      if (employeeId && periodStart && periodEnd) {
        try {
          const pre = await window.api.payroll.prefillHours(employeeId, periodStart, periodEnd);
          prefillMap = pre.hours_by_pay_item_id;
          prefillWarnings = pre.warnings;
          rosterDays = pre.roster_days;
          const fatal = prefillFatalError(prefillWarnings);
          if (fatal) {
            setGenPrefillError(fatal);
          } else {
            const total = prefillHoursTotal(prefillMap);
            const contact = await window.api.contacts.get(employeeId);
            const patterns = (await window.api.workPattern.list(
              employeeId
            )) as WorkPatternRow[];
            const payBasis =
              contact?.employee?.pay_type_basis || genPayBasis || 'Hourly';
            const hints = explainZeroPrefillHours(total, {
              period_start: periodStart,
              period_end: periodEnd,
              default_hours: Number(contact?.employee?.default_hours ?? 0),
              start_date: contact?.employee?.start_date || '',
              end_date: contact?.employee?.end_date || '',
              pay_basis: payBasis,
              active_pattern: effectiveWorkPatternOnDate(patterns, periodEnd),
            });
            setGenZeroHourHints(hints);
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          setGenPrefillError(msg || 'Could not prefill hours.');
          setGenZeroHourHints([]);
        }
      }
      setHoursByItem((prev) => {
        const next: Record<number, string | number> = {};
        for (const p of active) {
          next[p.id] = mergeWithUserEdits ? (prev[p.id] ?? 0) : 0;
        }
        for (const [id, h] of Object.entries(prefillMap)) {
          const pid = Number(id);
          const cur = Number(next[pid] ?? 0);
          const oldP = lastPrefillRef.current[pid] ?? 0;
          if (
            mergeWithUserEdits &&
            hoursTouchedRef.current.has(pid) &&
            Math.abs(cur - oldP) > 0.009
          ) {
            next[pid] = cur;
          } else {
            next[pid] = h;
          }
        }
        return next;
      });
      lastPrefillRef.current = { ...prefillMap };
      setGenPreviewWarnings(prefillWarnings);
      if (rosterDays.length) {
        const w2 = rosterDays.filter((d) => d.cycle_week === 2).length;
        setRosterHint(
          w2
            ? `2-week roster: ${rosterDays.length} rostered day(s) in period (week 1/2 shown per date).`
            : `Roster: ${rosterDays.length} day(s) with hours in this period.`
        );
      } else {
        setRosterHint('');
      }
    },
    [genPayBasis]
  );

  useEffect(() => {
    if (!genOpen) return;
    setGenPeriodFutureWarning(periodFarInFutureWarning(genStart, getTodayISO()) || '');
  }, [genOpen, genStart]);

  const previewOptions = useMemo(() => {
    const paygTrim = genPayg.trim();
    const useEstimate = paygFallbackPct > 0 && !paygEdited;
    return {
      period_start: genStart,
      period_end: genEnd,
      date_paid: genPaid,
      template_name: genTemplate || undefined,
      hours_by_pay_item_id: Object.fromEntries(
        Object.entries(hoursByItem).map(([id, hours]) => [id, Number(hours) || 0])
      ),
      payg_override_dollars: useEstimate || paygTrim === '' ? null : Number(paygTrim),
      exclude_payslip_id: editPayslipId || undefined,
      confirm_blank_tax_super: confirmBlankTaxSuper || undefined,
      confirm_high_hours: confirmHighHours || undefined,
    };
  }, [
    genStart,
    genEnd,
    genPaid,
    genTemplate,
    hoursByItem,
    genPayg,
    paygEdited,
    paygFallbackPct,
    editPayslipId,
    confirmBlankTaxSuper,
    confirmHighHours,
  ]);

  const loadPayslipIntoForm = useCallback(
    (slip: Payslip, items: ListItem[]) => {
      setEditPayslipId(slip.id);
      setEditOldSlip(slip);
      setGenEmp(slip.employee_id);
      setGenEmpLabel(`${slip.employee_no || ''} ${slip.employee_name}`.trim());
      setGenTemplate(slip.template_name || '');
      setGenStart(slip.period_start);
      setGenEnd(slip.period_end);
      setGenPaid(slip.date_paid);
      const hours: Record<number, string | number> = {};
      items
        .filter((p) => p.active)
        .forEach((p) => {
          const line = slip.lines.find((l) => l.pay_item_id === p.id);
          hours[p.id] = line?.hours ?? 0;
        });
      setHoursByItem(hours);
      const overrideTax = slip.tax_method === 'override';
      setPaygEdited(overrideTax);
      setGenPayg(overrideTax ? (slip.tax_cents / 100).toFixed(2) : '');
      setGenPreview(null);
      setGenPreviewErrors([]);
    },
    []
  );

  const openPayslipAdmin = (type: 'edit' | 'delete', slip: Payslip) => {
    setPayslipAdminAction({ type, slip });
    setPayslipAdminPassword('');
    setPayslipAdminError('');
    setPayslipAdminOpen(true);
  };

  const runPayslipAdminGate = async () => {
    if (!payslipAdminAction) return;
    setPayslipAdminBusy(true);
    setPayslipAdminError('');
    try {
      const login = await window.api.auth.adminLogin(payslipAdminPassword);
      if (!login?.ok) {
        setPayslipAdminError('Wrong admin password.');
        return;
      }
      const { type, slip } = payslipAdminAction;
      setPayslipAdminOpen(false);
      if (type === 'delete') {
        setPayslipDeleteConfirmOpen(true);
        return;
      }
      loadPayslipIntoForm(slip, payItems);
      setGenOpen(true);
    } finally {
      setPayslipAdminBusy(false);
    }
  };

  const loadPayrollEmployees = useMemo(() => {
    return async ({ q, cursor }: { q: string; cursor: string | null }) => {
      const query: Record<string, unknown> = {
        limit: 50,
        cursor,
        type: 'Employee',
      };
      if (q.trim()) query.q = q.trim();
      const page = await window.api.contacts.listPage(activeBusinessId, query);
      return {
        rows: page.rows.map((c) => ({
          id: c.id,
          label: `${c.employee?.employee_no || ''} ${c.name} – ${c.employee?.role_name || ''}`.trim(),
        })),
        nextCursor: page.nextCursor,
      };
    };
  }, [activeBusinessId]);

  useEffect(() => {
    setPayslipPage(1);
  }, [activeBusinessId, dateFilter, payslipSearch]);

  useEffect(() => {
    void (async () => {
      setPayslipsLoading(true);
      try {
        const [p, slipPage, tpls, items] = await Promise.all([
          window.api.payroll.defaultPeriod(activeBusinessId).catch(() => ({
            period_start: '',
            period_end: '',
            date_paid: '',
            closed: false,
            payroll_configured: false,
          })),
          window.api.payroll.listPayslipsPage(
            activeBusinessId,
            withExactDate(
              { limit: TABLE_PAGE_SIZE, page: payslipPage, q: payslipSearch.trim() },
              dateFilter
            )
          ),
          window.api.templates.list(activeBusinessId),
          window.api.lists.list('pay_items', false),
        ]);
        setPayslips(slipPage.rows);
        setPayslipTotal(slipPage.total ?? slipPage.rows.length);
        const payslipTpls = tpls.filter((t: { kind: string }) => t.kind === 'payslip');
        setTemplates(payslipTpls);
        setPayItems(items);
        const configured = p.payroll_configured !== false;
        setPayrollConfigured(configured);
        setGenStart(p.period_start);
        setGenEnd(p.period_end);
        setGenPaid(p.date_paid);
        if (payslipTpls[0]) setGenTemplate(payslipTpls[0].name);
      } finally {
        setPayslipsLoading(false);
      }
    })();
  }, [activeBusinessId, refreshTick, dateFilter, payslipSearch, payslipPage]);

  useEffect(() => {
    if (!genOpen || !genEmp) return;
    void window.api.contacts.get(genEmp).then((c) => {
      setGenPayBasis(c?.employee?.pay_type_basis || 'Hourly');
    });
    void window.api.payroll.suggestPeriod(genEmp).then((s) => {
      fullHoursResetRef.current = true;
      hoursTouchedRef.current = new Set();
      lastPrefillRef.current = {};
      setGenStart(s.period_start);
      setGenEnd(periodEndOneMonthFromStart(s.period_start));
      setGenPaid(s.date_paid);
    });
  }, [genOpen, genEmp]);

  useEffect(() => {
    if (!genOpen || genPayBasis !== 'Salary' || !genEmp || !genStart || !genEnd) {
      setGenSalaryBreakdown(null);
      return;
    }
    void (async () => {
      const workingDays = settings?.working_days ?? ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'];
      const [contact, patterns, holidays] = await Promise.all([
        window.api.contacts.get(genEmp),
        window.api.workPattern.list(genEmp),
        window.api.holidays.list(),
      ]);
      const pat = effectiveWorkPatternOnDate(patterns as WorkPatternRow[], genEnd);
      const holidayDates = new Set(holidays.map((h) => h.date));
      const rateCents = contact?.employee?.rate_cents ?? 0;
      const breakdown = salaryGrossBreakdown({
        period_start: genStart,
        period_end: genEnd,
        start_date: contact?.employee?.start_date ?? '',
        end_date: contact?.employee?.end_date ?? '',
        working_days: workingDays,
        holiday_dates: holidayDates,
        active_pattern: pat,
        rateCentsForDate: () => rateCents,
      });
      setGenSalaryBreakdown(breakdown);
    })();
  }, [genOpen, genPayBasis, genEmp, genStart, genEnd, settings]);

  useEffect(() => {
    if (!genOpen || !genEmp || !genStart || !genEnd) return;
    const merge = !fullHoursResetRef.current;
    fullHoursResetRef.current = false;
    void resetHoursForEmployee(genEmp, payItems, genStart, genEnd, merge);
  }, [genOpen, genEmp, genStart, genEnd, payItems, resetHoursForEmployee]);

  useEffect(() => {
    if (!genOpen || !genEmp) return;
    const t = window.setTimeout(() => {
      void window.api.payroll.previewPayslip(genEmp, previewOptions).then((res) => {
        if (!res.ok) {
          setGenPreview(null);
          setGenPreviewErrors(res.errors);
          return;
        }
        setGenPreviewErrors([]);
        setGenPreviewWarnings(res.warnings || []);
        setGenPreview(res.payslip);
        if (paygFallbackPct > 0 && !paygEdited) {
          setGenPayg((res.payslip.tax_cents / 100).toFixed(2));
        }
      });
    }, 250);
    return () => window.clearTimeout(t);
  }, [genOpen, genEmp, previewOptions, paygFallbackPct, paygEdited]);

  return (
    <>
      <div className="row">
        <h1 className="ti" style={{ margin: 0 }}>
          Payroll
        </h1>
      </div>
      {!payrollConfigured ? (
        <p className="mu" style={{ margin: '0 0 12px' }}>
          Payroll is not configured yet. Open Admin → Payroll, set your pay cycle, and save. You can
          still view existing payslips below.
        </p>
      ) : null}
      <div className="row">
        <button
          type="button"
          className="b pl"
          onClick={() => {
            setEditPayslipId(0);
            setEditOldSlip(null);
            setPaygEdited(false);
            setGenPayg('');
            setGenPreview(null);
            setGenPreviewErrors([]);
            setGenPrefillError('');
            setGenZeroHourHints([]);
            setGenPeriodFutureWarning('');
            setGenOpen(true);
          }}
        >
          + Generate Payslip
        </button>
      </div>
      <div className="row" style={{ marginTop: 8 }}>
        <DateFilterBar value={dateFilter} onChange={setDateFilter} hint="Date paid" />
        <span className="sp" />
        <ListSearch value={payslipSearch} onChange={setPayslipSearch} placeholder="Search payslips..." />
      </div>
      <DataTable
        headers={['#', 'Employee Id', 'Employee', 'Period', 'Date paid', 'Template', '>Gross', '>Net pay', '']}
        rows={payslips.map((p) => ({
          key: p.id,
          cells: [
            p.id,
            p.employee_no || '–',
            p.employee_name,
            `${formatDateAU(p.period_start)} – ${formatDateAU(p.period_end)}`,
            formatDateAU(p.date_paid),
            p.template_name || '–',
            formatMoney(p.gross_cents),
            <b key="n" className="gn">
              {formatMoney(p.net_cents)}
            </b>,
            <button
              key="v"
              type="button"
              className="b ol"
              onClick={async () => {
                const html = await window.api.documents.render(
                  'payslip',
                  p.id,
                  activeBusinessId
                );
                setPreviewHtml(html);
              }}
            >
              View
            </button>,
            <button
              key="e"
              type="button"
              className="b ol"
              disabled={!p.can_mutate}
              title={p.mutate_blocked_reason || undefined}
              onClick={() => {
                if (!p.can_mutate) return;
                openPayslipAdmin('edit', p);
              }}
            >
              Edit
            </button>,
            <button
              key="d"
              type="button"
              className="b ol"
              disabled={!p.can_mutate}
              title={p.mutate_blocked_reason || undefined}
              onClick={() => {
                if (!p.can_mutate) return;
                openPayslipAdmin('delete', p);
              }}
            >
              Delete
            </button>,
          ],
        }))}
      />
      <TablePager
        page={payslipPage}
        pageSize={TABLE_PAGE_SIZE}
        total={payslipTotal}
        disabled={payslipsLoading}
        onChange={setPayslipPage}
      />

      {payslipAdminOpen ? (
        <Modal
          title="Admin password"
          onClose={() => {
            setPayslipAdminOpen(false);
            setPayslipAdminAction(null);
          }}
          width={440}
          footer={
            <>
              <button
                type="button"
                className="b ol"
                onClick={() => {
                  setPayslipAdminOpen(false);
                  setPayslipAdminAction(null);
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                className="b bl"
                disabled={payslipAdminBusy}
                onClick={() => void runPayslipAdminGate()}
              >
                Continue
              </button>
            </>
          }
        >
          <p className="mu">Admin sign-in is required to {payslipAdminAction?.type} a payslip.</p>
          <FieldRow label="Admin password">
            <input
              className="in"
              type="password"
              value={payslipAdminPassword}
              onChange={(e) => setPayslipAdminPassword(e.target.value)}
            />
          </FieldRow>
          {payslipAdminError ? <p className="rt">{payslipAdminError}</p> : null}
        </Modal>
      ) : null}

      {payslipDeleteConfirmOpen && payslipAdminAction?.type === 'delete' ? (
        <Modal
          title={`Delete payslip #${payslipAdminAction.slip.id}`}
          onClose={() => {
            setPayslipDeleteConfirmOpen(false);
            setPayslipAdminAction(null);
            void window.api.auth.clearAdmin();
          }}
          width={480}
          footer={
            <>
              <button
                type="button"
                className="b ol"
                onClick={() => {
                  setPayslipDeleteConfirmOpen(false);
                  setPayslipAdminAction(null);
                  void window.api.auth.clearAdmin();
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                className="b bl"
                onClick={async () => {
                  const res = await window.api.payroll.deletePayslip(payslipAdminAction.slip.id);
                  if (!res.ok) {
                    showToast(res.error || 'Could not delete payslip');
                    return;
                  }
                  setPayslipDeleteConfirmOpen(false);
                  setPayslipAdminAction(null);
                  void window.api.auth.clearAdmin();
                  bumpRefresh();
                  showToast('Payslip deleted');
                }}
              >
                Delete payslip
              </button>
            </>
          }
        >
          <p>
            Delete payslip for {payslipAdminAction.slip.employee_name} (
            {formatDateAU(payslipAdminAction.slip.period_start)} –{' '}
            {formatDateAU(payslipAdminAction.slip.period_end)})? Net pay was{' '}
            {formatMoney(payslipAdminAction.slip.net_cents)}.
          </p>
        </Modal>
      ) : null}

      {payslipReplaceConfirmOpen && editOldSlip && genPreview ? (
        <Modal
          title="Confirm payslip changes"
          onClose={() => setPayslipReplaceConfirmOpen(false)}
          width={520}
          footer={
            <>
              <button
                type="button"
                className="b ol"
                onClick={() => setPayslipReplaceConfirmOpen(false)}
              >
                Back
              </button>
              <button
                type="button"
                className="b bl"
                onClick={async () => {
                  const res = await window.api.payroll.replacePayslip(editPayslipId, previewOptions);
                  if (!res.ok || !res.payslip) {
                    showToast(res.errors?.join(' ') || res.error || 'Could not save payslip');
                    return;
                  }
                  setPayslipReplaceConfirmOpen(false);
                  setGenOpen(false);
                  setEditPayslipId(0);
                  setEditOldSlip(null);
                  void window.api.auth.clearAdmin();
                  bumpRefresh();
                  const html = await window.api.documents.renderPayslipObj(
                    res.payslip,
                    genTemplate || undefined
                  );
                  setPreviewSlip(res.payslip);
                  setPreviewHtml(html);
                  setSavedNote(true);
                  showToast('Payslip updated');
                }}
              >
                Save changes
              </button>
            </>
          }
        >
          <table className="kv">
            <tbody>
              <tr>
                <td />
                <td>
                  <b>Was</b>
                </td>
                <td>
                  <b>Will be</b>
                </td>
              </tr>
              <tr>
                <td>Gross</td>
                <td>{formatMoney(editOldSlip.gross_cents)}</td>
                <td>{formatMoney(genPreview.gross_cents)}</td>
              </tr>
              <tr>
                <td>Tax</td>
                <td>{formatMoney(editOldSlip.tax_cents)}</td>
                <td>{formatMoney(genPreview.tax_cents)}</td>
              </tr>
              <tr>
                <td>Super</td>
                <td>{formatMoney(editOldSlip.super_cents)}</td>
                <td>{formatMoney(genPreview.super_cents)}</td>
              </tr>
              <tr>
                <td>Net pay</td>
                <td>{formatMoney(editOldSlip.net_cents)}</td>
                <td>
                  <b className="gn">{formatMoney(genPreview.net_cents)}</b>
                </td>
              </tr>
            </tbody>
          </table>
        </Modal>
      ) : null}

      {genHighHoursConfirmOpen ? (
        <Modal
          title="Hours above full-time maximum"
          onClose={() => setGenHighHoursConfirmOpen(false)}
          width={480}
          footer={
            <>
              <button
                type="button"
                className="b ol"
                onClick={() => setGenHighHoursConfirmOpen(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="b bl"
                onClick={async () => {
                  setConfirmHighHours(true);
                  setGenHighHoursConfirmOpen(false);
                  const res = await window.api.payroll.generatePayslip(genEmp, {
                    ...previewOptions,
                    confirm_high_hours: true,
                  });
                  if (!res.ok || !res.payslip) {
                    showToast(res.errors?.join(' ') || res.error || 'Could not generate payslip');
                    return;
                  }
                  setConfirmHighHours(false);
                  setGenOpen(false);
                  bumpRefresh();
                  const html = await window.api.documents.renderPayslipObj(
                    res.payslip,
                    genTemplate || undefined
                  );
                  setPreviewSlip(res.payslip);
                  setPreviewHtml(html);
                  setSavedNote(true);
                  showToast('Payslip generated');
                }}
              >
                Generate anyway
              </button>
            </>
          }
        >
          <p>
            {genPreviewWarnings.find((w) => w.includes('exceed the full-time maximum')) ||
              'Entered hours are above the usual maximum for this period.'}
          </p>
        </Modal>
      ) : null}

      {genBlankSuperConfirmOpen ? (
        <Modal
          title="Confirm without Super %"
          onClose={() => setGenBlankSuperConfirmOpen(false)}
          width={440}
          footer={
            <>
              <button
                type="button"
                className="b ol"
                onClick={() => setGenBlankSuperConfirmOpen(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="b bl"
                onClick={async () => {
                  setConfirmBlankTaxSuper(true);
                  setGenBlankSuperConfirmOpen(false);
                  const res = await window.api.payroll.generatePayslip(genEmp, {
                    ...previewOptions,
                    confirm_blank_tax_super: true,
                  });
                  if (!res.ok || !res.payslip) {
                    showToast(res.errors?.join(' ') || res.error || 'Could not generate payslip');
                    return;
                  }
                  setConfirmBlankTaxSuper(false);
                  setGenOpen(false);
                  bumpRefresh();
                  const html = await window.api.documents.renderPayslipObj(
                    res.payslip,
                    genTemplate || undefined
                  );
                  setPreviewSlip(res.payslip);
                  setPreviewHtml(html);
                  setSavedNote(true);
                  showToast('Payslip generated');
                }}
              >
                Generate with $0 super
              </button>
            </>
          }
        >
          <p>Super % is not set in Admin. This payslip will show $0 super unless you set Super % first.</p>
        </Modal>
      ) : null}

      {genOpen ? (
        <Modal
          title={editPayslipId ? `Edit payslip #${editPayslipId}` : 'Generate payslip'}
          onClose={() => {
            setGenOpen(false);
            setEditPayslipId(0);
            setEditOldSlip(null);
            void window.api.auth.clearAdmin();
          }}
          width={600}
          footer={
            <>
              <button
                type="button"
                className="b ol"
                onClick={() => {
                  setGenOpen(false);
                  setEditPayslipId(0);
                  setEditOldSlip(null);
                  void window.api.auth.clearAdmin();
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                className="b bl"
                onClick={async () => {
                  if (!genStart || !genEnd || !genPaid) {
                    showToast('Check the period and payment dates');
                    return;
                  }
                  if (!(paygFallbackPct > 0) && genPayg.trim() === '') {
                    showToast('Enter the tax amount');
                    return;
                  }
                  if (editPayslipId) {
                    if (!genPreview) {
                      showToast('Fix the errors shown above');
                      return;
                    }
                    setPayslipReplaceConfirmOpen(true);
                    return;
                  }
                  const needsSuperConfirm =
                    genPreviewWarnings.some((w) => w.includes('Super % is not set')) &&
                    !confirmBlankTaxSuper;
                  if (needsSuperConfirm) {
                    setGenBlankSuperConfirmOpen(true);
                    return;
                  }
                  const needsHoursConfirm =
                    genPreviewWarnings.some((w) =>
                      w.includes('exceed the full-time maximum')
                    ) && !confirmHighHours;
                  if (needsHoursConfirm) {
                    setGenHighHoursConfirmOpen(true);
                    return;
                  }
                  const res = await window.api.payroll.generatePayslip(genEmp, previewOptions);
                  if (!res.ok || !res.payslip) {
                    const detail =
                      res.errors?.join(' ') || res.error || 'Could not generate payslip';
                    if (detail.includes('Confirm you want to generate with $0 super')) {
                      setGenBlankSuperConfirmOpen(true);
                      return;
                    }
                    if (detail.includes('Confirm you want to generate with these hours')) {
                      setGenHighHoursConfirmOpen(true);
                      return;
                    }
                    showToast(detail);
                    return;
                  }
                  setConfirmBlankTaxSuper(false);
                  setConfirmHighHours(false);
                  setGenOpen(false);
                  bumpRefresh();
                  const html = await window.api.documents.renderPayslipObj(
                    res.payslip,
                    genTemplate || undefined
                  );
                  setPreviewSlip(res.payslip);
                  setPreviewHtml(html);
                  setSavedNote(true);
                  showToast('Payslip generated');
                }}
              >
                {editPayslipId ? 'Review and save' : 'Generate payslip'}
              </button>
            </>
          }
        >
          <FieldRow label="Payslip template">
            <select
              className="in"
              value={genTemplate}
              onChange={(e) => setGenTemplate(e.target.value)}
            >
              {templates.map((t) => (
                <option key={t.id} value={t.name}>
                  {t.name}
                </option>
              ))}
            </select>
          </FieldRow>
          <FieldRow label="Employee">
            <AsyncSelect
              value={genEmp || null}
              selectedLabel={genEmpLabel}
              placeholder="Search staff…"
              loadPage={loadPayrollEmployees}
              disabled={Boolean(editPayslipId)}
              onChange={(id, item) => {
                const empId = id ? Number(id) : 0;
                setGenEmp(empId);
                setGenEmpLabel(item?.label || '');
                if (empId) {
                  fullHoursResetRef.current = true;
                  hoursTouchedRef.current = new Set();
                }
              }}
            />
          </FieldRow>
          {rosterHint ? <p className="mu">{rosterHint}</p> : null}
          {genPrefillError ? (
            <p className="rt" role="alert" style={{ margin: '8px 0' }}>
              {genPrefillError}
            </p>
          ) : null}
          {genZeroHourHints.length > 0 ? (
            <div className="mu" style={{ margin: '8px 0' }}>
              <p style={{ margin: '0 0 4px', fontWeight: 600 }}>Why prefilled hours are 0</p>
              <ul style={{ margin: 0, paddingLeft: 20 }}>
                {genZeroHourHints.map((h) => (
                  <li key={h}>{h}</li>
                ))}
              </ul>
            </div>
          ) : null}
          {genPeriodFutureWarning ? (
            <p className="mu" style={{ margin: '8px 0', color: 'var(--warn, #b45309)' }}>
              {genPeriodFutureWarning}
            </p>
          ) : null}
          <FieldRow label="Period starting">
            <DateField ariaLabel="Period starting" value={genStart} onChange={setGenStart} />
          </FieldRow>
          <FieldRow label="Period ending">
            <DateField ariaLabel="Period ending" value={genEnd} onChange={setGenEnd} />
          </FieldRow>
          <FieldRow label="Date paid">
            <DateField ariaLabel="Date paid" value={genPaid} onChange={setGenPaid} />
          </FieldRow>
          {genPayBasis === 'Salary' && genSalaryBreakdown ? (
            <FieldRow label="Salary amount">
              <div
                className="mu"
                style={{
                  padding: '10px 12px',
                  borderRadius: 8,
                  background: 'var(--bg2, #f4f5f7)',
                  width: '100%',
                }}
              >
                <div style={{ fontWeight: 700, fontSize: 16, marginBottom: 6 }}>
                  {genSalaryBreakdown.amountLabel}
                </div>
                <ul style={{ margin: 0, paddingLeft: 18 }}>
                  {genSalaryBreakdown.lines.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              </div>
            </FieldRow>
          ) : null}
          {payItems
            .filter((p) => p.active)
            .map((p) => (
              <FieldRow
                key={p.id}
                label={`${payItemLabel(p)} (${genPayBasis === 'Daily' ? 'days' : 'hours'})`}
              >
                <NonNegativeInput
                  ariaLabel={payItemLabel(p)}
                  step="0.01"
                  value={hoursByItem[p.id] ?? 0}
                  onValue={(value) => {
                    hoursTouchedRef.current.add(p.id);
                    setHoursByItem({ ...hoursByItem, [p.id]: value });
                  }}
                />
              </FieldRow>
            ))}
          <FieldRow label={paygFallbackPct > 0 ? 'PAYG tax (estimate)' : 'Tax'}>
            <NonNegativeInput
              ariaLabel="PAYG tax"
              step="0.01"
              value={genPayg}
              onValue={(value) => {
                setPaygEdited(true);
                setGenPayg(value);
              }}
            />
          </FieldRow>
          {genPreviewWarnings.filter((w) => !genPrefillError || w !== genPrefillError).length >
          0 ? (
            <ul className="mu" style={{ color: 'var(--warn, #b45309)' }}>
              {genPreviewWarnings
                .filter((w) => !genPrefillError || w !== genPrefillError)
                .map((w) => (
                  <li key={w}>{w}</li>
                ))}
            </ul>
          ) : null}
          {genPreviewErrors.length > 0 ? (
            <div
              style={{
                background: 'var(--hv)',
                borderRadius: 8,
                padding: 12,
                marginTop: 8,
                border: '1px solid var(--or2, #c2410c)',
              }}
              role="alert"
            >
              <p className="or2" style={{ margin: '0 0 8px', fontWeight: 600 }}>
                Fix these before generating:
              </p>
              <ul style={{ margin: 0, paddingLeft: 20 }}>
                {genPreviewErrors.map((err) => (
                  <li key={err}>{err}</li>
                ))}
              </ul>
            </div>
          ) : genPreview ? (
            <div style={{ background: 'var(--hv)', borderRadius: 8, padding: 12, marginTop: 8 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span>Gross earnings</span>
                <b>{formatMoney(genPreview.gross_cents)}</b>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span>
                  PAYG tax{' '}
                  {genPreview.tax_method === 'fallback' ? '(estimate)' : ''}{' '}
                  {taxMethodPill(genPreview.tax_method)}
                </span>
                <b className="or2">{formatMoney(genPreview.tax_cents)}</b>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span>Super ({superPct}%) on OTE</span>
                <b>{formatMoney(genPreview.super_cents)}</b>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span>Net payment</span>
                <b className="gn">{formatMoney(genPreview.net_cents)}</b>
              </div>
              {genPreview.unpaid_hours && genPreview.unpaid_hours > 0 ? (
                <p className="mu" style={{ margin: '8px 0 0' }}>
                  Unpaid leave in this period: {genPreview.unpaid_hours} hours removed
                </p>
              ) : null}
              {genPreview.leave?.map((lv) =>
                lv.taken > 0 ? (
                  <p key={lv.leave_type_item_id} className="mu" style={{ margin: '4px 0 0' }}>
                    Leave in this period: {lv.name} {lv.taken} hours taken
                  </p>
                ) : null
              )}
            </div>
          ) : null}
        </Modal>
      ) : null}

      {previewHtml ? (
        <Modal
          title={savedNote ? 'Saved to Payslips' : ''}
          onClose={() => {
            setPreviewHtml(null);
            setPreviewSlip(null);
            setSavedNote(false);
          }}
          width={860}
          footer={
            <>
              <span>
                <button
                  type="button"
                  className="b"
                  onClick={() => void window.api.documents.print(previewHtml)}
                >
                  Print
                </button>{' '}
                <button
                  type="button"
                  className="b"
                  onClick={() =>
                    void window.api.documents.savePdf(previewHtml, 'payslip.pdf')
                  }
                >
                  Save as PDF
                </button>
              </span>
              <button
                type="button"
                className="b ol"
                onClick={() => {
                  setPreviewHtml(null);
                  setPreviewSlip(null);
                }}
              >
                Close
              </button>
            </>
          }
        >
          {isBuiltInPayslipHtml(previewHtml) ? (
            <PayslipA4Preview html={previewHtml} />
          ) : (
            <div dangerouslySetInnerHTML={{ __html: previewHtml }} />
          )}
        </Modal>
      ) : null}
    </>
  );
}

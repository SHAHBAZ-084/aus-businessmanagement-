import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { calcDocumentLine, formatDateAU, formatMoney, getTodayISO, sumDocumentLines } from '../../shared/calc';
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
import { AsyncSelect } from '../components/AsyncSelect';
import { DataTable } from '../components/DataTable';
import { TablePager } from '../components/TablePager';
import { FieldRow, Modal, Pill, Segmented, StatBoxes, Tabs } from '../components/UI';
import { useAppStore } from '../store/useAppStore';
import {
  contactPickerLabel,
  makeChartAccountLoadPage,
  makeContactLoadPage,
  makeJobLoadPage,
} from '../utils/asyncPickers';

function invStatus(i: Invoice): string {
  if (i.paid_date) return 'Paid';
  if (i.is_draft) return 'Draft';
  return i.due_date < getTodayISO() ? 'Overdue' : 'Due';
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
    <div className="row" style={{ gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
      <span className="mu">{hint || 'Date'}</span>
      <input
        className="in"
        type="date"
        aria-label={hint || 'Filter by date'}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        style={{ width: 160 }}
      />
      {value ? (
        <button type="button" className="b ol" onClick={() => onChange('')}>
          Clear
        </button>
      ) : null}
    </div>
  );
}

type BankImportRow = {
  date: string;
  description: string;
  amount_cents: number;
  matched_invoice_number: string | null;
  matched_label: string;
  import: boolean;
};

function downloadTextFile(filename: string, text: string): void {
  const blob = new Blob([text], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function escapeCsvCell(v: string): string {
  if (/[",\n]/.test(v)) return `"${v.replace(/"/g, '""')}"`;
  return v;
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
  const refreshTick = useAppStore((s) => s.refreshTick);
  const tabs = useAppStore((s) => s.tabs);
  const setTab = useAppStore((s) => s.setTab);
  const showToast = useAppStore((s) => s.showToast);
  const bumpRefresh = useAppStore((s) => s.bumpRefresh);
  const [rows, setRows] = useState<Transaction[]>([]);
  const [receiptOpen, setReceiptOpen] = useState(false);
  const [paymentOpen, setPaymentOpen] = useState(false);
  const [reverseOpen, setReverseOpen] = useState(false);
  const [reverseAudit, setReverseAudit] = useState(0);
  const [importOpen, setImportOpen] = useState(false);
  const [importRows, setImportRows] = useState<BankImportRow[]>([]);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [bills, setBills] = useState<Bill[]>([]);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [loadingPage, setLoadingPage] = useState(false);
  const [txStats, setTxStats] = useState({ in_cents: 0, out_cents: 0 });
  const [selInv, setSelInv] = useState('');
  const [selBill, setSelBill] = useState(0);
  const [dateFilter, setDateFilter] = useState('');
  const csvInputRef = useRef<HTMLInputElement>(null);

  const tab = tabs.tr || 'This Month';

  useEffect(() => {
    setPage(1);
  }, [activeBusinessId, tab, dateFilter]);

  useEffect(() => {
    void (async () => {
      setLoadingPage(true);
      try {
        const q = withExactDate(
          { ...transactionTabQuery(tab), limit: TABLE_PAGE_SIZE, page },
          dateFilter
        );
        const [pg, st, invPage, billPage] = await Promise.all([
          window.api.transactions.listPage(activeBusinessId, q),
          window.api.transactions.stats(activeBusinessId, q),
          window.api.invoices.listPage(activeBusinessId, { limit: 50, status: 'Due' }),
          window.api.bills.listPage(activeBusinessId, { limit: 50, status: 'Due', windowDays: 36500 }),
        ]);
        setRows(pg.rows);
        setTotal(pg.total ?? pg.rows.length);
        setTxStats(st);
        setInvoices(invPage.rows);
        setBills(billPage.rows);
      } finally {
        setLoadingPage(false);
      }
    })();
  }, [activeBusinessId, refreshTick, tab, dateFilter, page]);

  const inn = txStats.in_cents;
  const out = txStats.out_cents;

  const exportCsv = () => {
    const header = ['Audit #', 'Date', 'Ref', 'Type', 'Property', 'Summary', 'Amount'];
    const lines = [
      header.join(','),
      ...rows.map((x) =>
        [
          x.audit_no,
          x.date,
          escapeCsvCell(x.ref || ''),
          x.type,
          escapeCsvCell((x.property_address || '').split(',')[0] || ''),
          escapeCsvCell(x.summary),
          (x.type === 'Receipt' ? x.amount_cents : -x.amount_cents) / 100,
        ].join(',')
      ),
    ];
    downloadTextFile('transactions.csv', lines.join('\n'));
  };

  const onBankCsvPicked = async (file: File) => {
    const csvText = await file.text();
    const parsed = (await window.api.transactions.parseBankCsv(
      activeBusinessId,
      csvText
    )) as BankImportRow[];
    if (!parsed.length) {
      showToast('No receipt rows found in that file');
      return;
    }
    setImportRows(
      parsed.map((r) => ({
        ...r,
        import: Boolean(r.matched_invoice_number),
      }))
    );
    setImportOpen(true);
  };

  const confirmBankImport = async () => {
    const toImport = importRows.filter((r) => r.import && r.matched_invoice_number);
    if (!toImport.length) {
      showToast('Tick at least one matched row to import');
      return;
    }
    let count = 0;
    for (const row of toImport) {
      const no = row.matched_invoice_number!;
      const res = await window.api.invoices.receivePayment(no, activeBusinessId, row.date);
      if (res.ok) count++;
    }
    setImportOpen(false);
    setImportRows([]);
    bumpRefresh();
    showToast(`${count} receipt(s) imported`);
  };

  return (
    <>
      <input
        ref={csvInputRef}
        type="file"
        accept=".csv,text/csv"
        style={{ display: 'none' }}
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) void onBankCsvPicked(f);
        }}
      />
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
        <button
          type="button"
          className="b st"
          onClick={() => csvInputRef.current?.click()}
        >
          ⇪ Import Bank File
        </button>
        <button type="button" className="b st" onClick={() => setReceiptOpen(true)}>
          Add Receipt
        </button>
        <button type="button" className="b st" onClick={() => setPaymentOpen(true)}>
          Add Payment
        </button>
        <ActionsMenu
          label="Other Actions ▾"
          items={[
            {
              label: 'Reverse transaction',
              onClick: () => {
                if (!rows.length) {
                  showToast('No transactions in this tab');
                  return;
                }
                setReverseAudit(rows[0].audit_no);
                setReverseOpen(true);
              },
            },
            { label: 'Print', onClick: () => window.print() },
            { label: 'Export CSV', onClick: exportCsv },
          ]}
        />
      </div>
      <Tabs
        items={['This Month', 'Last Month', 'All']}
        active={tab}
        onChange={(v) => setTab('tr', v)}
      />
      <DateFilterBar value={dateFilter} onChange={setDateFilter} hint="Date" />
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

      {receiptOpen ? (
        <Modal
          title="Add Receipt"
          onClose={() => setReceiptOpen(false)}
          width={480}
          footer={
            <>
              <button type="button" className="b ol" onClick={() => setReceiptOpen(false)}>
                Cancel
              </button>
              <button
                type="button"
                className="b bl"
                onClick={async () => {
                  if (!selInv) {
                    showToast('No unpaid invoices');
                    return;
                  }
                  await window.api.invoices.receivePayment(selInv, activeBusinessId);
                  setReceiptOpen(false);
                  bumpRefresh();
                  showToast('Payment recorded');
                }}
              >
                Save
              </button>
            </>
          }
        >
          <FieldRow label="Invoice">
            <select className="in" value={selInv} onChange={(e) => setSelInv(e.target.value)}>
              <option value="">Select…</option>
              {invoices.map((i) => (
                <option key={i.number} value={i.number}>
                  {i.number} – {i.client_name} – {formatMoney(i.total_cents)}
                </option>
              ))}
            </select>
          </FieldRow>
        </Modal>
      ) : null}

      {paymentOpen ? (
        <Modal
          title="Add Payment"
          onClose={() => setPaymentOpen(false)}
          width={480}
          footer={
            <>
              <button type="button" className="b ol" onClick={() => setPaymentOpen(false)}>
                Cancel
              </button>
              <button
                type="button"
                className="b bl"
                onClick={async () => {
                  if (!selBill) {
                    showToast('No unpaid bills');
                    return;
                  }
                  await window.api.bills.pay([selBill]);
                  setPaymentOpen(false);
                  bumpRefresh();
                  showToast('Bill paid');
                }}
              >
                Save
              </button>
            </>
          }
        >
          <FieldRow label="Bill">
            <select
              className="in"
              value={selBill}
              onChange={(e) => setSelBill(Number(e.target.value))}
            >
              <option value={0}>Select…</option>
              {bills.map((b) => (
                <option key={b.bill_no} value={b.bill_no}>
                  #{b.bill_no} – {b.supplier_name} – {formatMoney(b.total_cents)}
                </option>
              ))}
            </select>
          </FieldRow>
        </Modal>
      ) : null}

      {importOpen ? (
        <Modal
          title="Import bank file"
          onClose={() => setImportOpen(false)}
          width={720}
          footer={
            <>
              <button type="button" className="b ol" onClick={() => setImportOpen(false)}>
                Cancel
              </button>
              <button type="button" className="b bl" onClick={() => void confirmBankImport()}>
                Import
              </button>
            </>
          }
        >
          <p className="mu">
            Rows are pre-matched when the amount equals an unpaid invoice. Change Match to pick
            another invoice, then tick Import.
          </p>
          <DataTable
            headers={['', 'Date', 'Description', 'Amount', 'Match']}
            rows={importRows.map((r, i) => ({
              key: i,
              cells: [
                <input
                  key="c"
                  type="checkbox"
                  className="ck"
                  checked={r.import}
                  disabled={!r.matched_invoice_number}
                  onChange={(e) => {
                    const next = [...importRows];
                    next[i] = { ...r, import: e.target.checked };
                    setImportRows(next);
                  }}
                />,
                formatDateAU(r.date),
                r.description,
                <span key="a" className="gn">
                  +{formatMoney(r.amount_cents)}
                </span>,
                <select
                  key="m"
                  className="in"
                  style={{ width: 220 }}
                  value={r.matched_invoice_number || ''}
                  onClick={(e) => e.stopPropagation()}
                  onChange={(e) => {
                    const no = e.target.value || null;
                    const inv = invoices.find((x) => x.number === no);
                    const next = [...importRows];
                    next[i] = {
                      ...r,
                      matched_invoice_number: no,
                      matched_label: inv
                        ? `${inv.number} - ${inv.client_name || ''}`
                        : '',
                      import: Boolean(no),
                    };
                    setImportRows(next);
                  }}
                >
                  <option value="">— none —</option>
                  {invoices.map((inv) => (
                    <option key={inv.number} value={inv.number}>
                      {inv.number} – {inv.client_name} – {formatMoney(inv.total_cents)}
                    </option>
                  ))}
                </select>,
              ],
            }))}
          />
        </Modal>
      ) : null}

      {reverseOpen ? (
        <Modal
          title="Reverse transaction"
          onClose={() => setReverseOpen(false)}
          width={480}
          footer={
            <>
              <button type="button" className="b ol" onClick={() => setReverseOpen(false)}>
                Cancel
              </button>
              <button
                type="button"
                className="b bl"
                onClick={async () => {
                  const res = await window.api.transactions.reverse(reverseAudit);
                  if (!res.ok) {
                    showToast(res.error || 'Could not reverse');
                    return;
                  }
                  setReverseOpen(false);
                  bumpRefresh();
                  showToast('Transaction reversed');
                }}
              >
                Reverse
              </button>
            </>
          }
        >
          <FieldRow label="Transaction">
            <select
              className="in"
              value={reverseAudit}
              onChange={(e) => setReverseAudit(Number(e.target.value))}
            >
              {rows.map((x) => (
                <option key={x.audit_no} value={x.audit_no}>
                  #{x.audit_no} – {formatDateAU(x.date)} – {x.summary}
                </option>
              ))}
            </select>
          </FieldRow>
        </Modal>
      ) : null}
    </>
  );
}

function InvoicesView() {
  const activeBusinessId = useAppStore((s) => s.activeBusinessId);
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

  const tab = tabs.inv || 'Due';

  const invoiceQuery = (pageNo: number) =>
    withExactDate({ limit: TABLE_PAGE_SIZE, page: pageNo, status: tab }, dateFilter);

  const exportInvCsv = () => {
    const header = ['Invoice #', 'Client', 'Property', 'Ref', 'Due', 'Status', 'Amount'];
    const lines = [
      header.join(','),
      ...rows.map((i) =>
        [
          escapeCsvCell(i.number),
          escapeCsvCell(i.client_name || ''),
          escapeCsvCell((i.property_address || '').split(',')[0] || ''),
          escapeCsvCell(i.reference || ''),
          i.due_date,
          invStatus(i),
          (i.total_cents / 100).toFixed(2),
        ].join(',')
      ),
    ];
    downloadTextFile(`invoices-${tab.toLowerCase().replace(/\s+/g, '-')}.csv`, lines.join('\n'));
  };

  useEffect(() => {
    setPage(1);
  }, [activeBusinessId, tab, dateFilter]);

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
  }, [activeBusinessId, refreshTick, tab, dateFilter, page]);

  const openInv = async (n: string) => {
    const html = await window.api.documents.render('invoice', n, activeBusinessId);
    setPreview(html);
    setPreviewNo(n);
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
        <button
          type="button"
          className="b st"
          onClick={() => showToast('Use Add Receipt under Transactions, or open an invoice')}
        >
          Receive Payments
        </button>
        <ActionsMenu
          label="Actions ▾"
          items={[
            { label: 'Print list', onClick: () => window.print() },
            { label: 'Export CSV', onClick: exportInvCsv },
          ]}
        />
      </div>
      <Tabs
        items={['Due', 'Overdue', 'Paid', 'Draft']}
        active={tab}
        onChange={(v) => setTab('inv', v)}
      />
      <DateFilterBar value={dateFilter} onChange={setDateFilter} hint="Issue date" />
      <DataTable
        headers={['Invoice #', 'Client', 'Property', 'Ref', 'Due', 'Status', '>Amount']}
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
              formatDateAU(i.due_date),
              <Pill key="s" label={st} />,
              <b key="a" className={i.paid_date ? 'gn' : st === 'Overdue' ? 'rt' : ''}>
                {formatMoney(i.total_cents)}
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

      {preview && previewNo ? (
        <Modal
          title=""
          onClose={() => setPreview(null)}
          width={760}
          footer={
            <>
              <span>
                {rows.find((r) => r.number === previewNo)?.paid_date ? null : (
                  <button
                    type="button"
                    className="b bl"
                    onClick={async () => {
                      await window.api.invoices.receivePayment(previewNo, activeBusinessId);
                      setPreview(null);
                      bumpRefresh();
                      showToast('Payment recorded');
                    }}
                  >
                    Receive Payment
                  </button>
                )}{' '}
                {rows.find((r) => r.number === previewNo)?.is_draft ? (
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
                    void window.api.documents.savePdf(preview, `invoice-${previewNo}.pdf`)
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
    Array<{ id: number; number: number; name: string; type: string; mnemonic?: string | null }>
  >([]);
  const [contactMode, setContactMode] = useState<'Owner' | 'Company'>('Owner');
  const [clientId, setClientId] = useState(0);
  const [clientLabel, setClientLabel] = useState('');
  const [chartAccountId, setChartAccountId] = useState(0);
  const [chartAccountLabel, setChartAccountLabel] = useState('');
  const [nextInvoiceNo, setNextInvoiceNo] = useState('');
  const [propertyId, setPropertyId] = useState<number | null>(null);
  const [date, setDate] = useState(getTodayISO());
  const [details, setDetails] = useState('');
  const [reference, setReference] = useState('');
  const [taxInc, setTaxInc] = useState(settings?.default_price_mode !== 'exclusive');
  const [lines, setLines] = useState([
    {
      description: '',
      quantity: 1,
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
      }
      const gst = t.find((x) => x.name === 'GST') || t[0];
      if (gst && !editInvoiceNumber) setLines((ls) => ls.map((l) => ({ ...l, tax_code_id: gst.id })));
      if (editInvoiceNumber) {
        const inv = await window.api.invoices.get(editInvoiceNumber, activeBusinessId);
        if (inv && inv.is_draft) {
          setClientId(inv.client_id);
          setClientLabel(inv.client_name || '');
          setPropertyId(inv.property_id);
          setDate(inv.issue_date);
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

  const priceMode: PriceMode = taxInc ? 'inclusive' : 'exclusive';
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
    const payloadLines = computed
      .filter((l) => l.description.trim())
      .map((l) => ({
        description: l.description || details || '',
        quantity: Number(l.quantity) || 1,
        unit_price_cents: l.unit_price_cents,
        tax_code_id: l.tax_code_id || null,
        line_mode: l.line_mode === 'hrs' ? ('hrs' as const) : ('qty' as const),
      }));
    const res = editInvoiceNumber
      ? await window.api.invoices.update(editInvoiceNumber, activeBusinessId, {
          client_id: clientId,
          property_id: propertyId,
          issue_date: date,
          price_mode: priceMode,
          chart_account_id: chartAccountId,
          reference,
          lines: payloadLines,
        })
      : await window.api.invoices.create({
          business_id: activeBusinessId,
          client_id: clientId,
          property_id: propertyId,
          issue_date: date,
          price_mode: priceMode,
          is_draft: true,
          chart_account_id: chartAccountId,
          reference,
          lines: payloadLines,
        });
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
          <input className="in" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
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
              setChartAccountId(id ? Number(id) : 0);
              setChartAccountLabel(item?.label || '');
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
              <input
                className="in"
                value={l.description}
                onChange={(e) => {
                  const next = [...lines];
                  next[i] = { ...l, description: e.target.value };
                  setLines(next);
                }}
              />
              <input
                className="in"
                type="number"
                value={l.quantity}
                onChange={(e) => {
                  const next = [...lines];
                  next[i] = { ...l, quantity: Number(e.target.value) };
                  setLines(next);
                }}
              />
              <input
                className="in"
                type="number"
                value={l.unit_price}
                onChange={(e) => {
                  const next = [...lines];
                  next[i] = { ...l, unit_price: e.target.value };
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
            setLines([
              ...lines,
              {
                description: '',
                quantity: 1,
                unit_price: '',
                tax_code_id: taxCodes.find((t) => t.name === 'GST')?.id || 0,
                line_mode: 'qty',
              },
            ])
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
  const settings = useAppStore((s) => s.settings);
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
  const [billUploadQueue, setBillUploadQueue] = useState<
    Array<{ fileName: string; fileBytes: Uint8Array }>
  >([]);
  const [dateFilter, setDateFilter] = useState('');
  const billsFileRef = useRef<HTMLInputElement>(null);

  const tab = tabs.bl || 'Due';
  const windowDays = Number(settings?.bill_due_window_days || 14);
  const today = getTodayISO();

  const billQuery = (pageNo: number) =>
    withExactDate(
      { limit: TABLE_PAGE_SIZE, page: pageNo, status: tab, windowDays },
      dateFilter
    );

  useEffect(() => {
    setPage(1);
  }, [activeBusinessId, tab, windowDays, dateFilter]);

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
  }, [activeBusinessId, refreshTick, tab, windowDays, dateFilter, page]);

  if (accView.kind === 'addBill') {
    return (
      <AddBillForm
        onBack={() => {
          setAccView({ kind: 'list' });
          setBillUploadQueue([]);
        }}
        uploadQueue={billUploadQueue}
        setUploadQueue={setBillUploadQueue}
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
      <input
        ref={billsFileRef}
        type="file"
        accept=".pdf,.jpg,.jpeg,.png,image/*,application/pdf"
        multiple
        style={{ display: 'none' }}
        onChange={async (e) => {
          const files = [...(e.target.files || [])];
          e.target.value = '';
          if (!files.length) return;
          const packed = await Promise.all(
            files.map(async (f) => ({
              fileName: f.name,
              fileBytes: new Uint8Array(await f.arrayBuffer()),
            }))
          );
          setBillUploadQueue(packed.slice(1));
          setAccView({ kind: 'addBill', prefillAttachment: packed[0] });
        }}
      />
      <div className="row">
        <button type="button" className="b st" onClick={() => setAccView({ kind: 'addBill' })}>
          Add Bills
        </button>
        <button type="button" className="b st" onClick={() => billsFileRef.current?.click()}>
          Upload Bills
        </button>
        <button
          type="button"
          className="b st"
          onClick={async () => {
            if (!checked.length) {
              showToast('Tick the bills to pay first');
              return;
            }
            await window.api.bills.pay(checked);
            setChecked([]);
            bumpRefresh();
            showToast(`${checked.length} bill(s) paid`);
          }}
        >
          Pay Bills
        </button>
      </div>
      <Tabs items={['Due', 'Future', 'Paid']} active={tab} onChange={(v) => setTab('bl', v)} />
      <DateFilterBar value={dateFilter} onChange={setDateFilter} hint="Created date" />
      <DataTable
        headers={[
          '',
          'Paid',
          'Bill #',
          'Supplier',
          'Property',
          'Ref',
          'Priority',
          'Due',
          'Detail',
          'Status',
          '>Amount',
        ]}
        rows={rows.map((b) => {
          const st = b.paid_date ? 'Paid' : b.due_date < today ? 'Overdue' : 'Due';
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
              formatDateAU(b.due_date),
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
                    if (!window.confirm(`Delete bill #${detailBill.bill_no}?`)) return;
                    const res = await window.api.bills.delete(detailBill.bill_no);
                    if (!res.ok) {
                      showToast('Could not delete bill');
                      return;
                    }
                    setDetailBill(null);
                    bumpRefresh();
                    showToast('Bill deleted');
                  }}
                >
                  Delete
                </button>{' '}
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
                <td>Supplier</td>
                <td>{detailBill.supplier_name || '–'}</td>
              </tr>
              <tr>
                <td>Property</td>
                <td>{detailBill.property_address || '–'}</td>
              </tr>
              <tr>
                <td>Due</td>
                <td>{formatDateAU(detailBill.due_date)}</td>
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
                    : detailBill.due_date < today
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
  uploadQueue,
  setUploadQueue,
}: {
  onBack: () => void;
  uploadQueue: Array<{ fileName: string; fileBytes: Uint8Array }>;
  setUploadQueue: (q: Array<{ fileName: string; fileBytes: Uint8Array }>) => void;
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
  const [attachment, setAttachment] = useState<{
    fileName: string;
    fileBytes: Uint8Array;
  } | null>(null);

  useEffect(() => {
    if (accView.prefillAttachment) {
      setAttachment(accView.prefillAttachment);
    }
  }, [accView.prefillAttachment]);

  useEffect(() => {
    const prefillNo = accView.replaceBillNo ?? accView.copyBillNo;
    if (!prefillNo) return;
    void (async () => {
      const b = await window.api.bills.get(prefillNo);
      if (!b) return;
      setDate(b.created_date);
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
      setJobLabel(job ? `#${job.job_no} ${job.summary}` : '');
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
    () => makeJobLoadPage(activeBusinessId, { statusLt: 5 }),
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
    if (uploadQueue.length > 0) {
      const [next, ...rest] = uploadQueue;
      setUploadQueue(rest);
      setAttachment(next);
      setAccView({ kind: 'addBill', prefillAttachment: next });
    } else {
      setAttachment(null);
      setAccView({ kind: 'addBill' });
    }
    setDetails('');
    setAmount('');
    setRef('');
  };

  const save = async (): Promise<boolean> => {
    const cents = Math.round(Number(amount || 0) * 100);
    if (!(cents > 0)) {
      showToast('Enter an amount above 0');
      return false;
    }
    const res = await window.api.bills.create({
      ...(accView.replaceBillNo ? { replace_bill_no: accView.replaceBillNo } : {}),
      business_id: activeBusinessId,
      supplier_id: supplierId,
      property_id: propertyId,
      reference: ref,
      created_date: date,
      details,
      priority,
      chart_account: account,
      chart_account_id: accounts.find((a) => a.name === account)?.id ?? null,
      job_no: jobNo,
      create_client_invoice: createClientInvoice,
      price_mode: taxInc ? 'inclusive' : 'exclusive',
      attachment: attachment
        ? { fileName: attachment.fileName, fileBytes: attachment.fileBytes }
        : null,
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
    if (accView.replaceBillNo) {
      showToast(`Bill #${accView.replaceBillNo} replaced`);
      onBack();
      return false;
    }
    if (accView.copyBillNo) {
      showToast('Bill copied as new bill');
      setAccView({ kind: 'addBill' });
      setDetails('');
      setAmount('');
      setRef('');
      return false;
    }
    showToast('Bill saved. Ready for the next one.');
    return true;
  };

  const attachFile = async (file: File) => {
    setAttachment({
      fileName: file.name,
      fileBytes: new Uint8Array(await file.arrayBuffer()),
    });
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
          <input className="in" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </FieldRow>
        <FieldRow label="Supplier">
          <AsyncSelect
            value={supplierId || null}
            selectedLabel={supplierLabel}
            placeholder="Search suppliers…"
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
          <input
            className="in"
            type="number"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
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
      <div
        style={{
          minWidth: 220,
          flex: '1 1 240px',
          maxWidth: 380,
          border: '2px dashed var(--bd)',
          borderRadius: 8,
          padding: 16,
          textAlign: 'center',
        }}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          const f = e.dataTransfer.files?.[0];
          if (f) void attachFile(f);
        }}
      >
        <p className="mu">Drag and drop the file for a new bill into here</p>
        {attachment ? (
          <p>
            <b>{attachment.fileName}</b>
            <br />
            <button type="button" className="b ol" onClick={() => setAttachment(null)}>
              Remove
            </button>
          </p>
        ) : null}
        <input
          type="file"
          accept=".pdf,.jpg,.jpeg,.png,image/*,application/pdf"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) void attachFile(f);
          }}
        />
      </div>
      </div>
    </>
  );
}

function PayrollView() {
  const activeBusinessId = useAppStore((s) => s.activeBusinessId);
  const businesses = useAppStore((s) => s.businesses);
  const settings = useAppStore((s) => s.settings);
  const refreshTick = useAppStore((s) => s.refreshTick);
  const tabs = useAppStore((s) => s.tabs);
  const setTab = useAppStore((s) => s.setTab);
  const showToast = useAppStore((s) => s.showToast);
  const bumpRefresh = useAppStore((s) => s.bumpRefresh);
  const [period, setPeriod] = useState<{
    period_start: string;
    period_end: string;
    date_paid: string;
    closed: boolean;
  } | null>(null);
  const [run, setRun] = useState<Awaited<
    ReturnType<typeof window.api.payroll.calculateRun>
  > | null>(null);
  const [calculated, setCalculated] = useState(false);
  const [payslips, setPayslips] = useState<Payslip[]>([]);
  const [payslipPage, setPayslipPage] = useState(1);
  const [payslipTotal, setPayslipTotal] = useState(0);
  const [payslipsLoading, setPayslipsLoading] = useState(false);
  const [genOpen, setGenOpen] = useState(false);
  const [staffCount, setStaffCount] = useState(0);
  const [payItems, setPayItems] = useState<ListItem[]>([]);
  const [templates, setTemplates] = useState<Array<{ id: number; name: string }>>([]);
  const [genEmp, setGenEmp] = useState(0);
  const [genEmpLabel, setGenEmpLabel] = useState('');
  const [genTemplate, setGenTemplate] = useState('');
  const [genStart, setGenStart] = useState('');
  const [genEnd, setGenEnd] = useState('');
  const [genPaid, setGenPaid] = useState('');
  const [hoursByItem, setHoursByItem] = useState<Record<number, number>>({});
  const [genPayg, setGenPayg] = useState('');
  const [genPreview, setGenPreview] = useState<Payslip | null>(null);
  const [previewHtml, setPreviewHtml] = useState<string | null>(null);
  const [previewSlip, setPreviewSlip] = useState<Payslip | null>(null);
  const [savedNote, setSavedNote] = useState(false);
  const [dateFilter, setDateFilter] = useState('');

  const tab = tabs.pr || 'Pay run';
  const biz = businesses.find((b) => b.id === activeBusinessId);
  const superPct = Number(settings?.super_pct ?? 12);
  const runUsesEstimate = Boolean(run?.totals.any_fallback);

  const resetHoursForEmployee = useCallback(
    async (employeeId: number, items: ListItem[]) => {
      const contact = await window.api.contacts.get(employeeId);
      const basis = contact?.employee?.pay_type_basis || 'Hourly';
      const defaultH = Number(contact?.employee?.default_hours || 76);
      const active = items.filter((p) => p.active);
      const next: Record<number, number> = {};
      active.forEach((p, i) => {
        next[p.id] = i === 0 ? (basis === 'Salary' ? defaultH : defaultH) : 0;
      });
      setHoursByItem(next);
    },
    []
  );

  const previewOptions = useMemo(() => {
    const paygTrim = genPayg.trim();
    return {
      period_start: genStart,
      period_end: genEnd,
      date_paid: genPaid,
      template_name: genTemplate || undefined,
      hours_by_pay_item_id: hoursByItem,
      payg_override_dollars: paygTrim === '' ? null : Number(paygTrim),
    };
  }, [genStart, genEnd, genPaid, genTemplate, hoursByItem, genPayg]);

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
          label: `${c.name} – ${c.employee?.role_name || ''}`,
        })),
        nextCursor: page.nextCursor,
      };
    };
  }, [activeBusinessId]);

  useEffect(() => {
    setPayslipPage(1);
  }, [activeBusinessId, dateFilter]);

  useEffect(() => {
    void (async () => {
      setPayslipsLoading(true);
      try {
        const [p, slipPage, stats, tpls, items] = await Promise.all([
          window.api.payroll.defaultPeriod(activeBusinessId),
          window.api.payroll.listPayslipsPage(
            activeBusinessId,
            withExactDate({ limit: TABLE_PAGE_SIZE, page: payslipPage }, dateFilter)
          ),
          window.api.contacts.stats(activeBusinessId),
          window.api.templates.list(activeBusinessId),
          window.api.lists.list('pay_items', false),
        ]);
        setPeriod(p);
        setPayslips(slipPage.rows);
        setPayslipTotal(slipPage.total ?? slipPage.rows.length);
        setStaffCount(stats.employees);
        const payslipTpls = tpls.filter((t: { kind: string }) => t.kind === 'payslip');
        setTemplates(payslipTpls);
        setPayItems(items);
        setGenStart(p.period_start);
        setGenEnd(p.period_end);
        setGenPaid(p.date_paid);
        if (payslipTpls[0]) setGenTemplate(payslipTpls[0].name);
      } finally {
        setPayslipsLoading(false);
      }
    })();
  }, [activeBusinessId, refreshTick, dateFilter, payslipPage]);

  useEffect(() => {
    if (!genOpen || !genEmp) return;
    const t = window.setTimeout(() => {
      void window.api.payroll.previewPayslip(genEmp, previewOptions).then(setGenPreview);
    }, 250);
    return () => window.clearTimeout(t);
  }, [genOpen, genEmp, previewOptions]);

  const calc = async () => {
    const r = await window.api.payroll.calculateRun(activeBusinessId);
    setRun(r);
    setPeriod(r.period);
    setCalculated(true);
    setTab('pr', 'Pay run');
    showToast('Pay run calculated');
  };

  const exportPayRunCsv = () => {
    if (!run) return;
    const header = ['Staff', 'Hours', 'Gross', 'Tax', 'Super', 'Net pay'];
    const lines = [
      header.join(','),
      ...run.rows.map((r) =>
        [
          escapeCsvCell(r.employee_name),
          escapeCsvCell(r.hours_label),
          (r.gross_cents / 100).toFixed(2),
          (r.tax_cents / 100).toFixed(2),
          (r.super_cents / 100).toFixed(2),
          (r.net_cents / 100).toFixed(2),
        ].join(',')
      ),
    ];
    downloadTextFile('pay-run.csv', lines.join('\n'));
  };

  return (
    <>
      <div className="row">
        <h1 className="ti" style={{ margin: 0 }}>
          Payroll
        </h1>
        <StatBoxes
          items={[
            {
              value: formatMoney(run?.totals.net_cents || 0),
              label: 'net pay',
              colour: 'g',
            },
            {
              value: formatMoney(run?.totals.tax_cents || 0),
              label: calculated && runUsesEstimate ? 'tax (estimate)' : 'tax',
              colour: 'o',
            },
            {
              value: formatMoney(run?.totals.super_cents || 0),
              label: 'super',
              colour: 'b',
            },
            { value: staffCount, label: 'staff', colour: 'p' },
          ]}
        />
      </div>
      <p className="mu">
        Fortnight {period ? `${formatDateAU(period.period_start)} – ${formatDateAU(period.period_end)}` : ''}{' '}
        for {biz?.name}. The program calculates pay and makes payslips. Your accountant files tax.
      </p>
      <div className="row">
        <button type="button" className="b pl" onClick={() => setGenOpen(true)}>
          + Generate Payslip
        </button>
        <button type="button" className="b st" onClick={() => void calc()}>
          Calculate pay run
        </button>
        {calculated && run ? (
          <button type="button" className="b ol" onClick={exportPayRunCsv}>
            Accountant summary
          </button>
        ) : null}
        {calculated && period ? (
          <button
            type="button"
            className="b ol"
            onClick={async () => {
              await window.api.payroll.closePeriod(
                activeBusinessId,
                period.period_start,
                period.period_end,
                !period.closed
              );
              bumpRefresh();
            }}
          >
            {period.closed ? 'Reopen period' : 'Close period'}
          </button>
        ) : null}
        {period?.closed ? <Pill label="Closed" /> : null}
      </div>
      <Tabs items={['Pay run', 'Payslips']} active={tab} onChange={(v) => setTab('pr', v)} />
      {tab === 'Payslips' ? (
        <DateFilterBar value={dateFilter} onChange={setDateFilter} hint="Date paid" />
      ) : null}

      {tab === 'Payslips' ? (
        <>
        <DataTable
          headers={['#', 'Employee', 'Period', 'Date paid', 'Template', '>Gross', '>Net pay', '']}
          rows={payslips.map((p) => ({
            key: p.id,
            cells: [
              p.id,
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
        </>
      ) : calculated && run ? (
        <>
          <DataTable
            headers={[
              'Staff',
              'Hours',
              '>Gross',
              runUsesEstimate ? '>Tax (estimate)' : '>Tax',
              '>Super',
              '>Net pay',
              '',
            ]}
            rows={[
              ...run.rows.map((r) => ({
                key: r.employee_id,
                cells: [
                  r.employee_name,
                  r.hours_label,
                  formatMoney(r.gross_cents),
                  <span key="t" className="or2">
                    {formatMoney(r.tax_cents)}
                  </span>,
                  formatMoney(r.super_cents),
                  <b key="n" className="gn">
                    {formatMoney(r.net_cents)}
                  </b>,
                  <button
                    key="p"
                    type="button"
                    className="b ol"
                    onClick={async () => {
                      const slip = r.payslip;
                      const html = await window.api.documents.renderPayslipObj(slip);
                      setPreviewSlip(slip);
                      setPreviewHtml(html);
                      setSavedNote(false);
                    }}
                  >
                    Payslip
                  </button>,
                ],
              })),
              {
                key: 'total',
                cells: [
                  <b key="l">Total net pay</b>,
                  '',
                  '',
                  '',
                  '',
                  <b key="t" className="gn">
                    {formatMoney(run.totals.net_cents)}
                  </b>,
                  '',
                ],
              },
            ]}
          />
          {runUsesEstimate ? (
            <p className="mu" style={{ marginTop: 8 }}>
              Estimated tax uses the percentage in Tax (GST and PAYG). Set a PAYG table for exact
              figures.
            </p>
          ) : null}
        </>
      ) : (
        <div className="em">Press “Calculate pay run” to see the result.</div>
      )}

      {genOpen ? (
        <Modal
          title="Generate payslip"
          onClose={() => setGenOpen(false)}
          width={600}
          footer={
            <>
              <button type="button" className="b ol" onClick={() => setGenOpen(false)}>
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
                  const res = await window.api.payroll.generatePayslip(genEmp, previewOptions);
                  if (!res.ok || !res.payslip) {
                    showToast(res.error || 'Could not generate payslip');
                    return;
                  }
                  setGenOpen(false);
                  bumpRefresh();
                  setTab('pr', 'Payslips');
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
                Generate payslip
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
              onChange={(id, item) => {
                const empId = id ? Number(id) : 0;
                setGenEmp(empId);
                setGenEmpLabel(item?.label || '');
                if (empId) void resetHoursForEmployee(empId, payItems);
              }}
            />
          </FieldRow>
          <FieldRow label="Period starting">
            <input
              className="in"
              type="date"
              value={genStart}
              onChange={(e) => setGenStart(e.target.value)}
            />
          </FieldRow>
          <FieldRow label="Period ending">
            <input
              className="in"
              type="date"
              value={genEnd}
              onChange={(e) => setGenEnd(e.target.value)}
            />
          </FieldRow>
          <FieldRow label="Date paid">
            <input
              className="in"
              type="date"
              value={genPaid}
              onChange={(e) => setGenPaid(e.target.value)}
            />
          </FieldRow>
          {payItems
            .filter((p) => p.active)
            .map((p) => (
              <FieldRow key={p.id} label={payItemLabel(p)}>
                <input
                  className="in"
                  type="number"
                  step="0.01"
                  value={hoursByItem[p.id] ?? 0}
                  onChange={(e) =>
                    setHoursByItem({ ...hoursByItem, [p.id]: Number(e.target.value) })
                  }
                />
              </FieldRow>
            ))}
          <FieldRow label="PAYG tax (leave empty to calculate)">
            <input
              className="in"
              type="number"
              step="0.01"
              placeholder=""
              value={genPayg}
              onChange={(e) => setGenPayg(e.target.value)}
            />
          </FieldRow>
          {genPreview ? (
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
          width={780}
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
          <div dangerouslySetInnerHTML={{ __html: previewHtml }} />
        </Modal>
      ) : null}
    </>
  );
}

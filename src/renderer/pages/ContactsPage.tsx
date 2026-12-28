import React, { useEffect, useMemo, useState } from 'react';
import { formatDateAU, formatMoney, getTodayISO, isOverdueDueDate } from '../../shared/calc';
import { DateField } from '../components/DateField';
import { NonNegativeInput } from '../components/NonNegativeInput';
import { TABLE_PAGE_SIZE } from '../../shared/paging';
import {
  Contact,
  ContactDocument,
  ContactType,
  LeaveEntry,
  ListItem,
  Property,
} from '../../shared/types';
import { AsyncSelect } from '../components/AsyncSelect';
import { DataTable } from '../components/DataTable';
import { TablePager } from '../components/TablePager';
import { FieldRow, Modal, Pill, Segmented, StatBoxes, Tabs } from '../components/UI';
import { useAppStore } from '../store/useAppStore';
import { contactPickerLabel, makeContactLoadPage } from '../utils/asyncPickers';
import { folioRowsForTab } from '../../shared/folio';
import { employeeIdCharsOk } from '../../shared/employeeId';
import { EmployeeWorkPatternPanel } from '../components/EmployeeWorkPatternPanel';
import { HistoryPanel } from '../components/HistoryPanel';

function invoiceStatus(inv: {
  paid_date: string | null;
  is_draft: number;
  due_date: string;
  total_cents?: number;
  amount_paid_cents?: number;
}): string {
  if (inv.is_draft) return 'Draft';
  const paid = inv.amount_paid_cents || 0;
  const total = inv.total_cents || 0;
  if (total > 0 && paid >= total) return 'Paid';
  if (paid > 0) return 'Partially paid';
  if (inv.paid_date) return 'Paid';
  return isOverdueDueDate(inv.due_date) ? 'Overdue' : 'Due';
}

type DocFormRow = ContactDocument & {
  pending_file?: { name: string; bytes: Uint8Array };
};

function leaveTypeMeta(item: ListItem): { has_balance?: boolean; paid?: boolean } {
  if (item.meta && typeof item.meta === 'object') return item.meta as { has_balance?: boolean };
  try {
    return JSON.parse(item.meta_json || '{}');
  } catch {
    return {};
  }
}

function docFileLabel(filePath?: string | null): string {
  if (!filePath) return '–';
  const parts = filePath.replace(/\\/g, '/').split('/');
  return parts[parts.length - 1]?.replace(/^\d+-/, '') || filePath;
}

export function ContactsPage() {
  const activeBusinessId = useAppStore((s) => s.activeBusinessId);
  const businesses = useAppStore((s) => s.businesses);
  const refreshTick = useAppStore((s) => s.refreshTick);
  const contactView = useAppStore((s) => s.contactView);
  const setContactView = useAppStore((s) => s.setContactView);
  const tabs = useAppStore((s) => s.tabs);
  const setTab = useAppStore((s) => s.setTab);
  const showToast = useAppStore((s) => s.showToast);
  const bumpRefresh = useAppStore((s) => s.bumpRefresh);

  const [contacts, setContacts] = useState<Contact[]>([]);
  const [filter, setFilter] = useState('');
  const [detail, setDetail] = useState<Contact | null>(null);
  const [leave, setLeave] = useState<LeaveEntry[]>([]);
  const [balances, setBalances] = useState<
    Array<{ leave_type_name: string; hours: number }>
  >([]);
  const [folio, setFolio] = useState<{
    opening_cents: number;
    money_in_cents: number;
    money_out_cents: number;
    pending_cents: number;
    uncleared_cents: number;
    balance_cents: number;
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
  } | null>(null);
  const [leaveOpen, setLeaveOpen] = useState(false);
  const [leaveTypes, setLeaveTypes] = useState<ListItem[]>([]);
  const [leaveForm, setLeaveForm] = useState({
    typeId: 0,
    first: getTodayISO(),
    last: '',
    notes: '',
  });
  const [leaveLowBalanceConfirm, setLeaveLowBalanceConfirm] = useState(false);
  const [leavePreview, setLeavePreview] = useState({ working_days: 0, hours: 0 });
  const [labelItems, setLabelItems] = useState<ListItem[]>([]);
  const [attachments, setAttachments] = useState<Array<{ id: number; file_name: string }>>([]);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deletePassword, setDeletePassword] = useState('');
  const [deleteName, setDeleteName] = useState('');
  const [deleteStep, setDeleteStep] = useState<'admin' | 'name'>('admin');
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState('');

  const tab = tabs.con || 'All';
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [loadingPage, setLoadingPage] = useState(false);
  const [contactStats, setContactStats] = useState({
    clients: 0,
    contractors: 0,
    employees: 0,
    alerts: 0,
  });

  const contactListQuery = (pageNo: number): Record<string, unknown> => {
    const q: Record<string, unknown> = { limit: TABLE_PAGE_SIZE, page: pageNo };
    if (tab === 'Clients') q.type = 'Client';
    else if (tab === 'Contractors') q.type = 'Contractor';
    else if (tab === 'Employees') q.type = 'Employee';
    if (filter.trim()) q.q = filter.trim();
    return q;
  };

  useEffect(() => {
    setPage(1);
  }, [activeBusinessId, tab, filter]);

  useEffect(() => {
    if (tab === 'Properties') return;
    void (async () => {
      setLoadingPage(true);
      try {
        const [pg, stats] = await Promise.all([
          window.api.contacts.listPage(activeBusinessId, contactListQuery(page)),
          window.api.contacts.stats(activeBusinessId),
        ]);
        setContacts(pg.rows);
        setTotal(pg.total ?? pg.rows.length);
        setContactStats(stats);
      } finally {
        setLoadingPage(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reload on tab/filter/tick/page
  }, [activeBusinessId, refreshTick, tab, filter, page]);

  useEffect(() => {
    if (contactView.kind === 'list' || !contactView.id) {
      setDetail(null);
      return;
    }
    void (async () => {
      const c = await window.api.contacts.get(contactView.id!);
      setDetail(c);
      if (c) {
        const [atts, labels] = await Promise.all([
          window.api.contacts.listAttachments(c.id),
          window.api.lists.list('labels', false),
        ]);
        setAttachments(atts);
        setLabelItems(labels);
      }
      if (c?.type === 'Employee') {
        const [lv, bal] = await Promise.all([
          window.api.leave.list(activeBusinessId),
          window.api.contacts.leaveBalances(c.id),
        ]);
        setLeave(lv.filter((x) => x.contact_id === c.id));
        setBalances(
          (bal || []).map((b) => ({
            leave_type_name: b.leave_type_name || '',
            hours: Number(b.hours ?? 0),
          }))
        );
      }
      if (contactView.kind === 'folio') {
        const f = await window.api.contacts.folio(c!.id);
        if (f) {
          setFolio({
            opening_cents: f.summary.opening_cents,
            money_in_cents: f.summary.money_in_cents,
            money_out_cents: f.summary.money_out_cents,
            pending_cents: f.summary.payments_pending_cents,
            uncleared_cents: f.summary.uncleared_cents,
            balance_cents: f.summary.balance_cents,
            rows: f.rows,
          });
        }
      }
    })();
  }, [contactView, activeBusinessId, refreshTick]);

  useEffect(() => {
    void window.api.lists.list('leave_types', false).then((items) => {
      setLeaveTypes(items);
      if (items[0]) setLeaveForm((f) => ({ ...f, typeId: items[0].id }));
    });
  }, []);

  useEffect(() => {
    if (!leaveOpen) return;
    const { first, last } = leaveForm;
    if (!first || !last) {
      setLeavePreview({ working_days: 0, hours: 0 });
      return;
    }
    if (!first || !last || last < first) {
      setLeavePreview({ working_days: 0, hours: 0 });
      return;
    }
    void window.api.leave.preview(first, last).then(setLeavePreview);
  }, [leaveForm.first, leaveForm.last, leaveOpen]);

  const counts = contactStats;
  const filtered = contacts;

  if (contactView.kind === 'edit') {
    return (
      <ContactEditForm
        contactId={contactView.id}
        initialTab={contactView.initialTab}
        onCancel={() =>
          setContactView(contactView.id ? { kind: 'card', id: contactView.id } : { kind: 'list' })
        }
        onSaved={(id) => {
          bumpRefresh();
          setContactView({ kind: 'card', id });
          showToast('Contact saved');
        }}
      />
    );
  }

  if (contactView.kind === 'folio' && detail && folio) {
    const foTab = tabs.fo || 'All Transactions';
    const rows = folioRowsForTab(folio.rows, foTab);
    const paidBillsTab = foTab === 'Paid Bills';
    return (
      <>
        <h1 className="ti">
          {detail.type} Folio ({detail.folio_code})
        </h1>
        <p className="mu">{detail.name}</p>
        <div className="row">
          <button
            type="button"
            className="b"
            onClick={() => setContactView({ kind: 'card', id: detail.id })}
          >
            ← Contact card
          </button>
        </div>
        <div className="st6">
          <div>
            <span className="mu">Opening</span>
            <b>{formatMoney(folio.opening_cents)}</b>
          </div>
          <div>
            <span className="mu">Money in</span>
            <b>{formatMoney(folio.money_in_cents)}</b>
          </div>
          <div>
            <span className="mu">Money out</span>
            <b>{formatMoney(folio.money_out_cents)}</b>
          </div>
          <div>
            <span className="mu">Payments pending</span>
            <b>{formatMoney(folio.pending_cents)}</b>
          </div>
          <div>
            <span className="mu">Uncleared</span>
            <b>{formatMoney(folio.uncleared_cents)}</b>
          </div>
          <div>
            <span className="mu">Balance</span>
            <b className={folio.balance_cents > 0 ? 'rt' : 'gn'}>
              {formatMoney(folio.balance_cents)}
            </b>
          </div>
        </div>
        <Tabs
          items={[
            'Current Transactions',
            'All Transactions',
            'Pending Bills',
            'Paid Bills',
            'Pending Invoice',
          ]}
          active={foTab}
          onChange={(v) => setTab('fo', v)}
        />
        <DataTable
          headers={
            paidBillsTab
              ? ['Bill date', 'Paid date', 'Ref', 'Property', 'Summary', '>Amount', 'Status']
              : ['Audit #', 'Date', 'Ref', 'Type', 'Property', 'Summary', 'Status', '>Debit', '>Credit']
          }
          rows={rows.map((r, i) => ({
            key: i,
            cells: paidBillsTab
              ? [
                  formatDateAU(r.date),
                  formatDateAU(r.paid_date),
                  r.ref,
                  r.property || '–',
                  r.summary,
                  <span key="a" className="rt">
                    {formatMoney(r.debit_cents)}
                  </span>,
                  r.status ? <Pill key="s" label={r.status} /> : '',
                ]
              : [
                  r.audit_no,
                  formatDateAU(r.date),
                  r.ref,
                  <Pill key="t" label={r.type} />,
                  r.property || '–',
                  r.summary,
                  r.status ? <Pill key="s" label={r.status} /> : '',
                  r.debit_cents ? <span className="rt">{formatMoney(r.debit_cents)}</span> : '',
                  r.credit_cents ? <span className="gn">{formatMoney(r.credit_cents)}</span> : '',
                ],
          }))}
        />
      </>
    );
  }

  if (contactView.kind === 'card' && detail) {
    const bizName = businesses.find((b) => b.id === detail.business_id)?.name || '';
    const emp = detail.employee;
    const rateLabel =
      emp?.pay_type_basis === 'Salary'
        ? `${formatMoney(emp.rate_cents)} per year`
        : emp?.pay_type_basis === 'Daily'
          ? `${formatMoney(emp.rate_cents)} per day`
          : `${formatMoney(emp?.rate_cents || 0)} per hour`;
    const labelText =
      detail.label_item_ids
        .map((id) => labelItems.find((l) => l.id === id)?.name)
        .filter(Boolean)
        .join(', ') || '–';
    const complianceCount = detail.expired_count || 0;

    const attachFile = () => {
      const input = document.createElement('input');
      input.type = 'file';
      input.onchange = () => {
        const f = input.files?.[0];
        if (!f) return;
        void (async () => {
          const buf = new Uint8Array(await f.arrayBuffer());
          await window.api.contacts.addAttachment(detail.id, f.name, buf);
          const atts = await window.api.contacts.listAttachments(detail.id);
          setAttachments(atts);
          showToast('File attached');
        })();
      };
      input.click();
    };

    const openContactFile = async (kind: 'attachment' | 'document', id: number) => {
      const res = await window.api.contacts.openFile(kind, id);
      if (!res.ok) showToast(res.error || 'Could not open file');
    };

    const exportDetails = async () => {
      const html = await window.api.documents.render('contact', detail.id, activeBusinessId);
      const safeName =
        (detail.name || 'contact').replace(/[<>:"/\\|?*]/g, ' ').trim() || 'contact';
      const res = await window.api.documents.savePdf(html, `${safeName}.pdf`);
      if (!res.ok && res.error) showToast(res.error);
    };

    return (
      <>
        <h1 className="ti">{detail.name}</h1>
        <div className="row">
          <button type="button" className="b" onClick={() => void exportDetails()}>
            Export details
          </button>
          <button type="button" className="b ol" onClick={() => setContactView({ kind: 'list' })}>
            ← All contacts
          </button>
          {detail.type === 'Client' ? (
            <button
              type="button"
              className="b ol"
              onClick={() => {
                setDeletePassword('');
                setDeleteName('');
                setDeleteStep('admin');
                setDeleteError('');
                setDeleteOpen(true);
              }}
            >
              Delete permanently
            </button>
          ) : null}
        </div>
        <div className="cl">
          <div>
            <div className="sh">
              <h3>Personal info</h3>
              <div className="ib">
                <button type="button" aria-label="Attach file" onClick={attachFile}>
                  📎
                </button>
                <button
                  type="button"
                  aria-label="Edit"
                  onClick={() => setContactView({ kind: 'edit', id: detail.id })}
                >
                  ✎
                </button>
                <button
                  type="button"
                  aria-label="Folio"
                  onClick={() => setContactView({ kind: 'folio', id: detail.id })}
                >
                  $
                </button>
              </div>
            </div>
            <table className="kv">
              <tbody>
                <tr>
                  <td>Full name</td>
                  <td>
                    {[detail.salutation, detail.first_name, detail.last_name]
                      .filter(Boolean)
                      .join(' ') || detail.name}
                  </td>
                </tr>
                <tr>
                  <td>Mobile</td>
                  <td>{detail.mobile || '–'}</td>
                </tr>
                <tr>
                  <td>Work phone</td>
                  <td>{detail.work_phone || '–'}</td>
                </tr>
                <tr>
                  <td>Home phone</td>
                  <td>{detail.home_phone || '–'}</td>
                </tr>
                <tr>
                  <td>Email</td>
                  <td>{detail.email || '–'}</td>
                </tr>
                <tr>
                  <td>Additional email</td>
                  <td>{detail.additional_email || '–'}</td>
                </tr>
                <tr>
                  <td>Labels</td>
                  <td>
                    {labelText}{' '}
                    <button
                      type="button"
                      className="lk"
                      style={{ border: 'none', background: 'none', cursor: 'pointer' }}
                      onClick={() => setContactView({ kind: 'edit', id: detail.id, initialTab: 'Contact' })}
                    >
                      ✎
                    </button>
                  </td>
                </tr>
                <tr>
                  <td>Compliance</td>
                  <td>
                    {complianceCount > 0
                      ? `${complianceCount} compliance`
                      : '0 compliance'}
                  </td>
                </tr>
              </tbody>
            </table>

            <div className="sh">
              <h3>Business info</h3>
            </div>
            <table className="kv">
              <tbody>
                {detail.type === 'Client' ? (
                  <>
                    <tr>
                      <td>Company</td>
                      <td>{detail.company || detail.name}</td>
                    </tr>
                    <tr>
                      <td>ABN</td>
                      <td>{detail.abn || '–'}</td>
                    </tr>
                    <tr>
                      <td>Billing address</td>
                      <td>{detail.billing_address || '–'}</td>
                    </tr>
                    <tr>
                      <td>Properties</td>
                      <td>
                        {(detail.properties || []).map((p) => (
                          <div key={p.id}>
                            {p.address}
                            {p.building_name ? ` (${p.building_name})` : ''}
                          </div>
                        ))}
                        {(detail.properties || []).length ? null : '–'}
                      </td>
                    </tr>
                  </>
                ) : null}
                {detail.type === 'Contractor' ? (
                  <>
                    <tr>
                      <td>Company</td>
                      <td>{detail.company || detail.name}</td>
                    </tr>
                    <tr>
                      <td>Trade</td>
                      <td>{detail.trade_name || '–'}</td>
                    </tr>
                    <tr>
                      <td>Bill account</td>
                      <td>{detail.bill_account || '–'}</td>
                    </tr>
                    <tr>
                      <td>Bill priority</td>
                      <td>{detail.bill_priority || 'Normal'}</td>
                    </tr>
                    <tr>
                      <td>ABN</td>
                      <td>{detail.abn || '–'}</td>
                    </tr>
                    <tr>
                      <td>GST registered</td>
                      <td>{detail.gst_registered ? 'Yes' : 'No'}</td>
                    </tr>
                    <tr>
                      <td>Website</td>
                      <td>{detail.website || '–'}</td>
                    </tr>
                    {detail.docs_expiring ? (
                      <tr>
                        <td>Documents</td>
                        <td>
                          <Pill label="Expiring" /> {detail.expiring_text}
                        </td>
                      </tr>
                    ) : null}
                  </>
                ) : null}
                {detail.type === 'Employee' && emp ? (
                  <>
                    <tr>
                      <td>Employee Id</td>
                      <td>{emp.employee_no}</td>
                    </tr>
                    <tr>
                      <td>TFN</td>
                      <td>{detail.abn || '–'}</td>
                    </tr>
                    <tr>
                      <td>Role</td>
                      <td>{emp.role_name || '–'}</td>
                    </tr>
                    <tr>
                      <td>Pay type</td>
                      <td>{emp.pay_type_name || '–'}</td>
                    </tr>
                    <tr>
                      <td>Rate</td>
                      <td>{rateLabel}</td>
                    </tr>
                    <tr>
                      <td>Start date</td>
                      <td>{formatDateAU(emp.start_date)}</td>
                    </tr>
                    <tr>
                      <td>Hours per period</td>
                      <td>{emp.default_hours || 0}</td>
                    </tr>
                    <tr>
                      <td>Address</td>
                      <td>
                        {[emp.address1, emp.address2].filter(Boolean).join(', ') || '–'}
                      </td>
                    </tr>
                    {balances.map((b) => (
                      <tr key={b.leave_type_name}>
                        <td>{b.leave_type_name}</td>
                        <td>{Number(b.hours || 0).toFixed(2)} hours</td>
                      </tr>
                    ))}
                  </>
                ) : null}
              </tbody>
            </table>

            {detail.type === 'Employee' ? (
              <>
                <div className="sh">
                  <h3>Leave</h3>
                  <button
                    type="button"
                    className="b pl"
                    onClick={() => {
                      const today = getTodayISO();
                      setLeaveForm((f) => ({ ...f, first: today, last: '', notes: '' }));
                      setLeaveLowBalanceConfirm(false);
                      setLeaveOpen(true);
                    }}
                  >
                    Record leave
                  </button>
                </div>
                <DataTable
                  headers={['Type', 'Dates', 'Working days', 'Hours', 'Effect on pay', '']}
                  rows={leave.map((l) => ({
                    key: l.id,
                    cells: [
                      l.leave_type_name || '',
                      `${formatDateAU(l.first_day)} – ${formatDateAU(l.last_day)}`,
                      l.working_days,
                      Number(l.hours || 0).toFixed(2),
                      l.paid ? <Pill label="Paid" /> : <Pill label="Pay reduced" />,
                      <button
                        key="c"
                        type="button"
                        className="b ol"
                        onClick={async () => {
                          await window.api.leave.cancel(l.id);
                          bumpRefresh();
                          showToast('Leave cancelled');
                        }}
                      >
                        Cancel
                      </button>,
                    ],
                  }))}
                />
                <p className="mu">
                  Staff ask you in person or by message. You record it here and it is approved at
                  once.
                </p>
              </>
            ) : null}
          </div>

          <div>
            <div className="sh">
              <h3 style={{ fontSize: 16 }}>Folio</h3>
            </div>
            <table className="kv">
              <tbody>
                <tr>
                  <td>Folio code</td>
                  <td>
                    <a
                      className="lk"
                      onClick={() => setContactView({ kind: 'folio', id: detail.id })}
                    >
                      {detail.name} ({detail.folio_code})
                    </a>
                  </td>
                </tr>
                <tr>
                  <td>Balance</td>
                  <td>
                    <span className={(detail.balance_cents || 0) > 0 ? 'rt' : 'gn'}>
                      {formatMoney(detail.balance_cents || 0)}
                    </span>
                  </td>
                </tr>
                <tr>
                  <td>Business</td>
                  <td>{bizName}</td>
                </tr>
                {detail.payee || detail.pay_bsb || detail.pay_account ? (
                  <tr>
                    <td>Payment method</td>
                    <td>
                      EFT
                      {detail.pay_bsb && detail.pay_account
                        ? ` ${detail.pay_bsb} …${detail.pay_account.slice(-4)}`
                        : ''}
                    </td>
                  </tr>
                ) : null}
                {detail.bill_priority && detail.type === 'Contractor' ? (
                  <tr>
                    <td>Bill priority</td>
                    <td>{detail.bill_priority}</td>
                  </tr>
                ) : null}
              </tbody>
            </table>
            {detail.notes ? (
              <>
                <div className="sh">
                  <h3 style={{ fontSize: 16 }}>Notes</h3>
                </div>
                <p className="mu" style={{ whiteSpace: 'pre-wrap' }}>
                  {detail.notes}
                </p>
              </>
            ) : null}
            <div className="sh">
              <h3 style={{ fontSize: 16 }}>Documents</h3>
            </div>
            <b>Attached files</b>
            {attachments.length ? (
              attachments.map((a) => (
                <p key={a.id} className="mu">
                  <button
                    type="button"
                    className="lk"
                    onClick={() => void openContactFile('attachment', a.id)}
                  >
                    {a.file_name}
                  </button>
                </p>
              ))
            ) : (
              <p className="mu">
                <i>No attachments</i>
              </p>
            )}
            {(detail.documents || []).length ? (
              <>
                <b>Documents</b>
                <DataTable
                  headers={['Type', 'Reference', 'Issued', 'Expires', 'File']}
                  rows={(detail.documents || []).map((d) => ({
                    key: d.id || d.doc_type_item_id,
                    cells: [
                      d.doc_type_name || '–',
                      d.reference || '–',
                      d.issued ? formatDateAU(d.issued) : '–',
                      d.expires ? formatDateAU(d.expires) : '–',
                      d.file_path && d.id ? (
                        <button
                          key="file"
                          type="button"
                          className="lk"
                          onClick={() => void openContactFile('document', d.id!)}
                        >
                          {docFileLabel(d.file_path)}
                        </button>
                      ) : (
                        docFileLabel(d.file_path)
                      ),
                    ],
                  }))}
                />
              </>
            ) : null}
          </div>
        </div>

        {detail.type !== 'Client' && detail.type !== 'Contractor' ? (
          <HistoryPanel
            businessId={activeBusinessId}
            title={`${detail.name} history`}
            lockedContactId={detail.id}
            showToast={showToast}
          />
        ) : null}

        {deleteOpen ? (
          <Modal
            title="Delete permanently"
            onClose={() => {
              setDeleteOpen(false);
              void window.api.auth.clearAdmin();
            }}
            width={440}
            footer={
              <>
                <button
                  type="button"
                  className="b"
                  onClick={() => {
                    setDeleteOpen(false);
                    void window.api.auth.clearAdmin();
                  }}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="b bl"
                  disabled={deleteBusy}
                  onClick={() => {
                    void (async () => {
                      setDeleteBusy(true);
                      setDeleteError('');
                      try {
                        if (deleteStep === 'admin') {
                          const login = await window.api.auth.adminLogin(deletePassword);
                          if (!login?.ok) {
                            const message = 'Wrong admin password.';
                            setDeleteError(message);
                            showToast(message);
                            return;
                          }
                          const check = await window.api.contacts.deletePermanent(detail.id);
                          if (check.needsConfirm) {
                            setDeleteStep('name');
                            return;
                          }
                          setDeleteError(check.error || 'Could not delete customer');
                          return;
                        }
                        const res = await window.api.contacts.deletePermanent(detail.id, deleteName);
                        if (!res.ok) {
                          setDeleteError(res.error || 'Could not delete customer');
                          return;
                        }
                        setDeleteOpen(false);
                        setContactView({ kind: 'list' });
                        bumpRefresh();
                        showToast('Customer deleted');
                        void window.api.auth.clearAdmin();
                      } catch (err) {
                        console.error(err);
                        setDeleteError(err instanceof Error ? err.message : String(err));
                      } finally {
                        setDeleteBusy(false);
                      }
                    })();
                  }}
                >
                  {deleteStep === 'admin' ? 'Continue' : 'Delete permanently'}
                </button>
              </>
            }
          >
            {deleteStep === 'admin' ? (
              <FieldRow label="Admin password">
                <input
                  className="in"
                  type="password"
                  value={deletePassword}
                  onChange={(e) => setDeletePassword(e.target.value)}
                />
              </FieldRow>
            ) : (
              <FieldRow label={`Type ${detail.name} to confirm`}>
                <input
                  className="in"
                  value={deleteName}
                  onChange={(e) => setDeleteName(e.target.value)}
                />
              </FieldRow>
            )}
            {deleteError ? <p className="rt">{deleteError}</p> : null}
          </Modal>
        ) : null}

        {leaveOpen ? (
          <Modal
            title={`Record leave – ${detail.name}`}
            onClose={() => setLeaveOpen(false)}
            width={480}
            footer={
              <>
                <button type="button" className="b ol" onClick={() => setLeaveOpen(false)}>
                  Don’t Save
                </button>
                <button
                  type="button"
                  className="b bl"
                  onClick={async () => {
                    if (!leaveForm.last) {
                      showToast('Choose the period ending');
                      return;
                    }
                    const res = await window.api.leave.record({
                      contact_id: detail.id,
                      leave_type_item_id: leaveForm.typeId,
                      first_day: leaveForm.first,
                      last_day: leaveForm.last,
                      notes: leaveForm.notes,
                      confirm_low_balance: leaveLowBalanceConfirm || undefined,
                    });
                    if (!res.ok) {
                      if (res.needs_confirm && res.warnings?.length) {
                        const ok = window.confirm(
                          `${res.warnings.join('\n')}\n\nRecord leave anyway?`
                        );
                        if (ok) {
                          setLeaveLowBalanceConfirm(true);
                          const again = await window.api.leave.record({
                            contact_id: detail.id,
                            leave_type_item_id: leaveForm.typeId,
                            first_day: leaveForm.first,
                            last_day: leaveForm.last,
                            notes: leaveForm.notes,
                            confirm_low_balance: true,
                          });
                          if (!again.ok) {
                            showToast(again.error || 'Could not save leave');
                            return;
                          }
                          setLeaveLowBalanceConfirm(false);
                          setLeaveOpen(false);
                          setLeaveForm((f) => ({ ...f, last: '', notes: '' }));
                          bumpRefresh();
                          showToast('Leave recorded and approved');
                        }
                        return;
                      }
                      showToast(res.error || 'Could not save leave');
                      return;
                    }
                    setLeaveLowBalanceConfirm(false);
                    setLeaveOpen(false);
                    setLeaveForm((f) => ({ ...f, last: '', notes: '' }));
                    bumpRefresh();
                    showToast('Leave recorded and approved');
                  }}
                >
                  Save
                </button>
              </>
            }
          >
            <FieldRow label="Type">
              <select
                className="in"
                value={leaveForm.typeId}
                onChange={(e) => setLeaveForm({ ...leaveForm, typeId: Number(e.target.value) })}
              >
                {leaveTypes.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </FieldRow>
            <FieldRow label="First day">
              <DateField
                ariaLabel="First day"
                value={leaveForm.first}
                onChange={(first) => setLeaveForm({ ...leaveForm, first })}
              />
            </FieldRow>
            <FieldRow label="Period ending">
              <DateField
                ariaLabel="Period ending"
                value={leaveForm.last}
                onChange={(last) => setLeaveForm({ ...leaveForm, last })}
              />
            </FieldRow>
            <p className="mu">
              {leaveForm.first && leaveForm.last
                ? `${leavePreview.working_days} working days = ${leavePreview.hours} hours`
                : 'Choose first day and period ending to preview hours.'}
            </p>
            <FieldRow label="Notes">
              <textarea
                className="in"
                value={leaveForm.notes}
                onChange={(e) => setLeaveForm({ ...leaveForm, notes: e.target.value })}
              />
            </FieldRow>
          </Modal>
        ) : null}
      </>
    );
  }

  if (tab === 'Properties') {
    return (
      <>
        <div className="row">
          <h1 className="ti" style={{ margin: 0 }}>
            Contacts
          </h1>
          <StatBoxes
            items={[
              {
                value: counts.clients,
                label: 'clients',
                colour: 'b',
                onClick: () => setTab('con', 'Clients'),
              },
              {
                value: counts.contractors,
                label: 'contractors',
                colour: 'o',
                onClick: () => setTab('con', 'Contractors'),
              },
              {
                value: counts.employees,
                label: 'employees',
                colour: 'g',
                onClick: () => setTab('con', 'Employees'),
              },
              {
                value: counts.alerts,
                label: 'document alerts',
                colour: 'r',
                onClick: () => setTab('con', 'Employees'),
              },
            ]}
          />
        </div>
        <Tabs
          items={['All', 'Clients', 'Contractors', 'Employees', 'Properties']}
          active={tab}
          onChange={(v) => setTab('con', v)}
        />
        <PropertiesTab />
      </>
    );
  }

  return (
    <>
      <div className="row">
        <h1 className="ti" style={{ margin: 0 }}>
          Contacts
        </h1>
        <StatBoxes
          items={[
            {
              value: counts.clients,
              label: 'clients',
              colour: 'b',
              onClick: () => setTab('con', 'Clients'),
            },
            {
              value: counts.contractors,
              label: 'contractors',
              colour: 'o',
              onClick: () => setTab('con', 'Contractors'),
            },
            {
              value: counts.employees,
              label: 'employees',
              colour: 'g',
              onClick: () => setTab('con', 'Employees'),
            },
            {
              value: counts.alerts,
              label: 'document alerts',
              colour: 'r',
              onClick: () => setTab('con', 'Employees'),
            },
          ]}
        />
      </div>
      <div className="row">
        <button
          type="button"
          className="b pl"
          onClick={() => setContactView({ kind: 'edit' })}
        >
          New Contact
        </button>
        <span className="sp" />
        <input
          className="in"
          style={{ width: 200 }}
          placeholder="Filter..."
          aria-label="Filter"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
      </div>
      <Tabs
        items={['All', 'Clients', 'Contractors', 'Employees', 'Properties']}
        active={tab}
        onChange={(v) => setTab('con', v)}
      />
      <DataTable
        headers={
          tab === 'All' || tab === 'Employees'
            ? ['Folio', 'Employee Id', 'Name', 'Type', 'Phone', 'Email', '>Balance']
            : ['Folio', 'Name', 'Type', 'Phone', 'Email', '>Balance']
        }
        rows={filtered.map((c) => ({
          key: c.id,
          onClick: () => setContactView({ kind: 'card', id: c.id }),
          cells:
            tab === 'All' || tab === 'Employees'
              ? [
                  c.folio_code,
                  c.type === 'Employee' ? c.employee?.employee_no || '–' : '–',
                  c.name,
                  <Pill key="p" label={c.type} />,
                  c.mobile || '–',
                  c.email || '–',
                  <span key="b" className={(c.balance_cents || 0) > 0 ? 'rt' : 'gn'}>
                    {formatMoney(c.balance_cents || 0)}
                  </span>,
                ]
              : [
                  c.folio_code,
                  c.name,
                  <Pill key="p" label={c.type} />,
                  c.mobile || '–',
                  c.email || '–',
                  <span key="b" className={(c.balance_cents || 0) > 0 ? 'rt' : 'gn'}>
                    {formatMoney(c.balance_cents || 0)}
                  </span>,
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
    </>
  );
}

function PropertiesTab() {
  const activeBusinessId = useAppStore((s) => s.activeBusinessId);
  const refreshTick = useAppStore((s) => s.refreshTick);
  const bumpRefresh = useAppStore((s) => s.bumpRefresh);
  const showToast = useAppStore((s) => s.showToast);
  const [rows, setRows] = useState<Property[]>([]);
  const [filter, setFilter] = useState('');
  const [edit, setEdit] = useState<{
    id?: number;
    owner_contact_id: number;
    owner_label: string;
    address: string;
    building_name: string;
    notes: string;
  } | null>(null);
  const [openProperty, setOpenProperty] = useState<Property | null>(null);

  const loadOwners = useMemo(
    () => makeContactLoadPage(activeBusinessId, { type: 'Client' }),
    [activeBusinessId]
  );

  useEffect(() => {
    void window.api.properties.list(activeBusinessId).then(setRows);
  }, [activeBusinessId, refreshTick]);

  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter(
      (p) =>
        p.address.toLowerCase().includes(q) ||
        (p.building_name || '').toLowerCase().includes(q) ||
        (p.owner_name || '').toLowerCase().includes(q) ||
        (p.notes || '').toLowerCase().includes(q)
    );
  }, [rows, filter]);

  const openNew = () =>
    setEdit({
      owner_contact_id: 0,
      owner_label: '',
      address: '',
      building_name: '',
      notes: '',
    });

  const openEdit = (p: Property) =>
    setEdit({
      id: p.id,
      owner_contact_id: p.owner_contact_id,
      owner_label: p.owner_name
        ? contactPickerLabel({ name: p.owner_name, folio_code: '', company: '' })
        : `Client #${p.owner_contact_id}`,
      address: p.address,
      building_name: p.building_name || '',
      notes: p.notes || '',
    });

  const save = async () => {
    if (!edit) return;
    if (!edit.owner_contact_id) {
      showToast('Choose an owner (client)');
      return;
    }
    if (!edit.address.trim()) {
      showToast('Type the property address');
      return;
    }
    const res = await window.api.properties.save({
      id: edit.id,
      business_id: activeBusinessId,
      owner_contact_id: edit.owner_contact_id,
      address: edit.address.trim(),
      building_name: edit.building_name.trim(),
      notes: edit.notes.trim(),
    });
    if (!res.ok) {
      showToast(res.error || 'Could not save property');
      return;
    }
    setEdit(null);
    bumpRefresh();
    showToast(edit.id ? 'Property updated' : 'Property added');
  };

  const remove = async (p: Property) => {
    if (!window.confirm(`Delete property “${p.address}”?`)) return;
    const res = await window.api.properties.delete(p.id, activeBusinessId);
    if (!res.ok) showToast(res.error || 'Could not delete');
    else {
      showToast('Property deleted');
      bumpRefresh();
    }
  };

  if (openProperty) {
    return (
      <>
        <div className="row">
          <button type="button" className="b ol" onClick={() => setOpenProperty(null)}>
            ← All properties
          </button>
        </div>
        <h1 className="ti">{openProperty.address}</h1>
        <p className="mu">
          {openProperty.owner_name || 'No owner'}
          {openProperty.building_name ? ` · ${openProperty.building_name}` : ''}
        </p>
        <HistoryPanel
          businessId={activeBusinessId}
          title={`${openProperty.address} history`}
          lockedPropertyId={openProperty.id}
          showToast={showToast}
        />
      </>
    );
  }

  return (
    <>
      <div className="row">
        <button type="button" className="b pl" onClick={openNew}>
          New Property
        </button>
        <span className="sp" />
        <input
          className="in"
          style={{ width: 220 }}
          placeholder="Filter properties…"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
      </div>
      <DataTable
        headers={['Address', 'Building', 'Owner', 'Notes', '']}
        rows={filtered.map((p) => ({
          key: p.id,
          onClick: () => setOpenProperty(p),
          cells: [
            p.address,
            p.building_name || '–',
            p.owner_name || '–',
            p.notes || '–',
            <span key="a">
              <button
                type="button"
                className="b ol"
                onClick={(e) => {
                  e.stopPropagation();
                  openEdit(p);
                }}
              >
                Edit
              </button>{' '}
              <button
                type="button"
                className="b ol"
                onClick={(e) => {
                  e.stopPropagation();
                  void remove(p);
                }}
              >
                Delete
              </button>
            </span>,
          ],
        }))}
      />
      {!filtered.length ? <p className="mu">No properties yet. Add one with New Property.</p> : null}

      {edit ? (
        <Modal
          title={edit.id ? 'Edit Property' : 'Add Property'}
          onClose={() => setEdit(null)}
          width={560}
          footer={
            <>
              <button type="button" className="b" onClick={() => setEdit(null)}>
                Cancel
              </button>
              <button type="button" className="b bl" onClick={() => void save()}>
                Save
              </button>
            </>
          }
        >
          <FieldRow label="Owner">
            <AsyncSelect
              value={edit.owner_contact_id || null}
              selectedLabel={edit.owner_label}
              placeholder="Search clients…"
              loadPage={loadOwners}
              onChange={(id, item) =>
                setEdit({
                  ...edit,
                  owner_contact_id: id ? Number(id) : 0,
                  owner_label: item?.label || '',
                })
              }
            />
          </FieldRow>
          <FieldRow label="Address">
            <input
              className="in"
              value={edit.address}
              onChange={(e) => setEdit({ ...edit, address: e.target.value })}
              placeholder="Street address"
            />
          </FieldRow>
          <FieldRow label="Building name">
            <input
              className="in"
              value={edit.building_name}
              onChange={(e) => setEdit({ ...edit, building_name: e.target.value })}
            />
          </FieldRow>
          <FieldRow label="Notes">
            <textarea
              className="in"
              value={edit.notes}
              onChange={(e) => setEdit({ ...edit, notes: e.target.value })}
            />
          </FieldRow>
        </Modal>
      ) : null}
    </>
  );
}

function ContactEditForm({
  contactId,
  initialTab,
  onCancel,
  onSaved,
}: {
  contactId?: number;
  initialTab?: string;
  onCancel: () => void;
  onSaved: (id: number) => void;
}) {
  const activeBusinessId = useAppStore((s) => s.activeBusinessId);
  const businesses = useAppStore((s) => s.businesses);
  const showToast = useAppStore((s) => s.showToast);
  const refreshTick = useAppStore((s) => s.refreshTick);
  const tab = useAppStore((s) => s.tabs.ed || initialTab || 'Contact');
  const setTab = useAppStore((s) => s.setTab);

  const [type, setType] = useState<ContactType>('Client');
  const [folioCode, setFolioCode] = useState('');
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [salutation, setSalutation] = useState('');
  const [company, setCompany] = useState('');
  const [mobile, setMobile] = useState('');
  const [workPhone, setWorkPhone] = useState('');
  const [homePhone, setHomePhone] = useState('');
  const [email, setEmail] = useState('');
  const [additionalEmail, setAdditionalEmail] = useState('');
  const [labelIds, setLabelIds] = useState<number[]>([]);
  const [billingAddress, setBillingAddress] = useState('');
  const [businessId, setBusinessId] = useState(activeBusinessId);
  const [abn, setAbn] = useState('');
  const [notes, setNotes] = useState('');
  const [payee, setPayee] = useState('');
  const [bsb, setBsb] = useState('');
  const [account, setAccount] = useState('');
  const [tradeId, setTradeId] = useState<number | null>(null);
  const [billAccount, setBillAccount] = useState('');
  const [billPriority, setBillPriority] = useState('Normal');
  const [website, setWebsite] = useState('');
  const [gstRegistered, setGstRegistered] = useState(1);
  const [employeeNo, setEmployeeNo] = useState('');
  const [roleId, setRoleId] = useState<number | null>(null);
  const [payTypeId, setPayTypeId] = useState<number | null>(null);
  const [loadedPayTypeId, setLoadedPayTypeId] = useState<number | null>(null);
  const [loadedRateForBasis, setLoadedRateForBasis] = useState('');
  const [rateDollars, setRateDollars] = useState('');
  const [defaultHours, setDefaultHours] = useState<string | number>(0);
  const [startDate, setStartDate] = useState(getTodayISO());
  const [endDate, setEndDate] = useState('');
  const [address1, setAddress1] = useState('');
  const [address2, setAddress2] = useState('');
  const [openingGross, setOpeningGross] = useState('');
  const [openingTax, setOpeningTax] = useState('');
  const [openingSuper, setOpeningSuper] = useState('');
  const [leaveOpeningHours, setLeaveOpeningHours] = useState<Record<number, string>>({});
  const [documents, setDocuments] = useState<DocFormRow[]>([]);
  const [roles, setRoles] = useState<ListItem[]>([]);
  const [payTypes, setPayTypes] = useState<ListItem[]>([]);
  const [trades, setTrades] = useState<ListItem[]>([]);
  const [labelOptions, setLabelOptions] = useState<ListItem[]>([]);
  const [docTypes, setDocTypes] = useState<ListItem[]>([]);
  const [balanceLeaveTypes, setBalanceLeaveTypes] = useState<ListItem[]>([]);
  const [accounts, setAccounts] = useState<Array<{ name: string }>>([]);
  const [saveError, setSaveError] = useState('');

  useEffect(() => {
    void (async () => {
      const [r, p, t, ac, next, labels, docT, leaveT] = await Promise.all([
        window.api.lists.list('roles', false),
        window.api.lists.list('pay_types', false),
        window.api.lists.list('trades', false),
        window.api.portfolio.listAccounts(activeBusinessId),
        window.api.contacts.nextEmployeeNo(),
        window.api.lists.list('labels', false),
        window.api.lists.list('document_types', false),
        window.api.lists.list('leave_types', false),
      ]);
      setRoles(r);
      setPayTypes(p);
      setTrades(t);
      setLabelOptions(labels);
      setDocTypes(docT);
      setBalanceLeaveTypes(leaveT.filter((lt) => leaveTypeMeta(lt).has_balance));
      const expense = ac.filter((a: { type: string }) => a.type === 'Expense');
      setAccounts(expense);
      if (!contactId) {
        setEmployeeNo(next);
        setRoleId((current) => current ?? r[0]?.id ?? null);
        setPayTypeId((current) => current ?? p[0]?.id ?? null);
        setTradeId((current) => current ?? t[0]?.id ?? null);
      } else {
        const contact = await window.api.contacts.get(contactId);
        if (contact?.employee?.role_item_id && !r.some((item) => item.id === contact.employee?.role_item_id)) {
          const allRoles = await window.api.lists.list('roles', true);
          const hidden = allRoles.find((item) => item.id === contact.employee?.role_item_id);
          if (hidden) setRoles([...r, hidden]);
        }
        if (contact?.trade_item_id && !t.some((item) => item.id === contact.trade_item_id)) {
          const allTrades = await window.api.lists.list('trades', true);
          const hidden = allTrades.find((item) => item.id === contact.trade_item_id);
          if (hidden) setTrades([...t, hidden]);
        }
        if (contact?.bill_account && !expense.some((item: { name: string }) => item.name === contact.bill_account)) {
          setAccounts([...expense, { name: contact.bill_account }]);
        }
      }
    })();
  }, [activeBusinessId, contactId, refreshTick]);

  useEffect(() => {
    if (!contactId) return;
    void window.api.contacts.get(contactId).then((c) => {
      if (!c) return;
      setType(c.type);
      setFolioCode(c.folio_code);
      setFirstName(c.first_name || '');
      setLastName(c.last_name || '');
      setSalutation(c.salutation || '');
      setCompany(c.company || '');
      setMobile(c.mobile || '');
      setWorkPhone(c.work_phone || '');
      setHomePhone(c.home_phone || '');
      setEmail(c.email || '');
      setAdditionalEmail(c.additional_email || '');
      setLabelIds(c.label_item_ids || []);
      setBillingAddress(c.billing_address || '');
      setBusinessId(c.business_id);
      setAbn(c.abn || '');
      setDocuments((c.documents || []).map((d) => ({ ...d })));
      setNotes(c.notes || '');
      setPayee(c.payee || '');
      setBsb(c.pay_bsb || '');
      setAccount(c.pay_account || '');
      setTradeId(c.trade_item_id);
      setBillAccount(c.bill_account || '');
      setBillPriority(c.bill_priority || 'Normal');
      setWebsite(c.website || '');
      setGstRegistered(c.gst_registered);
      if (c.employee) {
        setEmployeeNo(c.employee.employee_no);
        setRoleId(c.employee.role_item_id);
        setPayTypeId(c.employee.pay_type_item_id);
        setLoadedPayTypeId(c.employee.pay_type_item_id);
        setLoadedRateForBasis(c.employee.rate_for_basis || c.employee.pay_type_basis || '');
        setRateDollars(String((c.employee.rate_cents || 0) / 100));
        setDefaultHours(c.employee.default_hours || 0);
        setStartDate(c.employee.start_date || getTodayISO());
        setEndDate(c.employee.end_date || '');
        setAddress1(c.employee.address1 || '');
        setAddress2(c.employee.address2 || '');
        setOpeningGross(
          c.employee.opening_ytd_gross_cents
            ? String(c.employee.opening_ytd_gross_cents / 100)
            : ''
        );
        setOpeningTax(
          c.employee.opening_ytd_tax_cents ? String(c.employee.opening_ytd_tax_cents / 100) : ''
        );
        setOpeningSuper(
          c.employee.opening_ytd_super_cents
            ? String(c.employee.opening_ytd_super_cents / 100)
            : ''
        );
      }
      const loMap: Record<number, string> = {};
      for (const lo of c.leave_openings || []) {
        loMap[lo.leave_type_item_id] = String(lo.hours ?? 0);
      }
      setLeaveOpeningHours(loMap);
    });
  }, [contactId]);

  useEffect(() => {
    if (initialTab) setTab('ed', initialTab);
  }, [initialTab, setTab]);

  const selectedPayType = payTypes.find((p) => p.id === payTypeId);
  const payBasis =
    (selectedPayType?.meta as { basis?: string } | undefined)?.basis ||
    JSON.parse(selectedPayType?.meta_json || '{}').basis ||
    'Hourly';
  const rateFieldLabel =
    payBasis === 'Salary'
      ? 'Annual salary'
      : payBasis === 'Daily'
        ? 'Rate per day'
        : 'Hourly rate';

  const buildBasePayload = (id?: number) => ({
    id,
    business_id: businessId,
    type,
    first_name: firstName,
    last_name: lastName,
    salutation,
    company,
    mobile,
    work_phone: workPhone,
    home_phone: homePhone,
    email,
    additional_email: additionalEmail,
    label_item_ids: labelIds,
    billing_address: billingAddress,
    abn,
    notes,
    payee,
    pay_bsb: bsb,
    pay_account: account,
    trade_item_id: type === 'Contractor' ? tradeId : null,
    bill_account: billAccount,
    bill_priority: billPriority,
    website,
    gst_registered: gstRegistered,
    leave_openings:
      type === 'Employee'
        ? balanceLeaveTypes.map((lt) => ({
            leave_type_item_id: lt.id,
            hours: Number(leaveOpeningHours[lt.id] || 0),
          }))
        : undefined,
    employee:
      type === 'Employee'
        ? {
            employee_no: employeeNo,
            role_item_id: roleId,
            pay_type_item_id: payTypeId,
            rate_cents: Math.round(Number(rateDollars || 0) * 100),
            default_hours: defaultHours === '' ? 0 : Number(defaultHours) || 0,
            start_date: startDate,
            end_date: endDate,
            opening_date: startDate,
            address1,
            address2,
            opening_ytd_gross_cents: Math.round(Number(openingGross || 0) * 100),
            opening_ytd_tax_cents: Math.round(Number(openingTax || 0) * 100),
            opening_ytd_super_cents: Math.round(Number(openingSuper || 0) * 100),
          }
        : null,
  });

  const prepareDocumentsForSave = async (id: number): Promise<ContactDocument[]> => {
    const out: ContactDocument[] = [];
    for (const d of documents) {
      if (!d.doc_type_item_id) continue;
      let filePath = d.file_path || null;
      if (d.pending_file) {
        const stored = await window.api.contacts.addAttachment(
          id,
          d.pending_file.name,
          d.pending_file.bytes
        );
        filePath = stored.file_path;
      }
      out.push({
        doc_type_item_id: d.doc_type_item_id,
        reference: d.reference || '',
        issued: d.issued || '',
        expires: d.expires || '',
        file_path: filePath,
      });
    }
    return out;
  };

  const digitsOnly = (v: string) => v.replace(/\D/g, '');
  const lettersOnly = (v: string) => v.replace(/[^A-Za-z\s'.-]/g, '');
  const phoneOnly = (v: string) => v.replace(/[^\d+\s().-]/g, '');

  const validateForm = (): string | null => {
    const emailRe = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    const nameRe = /^[A-Za-z][A-Za-z\s'.-]*$/;
    const phoneRe = /^[+\d][\d\s().-]{5,19}$/;
    const websiteRe = /^(https?:\/\/)?([A-Za-z0-9-]+\.)+[A-Za-z]{2,}(\/.*)?$/i;

    const fullName =
      type === 'Employee'
        ? `${firstName} ${lastName}`.trim() || company.trim()
        : company.trim() || `${firstName} ${lastName}`.trim();
    if (!fullName) return 'Type a name';

    for (const [val, label] of [
      [firstName, 'First name'],
      [lastName, 'Last name'],
      [salutation, 'Salutation'],
    ] as const) {
      if (val.trim() && !nameRe.test(val.trim())) return `${label} must be text only`;
    }
    if (payee.trim() && !/[A-Za-z]/.test(payee.trim())) return 'Payee must include text';

    for (const [val, label] of [
      [mobile, 'Mobile phone'],
      [workPhone, 'Work phone'],
      [homePhone, 'Home phone'],
    ] as const) {
      if (val.trim() && !phoneRe.test(val.trim())) {
        return `${label} must be a valid phone number`;
      }
    }

    if (email.trim() && !emailRe.test(email.trim())) return 'Check the email address';
    if (additionalEmail.trim() && !emailRe.test(additionalEmail.trim())) {
      return 'Check the email address';
    }

    const cleanBsb = digitsOnly(bsb);
    const cleanAcc = digitsOnly(account);
    if (cleanBsb && !/^\d{6}$/.test(cleanBsb)) return 'BSB must be 6 digits';
    if (cleanAcc && !/^\d{6,9}$/.test(cleanAcc)) return 'Account number must be 6 to 9 digits';

    if (type === 'Client' || type === 'Contractor') {
      const abnDigits = digitsOnly(abn);
      if (abnDigits && !/^\d{11}$/.test(abnDigits)) return 'ABN must be 11 digits';
    }
    if (type === 'Contractor' && website.trim() && !websiteRe.test(website.trim())) {
      return 'Website must be a valid URL or domain';
    }
    if (type === 'Employee') {
      const tfn = digitsOnly(abn);
      if (tfn && !/^\d{8,9}$/.test(tfn)) return 'TFN must be 8 or 9 digits';
      if (employeeNo.trim() && !employeeIdCharsOk(employeeNo)) {
        return 'Employee Id must use letters and numbers';
      }
      const hasPayroll = !!roleId || !!payTypeId || Number(rateDollars) > 0;
      if (hasPayroll) {
        if (!roleId) return 'Choose a role';
        if (!payTypeId) return 'Choose a pay type';
        if (!(Number(rateDollars) > 0)) return 'Enter the rate';
      }
    }
    return null;
  };

  const save = async () => {
    setSaveError('');
    const clientErr = validateForm();
    if (clientErr) {
      setSaveError(clientErr);
      showToast(clientErr);
      return;
    }
    const wantsDocs = type === 'Employee' || type === 'Contractor';
    const hasPendingDocs = documents.some((d) => d.pending_file);
    const firstPass = await window.api.contacts.save({
      ...buildBasePayload(contactId),
      abn: digitsOnly(abn),
      pay_bsb: digitsOnly(bsb),
      pay_account: digitsOnly(account),
      documents:
        wantsDocs && contactId && !hasPendingDocs
          ? await prepareDocumentsForSave(contactId)
          : undefined,
    });
    if (!firstPass.ok) {
      const err = firstPass.error || 'Could not save';
      setSaveError(err);
      showToast(err);
      return;
    }
    let savedId = firstPass.contact!.id;
    if (wantsDocs && (hasPendingDocs || !contactId)) {
      const docPayload = await prepareDocumentsForSave(savedId);
      const secondPass = await window.api.contacts.save({
        ...buildBasePayload(savedId),
        abn: digitsOnly(abn),
        pay_bsb: digitsOnly(bsb),
        pay_account: digitsOnly(account),
        documents: docPayload,
      });
      if (!secondPass.ok) {
        const err = secondPass.error || 'Could not save';
        setSaveError(err);
        showToast(err);
        return;
      }
      savedId = secondPass.contact!.id;
    }
    onSaved(savedId);
  };

  const toggleLabel = (id: number) => {
    setLabelIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const pickDocumentFile = (index: number) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.onchange = () => {
      const f = input.files?.[0];
      if (!f) return;
      void (async () => {
        const bytes = new Uint8Array(await f.arrayBuffer());
        setDocuments((rows) => {
          const next = [...rows];
          const row = next[index];
          if (!row) return rows;
          next[index] = { ...row, pending_file: { name: f.name, bytes } };
          return next;
        });
      })();
    };
    input.click();
  };

  return (
    <>
      <h1 className="ti">
        {contactId
          ? `Edit ${type} – ${firstName} ${lastName}${folioCode ? ` (${folioCode})` : ''}`
          : 'New Contact'}
      </h1>
      <Tabs
        items={
          type === 'Client'
            ? ['Contact', 'Details', 'Payment Methods']
            : ['Contact', 'Details', 'Payment Methods', 'Documents']
        }
        active={tab}
        onChange={(v) => setTab('ed', v)}
      />

      {tab === 'Contact' ? (
        <div className="contact-split">
          <div>
          <h2 className="sc">Personal info</h2>
          <FieldRow label="Type">
            <select
              className="in"
              value={type}
              disabled={!!contactId}
              onChange={(e) => setType(e.target.value as ContactType)}
            >
              <option>Client</option>
              <option>Contractor</option>
              <option>Employee</option>
            </select>
          </FieldRow>
          <FieldRow label="First name">
            <input
              className="in"
              value={firstName}
              onChange={(e) => setFirstName(lettersOnly(e.target.value))}
              required
            />
          </FieldRow>
          <FieldRow label="Last name">
            <input
              className="in"
              value={lastName}
              onChange={(e) => setLastName(lettersOnly(e.target.value))}
              required
            />
          </FieldRow>
          <FieldRow label="Salutation">
            <input
              className="in"
              value={salutation}
              onChange={(e) => setSalutation(lettersOnly(e.target.value))}
              required
            />
          </FieldRow>
          <FieldRow label="Company name">
            <input className="in" value={company} onChange={(e) => setCompany(e.target.value)} />
          </FieldRow>
          <FieldRow label="Mobile phone">
            <input
              className="in"
              inputMode="tel"
              value={mobile}
              onChange={(e) => setMobile(phoneOnly(e.target.value))}
              required
            />
          </FieldRow>
          <FieldRow label="Work phone">
            <input
              className="in"
              inputMode="tel"
              value={workPhone}
              onChange={(e) => setWorkPhone(phoneOnly(e.target.value))}
              required
            />
          </FieldRow>
          <FieldRow label="Home phone">
            <input
              className="in"
              inputMode="tel"
              value={homePhone}
              onChange={(e) => setHomePhone(phoneOnly(e.target.value))}
              required
            />
          </FieldRow>
          <FieldRow label="Primary email">
            <input
              className="in"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          </FieldRow>
          <FieldRow label="Additional email">
            <input
              className="in"
              type="email"
              value={additionalEmail}
              onChange={(e) => setAdditionalEmail(e.target.value)}
              required
            />
          </FieldRow>
          <FieldRow label="Labels">
            <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
              {labelOptions.map((l) => (
                <label key={l.id} className="mu">
                  <input
                    type="checkbox"
                    checked={labelIds.includes(l.id)}
                    onChange={() => toggleLabel(l.id)}
                  />{' '}
                  {l.name}
                </label>
              ))}
              {labelOptions.length === 0 ? <span className="mu">–</span> : null}
            </div>
          </FieldRow>
          <FieldRow label="Business">
            <select
              className="in"
              value={businessId}
              onChange={(e) => setBusinessId(Number(e.target.value))}
            >
              {businesses.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </FieldRow>
          <p className="mu">
            Every invoice, bill, job and payslip of this contact uses the business chosen here.
          </p>
          </div>
          <div>
          {type === 'Employee' ? (
            <>
              <h2 className="sc">Business info</h2>
              <FieldRow label="Employee Id">
                <input
                  className="in"
                  value={employeeNo}
                  onChange={(e) => setEmployeeNo(e.target.value)}
                />
              </FieldRow>
              <FieldRow label="TFN">
                <input
                  className="in"
                  inputMode="numeric"
                  value={abn}
                  onChange={(e) => setAbn(digitsOnly(e.target.value).slice(0, 9))}
                  placeholder="8 or 9 digits"
                  required
                />
              </FieldRow>
              <FieldRow label="Role">
                <select
                  className="in"
                  value={roleId || ''}
                  onChange={(e) => setRoleId(Number(e.target.value))}
                >
                  {roles.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
                </select>
              </FieldRow>
              <FieldRow label="Pay type">
                <select
                  className="in"
                  value={payTypeId || ''}
                  onChange={(e) => {
                    const nextId = Number(e.target.value);
                    const nextType = payTypes.find((p) => p.id === nextId);
                    const nextBasis =
                      (nextType?.meta as { basis?: string } | undefined)?.basis ||
                      JSON.parse(nextType?.meta_json || '{}').basis ||
                      'Hourly';
                    if (
                      loadedPayTypeId &&
                      nextId !== loadedPayTypeId &&
                      loadedRateForBasis &&
                      nextBasis !== loadedRateForBasis
                    ) {
                      setRateDollars('');
                    }
                    setPayTypeId(nextId);
                  }}
                >
                  {payTypes.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
                </select>
              </FieldRow>
              <FieldRow label={rateFieldLabel}>
                <NonNegativeInput
                  ariaLabel={rateFieldLabel}
                  value={rateDollars}
                  onValue={setRateDollars}
                />
              </FieldRow>
              {payBasis === 'Hourly' || payBasis === 'Daily' ? (
                <FieldRow label="Default hours per fortnight">
                  <NonNegativeInput
                    ariaLabel="Default hours per pay period"
                    value={defaultHours}
                    onValue={setDefaultHours}
                  />
                </FieldRow>
              ) : null}
              <FieldRow label="Start date">
                <DateField ariaLabel="Start date" value={startDate} onChange={setStartDate} />
              </FieldRow>
              <FieldRow label="End date (optional)">
                <DateField ariaLabel="End date" value={endDate} onChange={setEndDate} />
              </FieldRow>
              {contactId ? <EmployeeWorkPatternPanel contactId={contactId} /> : null}
              <FieldRow label="Address line 1">
                <input className="in" value={address1} onChange={(e) => setAddress1(e.target.value)} />
              </FieldRow>
              <FieldRow label="Address line 2">
                <input className="in" value={address2} onChange={(e) => setAddress2(e.target.value)} />
              </FieldRow>
            </>
          ) : null}

          {type === 'Client' ? (
            <>
              <h2 className="sc">Business info</h2>
              <FieldRow label="Company">
                <input className="in" value={company} onChange={(e) => setCompany(e.target.value)} />
              </FieldRow>
              <FieldRow label="ABN">
                <input
                  className="in"
                  inputMode="numeric"
                  value={abn}
                  onChange={(e) => setAbn(digitsOnly(e.target.value).slice(0, 11))}
                  placeholder="11 digits"
                  required
                />
              </FieldRow>
              <FieldRow label="Billing address">
                <textarea
                  className="in"
                  value={billingAddress}
                  onChange={(e) => setBillingAddress(e.target.value)}
                  required
                />
              </FieldRow>
              <p className="mu" style={{ marginTop: 8 }}>
                Manage properties on the Contacts → Properties tab (linked to this client as owner).
              </p>
            </>
          ) : null}

          {type === 'Contractor' ? (
            <>
              <h2 className="sc">Business info</h2>
              <FieldRow label="Company">
                <input className="in" value={company} onChange={(e) => setCompany(e.target.value)} />
              </FieldRow>
              <FieldRow label="Trade">
                <select
                  className="in"
                  value={tradeId || ''}
                  onChange={(e) => setTradeId(Number(e.target.value))}
                >
                  {trades.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </FieldRow>
              <FieldRow label="ABN">
                <input
                  className="in"
                  inputMode="numeric"
                  value={abn}
                  onChange={(e) => setAbn(digitsOnly(e.target.value).slice(0, 11))}
                  placeholder="11 digits"
                  required
                />
              </FieldRow>
              <FieldRow label="GST registered">
                <Segmented
                  options={['Yes', 'No']}
                  value={gstRegistered ? 'Yes' : 'No'}
                  onChange={(v) => setGstRegistered(v === 'Yes' ? 1 : 0)}
                  width={140}
                />
              </FieldRow>
              <FieldRow label="Bill account">
                <select
                  className="in"
                  value={billAccount}
                  onChange={(e) => setBillAccount(e.target.value)}
                  required
                >
                  <option value="">Select…</option>
                  {accounts.map((a) => (
                    <option key={a.name} value={a.name}>
                      {a.name}
                    </option>
                  ))}
                  {billAccount && !accounts.some((a) => a.name === billAccount) ? (
                    <option value={billAccount}>{billAccount}</option>
                  ) : null}
                </select>
              </FieldRow>
              <FieldRow label="Bill priority">
                <select
                  className="in"
                  value={billPriority}
                  onChange={(e) => setBillPriority(e.target.value)}
                >
                  <option>Normal</option>
                  <option>High</option>
                </select>
              </FieldRow>
              <FieldRow label="Website">
                <input
                  className="in"
                  type="url"
                  value={website}
                  onChange={(e) => setWebsite(e.target.value)}
                  placeholder="example.com"
                  required
                />
              </FieldRow>
            </>
          ) : null}
          </div>
        </div>
      ) : null}

      {tab === 'Details' ? (
        <>
          <h2 className="sc">Notes</h2>
          <textarea className="in" value={notes} onChange={(e) => setNotes(e.target.value)} />
          {type === 'Employee' ? (
            <>
              <h2 className="sc">Opening balances</h2>
              <p className="mu">As at the start date ({formatDateAU(startDate)}).</p>
              <FieldRow label="Opening year-to-date gross">
                <NonNegativeInput
                  ariaLabel="Opening year-to-date gross"
                  value={openingGross}
                  onValue={setOpeningGross}
                />
              </FieldRow>
              <FieldRow label="Opening year-to-date tax">
                <NonNegativeInput
                  ariaLabel="Opening year-to-date tax"
                  value={openingTax}
                  onValue={setOpeningTax}
                />
              </FieldRow>
              <FieldRow label="Opening year-to-date super">
                <NonNegativeInput
                  ariaLabel="Opening year-to-date super"
                  value={openingSuper}
                  onValue={setOpeningSuper}
                />
              </FieldRow>
              {balanceLeaveTypes.map((lt) => (
                <FieldRow key={lt.id} label={`Opening balance (hours) – ${lt.name}`}>
                  <NonNegativeInput
                    ariaLabel={`Opening balance hours ${lt.name}`}
                    value={leaveOpeningHours[lt.id] ?? ''}
                    onValue={(value) =>
                      setLeaveOpeningHours((m) => ({ ...m, [lt.id]: value }))
                    }
                  />
                </FieldRow>
              ))}
            </>
          ) : null}
        </>
      ) : null}

      {tab === 'Payment Methods' ? (
        <>
          <h2 className="sc">Payment methods</h2>
          <FieldRow label="Payee">
            <input
              className="in"
              value={payee}
              onChange={(e) => setPayee(e.target.value)}
              required
            />
          </FieldRow>
          <FieldRow label="BSB">
            <input
              className="in"
              inputMode="numeric"
              value={bsb}
              onChange={(e) => setBsb(digitsOnly(e.target.value).slice(0, 6))}
              placeholder="6 digits"
              required
            />
          </FieldRow>
          <FieldRow label="Account number">
            <input
              className="in"
              inputMode="numeric"
              value={account}
              onChange={(e) => setAccount(digitsOnly(e.target.value).slice(0, 9))}
              placeholder="6–9 digits"
              required
            />
          </FieldRow>
        </>
      ) : null}

      {tab === 'Documents' ? (
        <>
          <div className="row" style={{ marginBottom: 8 }}>
            <button
              type="button"
              className="b ol"
              onClick={() =>
                setDocuments([
                  ...documents,
                  {
                    doc_type_item_id: docTypes[0]?.id || 0,
                    reference: '',
                    issued: '',
                    expires: '',
                  },
                ])
              }
            >
              Add document
            </button>
          </div>
          <DataTable
            headers={['Document type', 'Reference', 'Issued', 'Expires', 'File', '']}
            rows={documents.map((d, i) => ({
              key: i,
              cells: [
                <select
                  key="t"
                  className="in"
                  value={d.doc_type_item_id || ''}
                  onChange={(e) => {
                    const next = [...documents];
                    next[i] = { ...d, doc_type_item_id: Number(e.target.value) };
                    setDocuments(next);
                  }}
                >
                  {docTypes.map((dt) => (
                    <option key={dt.id} value={dt.id}>
                      {dt.name}
                    </option>
                  ))}
                </select>,
                <input
                  key="r"
                  className="in"
                  value={d.reference}
                  onChange={(e) => {
                    const next = [...documents];
                    next[i] = { ...d, reference: e.target.value };
                    setDocuments(next);
                  }}
                />,
                <DateField
                  key="i"
                  ariaLabel="Issued"
                  value={d.issued}
                  onChange={(issued) => {
                    const next = [...documents];
                    next[i] = { ...d, issued };
                    setDocuments(next);
                  }}
                />,
                <DateField
                  key="e"
                  ariaLabel="Expires"
                  value={d.expires}
                  onChange={(expires) => {
                    const next = [...documents];
                    next[i] = { ...d, expires };
                    setDocuments(next);
                  }}
                />,
                <span key="f">
                  {d.pending_file?.name || docFileLabel(d.file_path)}{' '}
                  <button type="button" className="b ol" onClick={() => pickDocumentFile(i)}>
                    Choose…
                  </button>
                </span>,
                <button
                  key="x"
                  type="button"
                  className="b ol"
                  onClick={() => setDocuments(documents.filter((_, j) => j !== i))}
                >
                  Remove
                </button>,
              ],
            }))}
          />
        </>
      ) : null}

      {saveError ? <p className="rt">{saveError}</p> : null}

      <div className="fx">
        <button type="button" className="b" onClick={onCancel}>
          ✖ Cancel
        </button>
        <button type="button" className="b bl" onClick={() => void save()}>
          Save
        </button>
      </div>
    </>
  );
}

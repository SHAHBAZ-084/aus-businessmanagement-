import React, { useEffect, useMemo, useState } from 'react';
import { diffDaysISO, formatDateAU, formatMoney, getTodayISO } from '../../shared/calc';
import {
  Contact,
  ContactDocument,
  ContactType,
  LeaveEntry,
  ListItem,
  Property,
  Task,
} from '../../shared/types';
import { AsyncSelect } from '../components/AsyncSelect';
import { DataTable } from '../components/DataTable';
import { FieldRow, Modal, Pill, Segmented, StatBoxes, Tabs } from '../components/UI';
import { useAppStore } from '../store/useAppStore';
import { contactPickerLabel, makeContactLoadPage } from '../utils/asyncPickers';

function invoiceStatus(inv: {
  paid_date: string | null;
  is_draft: number;
  due_date: string;
}): string {
  if (inv.paid_date) return 'Paid';
  if (inv.is_draft) return 'Draft';
  return inv.due_date < getTodayISO() ? 'Overdue' : 'Due';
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

function contactDocumentAlerts(
  contact: Contact,
  defaultAlertDays: number,
  today = getTodayISO()
): string[] {
  const docs = contact.documents || [];
  const out: string[] = [];
  for (const doc of docs) {
    if (!doc.expires) continue;
    const daysLeft = diffDaysISO(doc.expires, today);
    const typeName = doc.doc_type_name || 'Document';
    if (daysLeft < 0) out.push(`${typeName} expired`);
    else if (daysLeft <= defaultAlertDays) {
      out.push(`${typeName} expires in ${daysLeft} days`);
    }
  }
  if (out.length === 0 && contact.expiring_text) out.push(contact.expiring_text);
  return out;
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
  const settings = useAppStore((s) => s.settings);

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
    }>;
  } | null>(null);
  const [leaveOpen, setLeaveOpen] = useState(false);
  const [leaveTypes, setLeaveTypes] = useState<ListItem[]>([]);
  const [leaveForm, setLeaveForm] = useState({
    typeId: 0,
    first: getTodayISO(),
    last: getTodayISO(),
    notes: '',
  });
  const [leavePreview, setLeavePreview] = useState({ working_days: 0, hours: 0 });
  const [alertsOpen, setAlertsOpen] = useState(false);
  const [actionsOpen, setActionsOpen] = useState(false);
  const [cardSideTab, setCardSideTab] = useState<'Activity' | 'Documents'>('Activity');
  const [labelItems, setLabelItems] = useState<ListItem[]>([]);
  const [attachments, setAttachments] = useState<Array<{ id: number; file_name: string }>>([]);
  const [cardTasks, setCardTasks] = useState<Task[]>([]);
  const [cardTasksCursor, setCardTasksCursor] = useState<string | null>(null);
  const [cardTasksLoadingMore, setCardTasksLoadingMore] = useState(false);
  const [auditLines, setAuditLines] = useState<Array<{ at: string; text: string; audit_no?: number }>>([]);
  const [auditCursor, setAuditCursor] = useState<string | null>(null);
  const [auditLoadingMore, setAuditLoadingMore] = useState(false);

  const tab = tabs.con || 'All';
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [contactStats, setContactStats] = useState({
    clients: 0,
    contractors: 0,
    employees: 0,
    alerts: 0,
  });

  const contactListQuery = (): Record<string, unknown> => {
    const q: Record<string, unknown> = { limit: 50 };
    if (tab === 'Clients') q.type = 'Client';
    else if (tab === 'Contractors') q.type = 'Contractor';
    else if (tab === 'Employees') q.type = 'Employee';
    if (filter.trim()) q.q = filter.trim();
    return q;
  };

  useEffect(() => {
    if (tab === 'Properties') return;
    void (async () => {
      const [page, stats] = await Promise.all([
        window.api.contacts.listPage(activeBusinessId, contactListQuery()),
        window.api.contacts.stats(activeBusinessId),
      ]);
      setContacts(page.rows);
      setNextCursor(page.nextCursor);
      setContactStats(stats);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reload on tab/filter/tick
  }, [activeBusinessId, refreshTick, tab, filter]);

  const loadMoreContacts = async () => {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const page = await window.api.contacts.listPage(activeBusinessId, {
        ...contactListQuery(),
        cursor: nextCursor,
      });
      setContacts((prev) => [...prev, ...page.rows]);
      setNextCursor(page.nextCursor);
    } finally {
      setLoadingMore(false);
    }
  };

  const loadMoreCardTasks = async () => {
    if (!detail || !cardTasksCursor || cardTasksLoadingMore) return;
    setCardTasksLoadingMore(true);
    try {
      const page = await window.api.tasks.listPage(activeBusinessId, {
        contactId: detail.id,
        activeOnly: true,
        limit: 50,
        cursor: cardTasksCursor,
      });
      setCardTasks((prev) => [...prev, ...page.rows]);
      setCardTasksCursor(page.nextCursor);
    } finally {
      setCardTasksLoadingMore(false);
    }
  };

  const loadMoreCardAudit = async () => {
    if (!detail || !auditCursor || auditLoadingMore) return;
    setAuditLoadingMore(true);
    try {
      const page = await window.api.audit.listPage({
        contactId: detail.id,
        limit: 50,
        cursor: auditCursor,
      });
      setAuditLines((prev) => [
        ...prev,
        ...page.rows.map((a) => ({ at: a.at, text: a.text, audit_no: a.audit_no })),
      ]);
      setAuditCursor(page.nextCursor);
    } finally {
      setAuditLoadingMore(false);
    }
  };

  useEffect(() => {
    if (!actionsOpen) return;
    const close = () => setActionsOpen(false);
    document.addEventListener('click', close);
    return () => document.removeEventListener('click', close);
  }, [actionsOpen]);

  useEffect(() => {
    if (contactView.kind === 'list' || !contactView.id) {
      setDetail(null);
      setCardTasks([]);
      setCardTasksCursor(null);
      setAuditLines([]);
      setAuditCursor(null);
      return;
    }
    void (async () => {
      const c = await window.api.contacts.get(contactView.id!);
      setDetail(c);
      if (c) {
        const [atts, taskPage, auditPage, labels] = await Promise.all([
          window.api.contacts.listAttachments(c.id),
          window.api.tasks.listPage(activeBusinessId, {
            contactId: c.id,
            activeOnly: true,
            limit: 50,
          }),
          window.api.audit.listPage({ contactId: c.id, limit: 50 }),
          window.api.lists.list('labels', false),
        ]);
        setAttachments(atts);
        setCardTasks(taskPage.rows);
        setCardTasksCursor(taskPage.nextCursor);
        setAuditLines(auditPage.rows.map((a) => ({ at: a.at, text: a.text, audit_no: a.audit_no })));
        setAuditCursor(auditPage.nextCursor);
        setLabelItems(labels);
      }
      if (c?.type === 'Employee') {
        const [lv, bal] = await Promise.all([
          window.api.leave.list(activeBusinessId),
          window.api.contacts.leaveBalances(c.id),
        ]);
        setLeave(lv.filter((x) => x.contact_id === c.id));
        setBalances(bal);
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
    const rows = folio.rows.filter((r) => {
      if (foTab === 'Pending Bills') return r.type === 'Bill';
      if (foTab === 'Paid Bills') return r.type === 'Payment';
      if (foTab === 'Pending Invoice') return r.type === 'Invoice';
      return true;
    });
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
          headers={['Audit #', 'Date', 'Ref', 'Type', 'Property', 'Summary', '>Debit', '>Credit']}
          rows={rows.map((r, i) => ({
            key: i,
            cells: [
              r.audit_no,
              formatDateAU(r.date),
              r.ref,
              <Pill key="t" label={r.type} />,
              r.property || '–',
              r.summary,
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
        : `${formatMoney(emp?.rate_cents || 0)} per hour`;
    const labelText =
      detail.label_item_ids
        .map((id) => labelItems.find((l) => l.id === id)?.name)
        .filter(Boolean)
        .join(', ') || '–';
    const docAlerts = contactDocumentAlerts(
      detail,
      Number(settings?.doc_expiry_alert_days || 90)
    );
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

    return (
      <>
        <h1 className="ti">{detail.name}</h1>
        <div className="row">
          <button
            type="button"
            className="b"
            onClick={() => useAppStore.getState().navigate('tsk')}
          >
            Task
          </button>
          <button type="button" className="b" onClick={() => setAlertsOpen(true)}>
            Alerts
          </button>
          <div style={{ position: 'relative' }}>
            <button
              type="button"
              className="b ol"
              onClick={(e) => {
                e.stopPropagation();
                setActionsOpen((v) => !v);
              }}
            >
              Actions ▾
            </button>
            {actionsOpen ? (
              <div
                className="card"
                style={{
                  position: 'absolute',
                  top: '100%',
                  left: 0,
                  zIndex: 20,
                  minWidth: 180,
                  marginTop: 4,
                }}
                onClick={(e) => e.stopPropagation()}
              >
                <button
                  type="button"
                  className="b"
                  style={{ display: 'block', width: '100%', textAlign: 'left' }}
                  onClick={async () => {
                    setActionsOpen(false);
                    await window.api.contacts.archive(detail.id, true);
                    bumpRefresh();
                    setContactView({ kind: 'list' });
                    showToast('Contact archived');
                  }}
                >
                  Archive contact
                </button>
                <button
                  type="button"
                  className="b"
                  style={{ display: 'block', width: '100%', textAlign: 'left', marginTop: 4 }}
                  onClick={() => {
                    setActionsOpen(false);
                    void (async () => {
                      const html = await window.api.documents.render(
                        'contact',
                        detail.id,
                        activeBusinessId
                      );
                      await window.api.documents.print(html);
                    })();
                  }}
                >
                  Print contact
                </button>
              </div>
            ) : null}
          </div>
          <button type="button" className="b ol" onClick={() => setContactView({ kind: 'list' })}>
            ← All contacts
          </button>
        </div>
        <div className="cl">
          <div>
            <div className="sh">
              <h3>People</h3>
              <div className="ib">
                <button type="button" aria-label="Upload" onClick={attachFile}>
                  ↑
                </button>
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
              <h3>{detail.type}</h3>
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
                    <tr>
                      <td>Payment terms</td>
                      <td>
                        {(detail.payment_terms_days ?? settings?.payment_terms_days ?? 14) +
                          ' days'}
                      </td>
                    </tr>
                    <tr>
                      <td>Prices include GST</td>
                      <td>{detail.price_mode_default === 'exclusive' ? 'No' : 'Yes'}</td>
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
                    <tr>
                      <td>Payment terms</td>
                      <td>
                        {(detail.payment_terms_days ?? settings?.payment_terms_days ?? 14) +
                          ' days'}
                      </td>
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
                      <td>Documents</td>
                      <td>
                        {detail.docs_expiring ? (
                          <>
                            <Pill label="Expiring" /> {detail.expiring_text}
                          </>
                        ) : (
                          <Pill label="Up to date" />
                        )}
                      </td>
                    </tr>
                    <tr>
                      <td>Tax-free threshold</td>
                      <td>{emp.tax_free_threshold ? 'Yes' : 'No'}</td>
                    </tr>
                    <tr>
                      <td>Tax scale</td>
                      <td>{emp.tax_scale_name || '–'}</td>
                    </tr>
                    <tr>
                      <td>Super fund</td>
                      <td>{emp.super_fund || '–'}</td>
                    </tr>
                    <tr>
                      <td>Super member number</td>
                      <td>{emp.super_member_no || '–'}</td>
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
                    <tr>
                      <td>Extra tax withheld</td>
                      <td>
                        {emp.extra_withholding_cents
                          ? formatMoney(emp.extra_withholding_cents)
                          : '–'}
                      </td>
                    </tr>
                    {balances.map((b) => (
                      <tr key={b.leave_type_name}>
                        <td>{b.leave_type_name}</td>
                        <td>{b.hours.toFixed(2)} hours</td>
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
                      setLeaveForm((f) => ({ ...f, first: today, last: today, notes: '' }));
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
                      l.hours.toFixed(2),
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
            <Tabs
              items={['Activity', 'Documents']}
              active={cardSideTab}
              onChange={(v) => setCardSideTab(v as 'Activity' | 'Documents')}
            />
            {cardSideTab === 'Activity' ? (
              <>
                <b>Active</b>
                {cardTasks.length ? (
                  cardTasks.map((t) => (
                    <p key={t.task_no}>
                      {t.summary}
                      <br />
                      <span className="mu">
                        Due {t.due_date ? formatDateAU(t.due_date) : '–'}
                      </span>
                    </p>
                  ))
                ) : (
                  <p className="mu">
                    <i>No tasks</i>
                  </p>
                )}
                {cardTasksCursor ? (
                  <button
                    type="button"
                    className="b ol"
                    disabled={cardTasksLoadingMore}
                    onClick={() => void loadMoreCardTasks()}
                  >
                    {cardTasksLoadingMore ? 'Loading…' : 'Load more'}
                  </button>
                ) : null}
                <b>Recent History</b>
                {auditLines.length ? (
                  auditLines.map((a, i) => (
                    <p key={a.audit_no ?? i} className="mu">
                      {a.at} — {a.text}
                    </p>
                  ))
                ) : (
                  <p className="mu">
                    <i>No history</i>
                  </p>
                )}
                {auditCursor ? (
                  <button
                    type="button"
                    className="b ol"
                    disabled={auditLoadingMore}
                    onClick={() => void loadMoreCardAudit()}
                  >
                    {auditLoadingMore ? 'Loading…' : 'Load more'}
                  </button>
                ) : null}
              </>
            ) : (
              <>
                <b>Attached files</b>
                {attachments.length ? (
                  attachments.map((a) => (
                    <p key={a.id} className="mu">
                      {a.file_name}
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
                          docFileLabel(d.file_path),
                        ],
                      }))}
                    />
                  </>
                ) : null}
              </>
            )}
          </div>
        </div>

        {alertsOpen ? (
          <Modal
            title={`Alerts – ${detail.name}`}
            onClose={() => setAlertsOpen(false)}
            width={480}
            footer={
              <button type="button" className="b ol" onClick={() => setAlertsOpen(false)}>
                Close
              </button>
            }
          >
            {docAlerts.length ? (
              <ul>
                {docAlerts.map((text) => (
                  <li key={text}>{text}</li>
                ))}
              </ul>
            ) : (
              <p className="mu">No alerts</p>
            )}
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
                    const res = await window.api.leave.record({
                      contact_id: detail.id,
                      leave_type_item_id: leaveForm.typeId,
                      first_day: leaveForm.first,
                      last_day: leaveForm.last,
                      notes: leaveForm.notes,
                    });
                    if (!res.ok) {
                      showToast(res.error || 'Could not save leave');
                      return;
                    }
                    setLeaveOpen(false);
                    setLeaveForm((f) => ({ ...f, notes: '' }));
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
              <input
                className="in"
                type="date"
                value={leaveForm.first}
                onChange={(e) =>
                  setLeaveForm({ ...leaveForm, first: e.target.value, last: e.target.value })
                }
              />
            </FieldRow>
            <FieldRow label="Last day">
              <input
                className="in"
                type="date"
                value={leaveForm.last}
                onChange={(e) => setLeaveForm({ ...leaveForm, last: e.target.value })}
              />
            </FieldRow>
            <p className="mu">
              {leavePreview.working_days} working days = {leavePreview.hours} hours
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
        headers={['Folio', 'Name', 'Type', 'Phone', 'Email', '>Balance']}
        rows={filtered.map((c) => ({
          key: c.id,
          onClick: () => setContactView({ kind: 'card', id: c.id }),
          cells: [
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
      {nextCursor ? (
        <div className="row" style={{ marginTop: 10 }}>
          <button
            type="button"
            className="b ol"
            disabled={loadingMore}
            onClick={() => void loadMoreContacts()}
          >
            {loadingMore ? 'Loading…' : 'Load more'}
          </button>
          <span className="mu">Showing {filtered.length}</span>
        </div>
      ) : null}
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
          cells: [
            p.address,
            p.building_name || '–',
            p.owner_name || '–',
            p.notes || '–',
            <span key="a">
              <button type="button" className="b ol" onClick={() => openEdit(p)}>
                Edit
              </button>{' '}
              <button type="button" className="b ol" onClick={() => void remove(p)}>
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
  const settings = useAppStore((s) => s.settings);
  const showToast = useAppStore((s) => s.showToast);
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
  const [paymentTerms, setPaymentTerms] = useState(settings?.payment_terms_days ?? 14);
  const [priceMode, setPriceMode] = useState<'inclusive' | 'exclusive'>(
    settings?.default_price_mode || 'inclusive'
  );
  const [website, setWebsite] = useState('');
  const [gstRegistered, setGstRegistered] = useState(1);
  const [employeeNo, setEmployeeNo] = useState('');
  const [roleId, setRoleId] = useState<number | null>(null);
  const [payTypeId, setPayTypeId] = useState<number | null>(null);
  const [rateDollars, setRateDollars] = useState('');
  const [defaultHours, setDefaultHours] = useState(0);
  const [startDate, setStartDate] = useState(getTodayISO());
  const [address1, setAddress1] = useState('');
  const [address2, setAddress2] = useState('');
  const [taxFree, setTaxFree] = useState(1);
  const [taxScaleId, setTaxScaleId] = useState<number | null>(null);
  const [extraTax, setExtraTax] = useState('');
  const [superFund, setSuperFund] = useState('');
  const [superMem, setSuperMem] = useState('');
  const [openingGross, setOpeningGross] = useState('');
  const [openingTax, setOpeningTax] = useState('');
  const [openingSuper, setOpeningSuper] = useState('');
  const [leaveOpeningHours, setLeaveOpeningHours] = useState<Record<number, string>>({});
  const [documents, setDocuments] = useState<DocFormRow[]>([]);
  const [docsExpiring, setDocsExpiring] = useState(false);
  const [roles, setRoles] = useState<ListItem[]>([]);
  const [payTypes, setPayTypes] = useState<ListItem[]>([]);
  const [trades, setTrades] = useState<ListItem[]>([]);
  const [labelOptions, setLabelOptions] = useState<ListItem[]>([]);
  const [docTypes, setDocTypes] = useState<ListItem[]>([]);
  const [balanceLeaveTypes, setBalanceLeaveTypes] = useState<ListItem[]>([]);
  const [scales, setScales] = useState<Array<{ id: number; name: string }>>([]);
  const [accounts, setAccounts] = useState<Array<{ name: string }>>([]);
  const [saveError, setSaveError] = useState('');

  useEffect(() => {
    void (async () => {
      const [r, p, t, sc, ac, next, labels, docT, leaveT] = await Promise.all([
        window.api.lists.list('roles', false),
        window.api.lists.list('pay_types', false),
        window.api.lists.list('trades', false),
        window.api.tax.listScales(),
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
      setScales(sc.filter((s: { active: number }) => s.active));
      setAccounts(ac.filter((a: { type: string }) => a.type === 'Expense'));
      if (!contactId) setEmployeeNo(next);
      if (r[0]) setRoleId(r[0].id);
      if (p[0]) setPayTypeId(p[0].id);
      if (t[0]) setTradeId(t[0].id);
      if (sc[0]) setTaxScaleId(sc[0].id);
    })();
  }, [activeBusinessId, contactId]);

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
      setDocsExpiring(!!c.docs_expiring);
      setDocuments((c.documents || []).map((d) => ({ ...d })));
      setNotes(c.notes || '');
      setPayee(c.payee || '');
      setBsb(c.pay_bsb || '');
      setAccount(c.pay_account || '');
      setTradeId(c.trade_item_id);
      setBillAccount(c.bill_account || '');
      setBillPriority(c.bill_priority || 'Normal');
      setPaymentTerms(c.payment_terms_days ?? settings?.payment_terms_days ?? 14);
      setPriceMode(c.price_mode_default || settings?.default_price_mode || 'inclusive');
      setWebsite(c.website || '');
      setGstRegistered(c.gst_registered);
      if (c.employee) {
        setEmployeeNo(c.employee.employee_no);
        setRoleId(c.employee.role_item_id);
        setPayTypeId(c.employee.pay_type_item_id);
        setRateDollars(String((c.employee.rate_cents || 0) / 100));
        setDefaultHours(c.employee.default_hours || 0);
        setStartDate(c.employee.start_date || getTodayISO());
        setAddress1(c.employee.address1 || '');
        setAddress2(c.employee.address2 || '');
        setTaxFree(c.employee.tax_free_threshold);
        setTaxScaleId(c.employee.tax_scale_id);
        setExtraTax(
          c.employee.extra_withholding_cents
            ? String(c.employee.extra_withholding_cents / 100)
            : ''
        );
        setSuperFund(c.employee.super_fund || '');
        setSuperMem(c.employee.super_member_no || '');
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
  }, [contactId, settings]);

  useEffect(() => {
    if (initialTab) setTab('ed', initialTab);
  }, [initialTab, setTab]);

  const selectedPayType = payTypes.find((p) => p.id === payTypeId);
  const payBasis =
    (selectedPayType?.meta as { basis?: string } | undefined)?.basis ||
    JSON.parse(selectedPayType?.meta_json || '{}').basis ||
    'Hourly';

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
    payment_terms_days: type === 'Client' || type === 'Contractor' ? paymentTerms : null,
    price_mode_default: type === 'Client' ? priceMode : null,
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
            default_hours: defaultHours,
            start_date: startDate,
            opening_date: startDate,
            address1,
            address2,
            tax_free_threshold: taxFree,
            tax_scale_id: taxScaleId,
            extra_withholding_cents: Math.round(Number(extraTax || 0) * 100),
            super_fund: superFund,
            super_member_no: superMem,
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
      if (paymentTerms != null && String(paymentTerms).trim() !== '') {
        const pt = Number(paymentTerms);
        if (!Number.isInteger(pt) || pt < 0) {
          return 'Payment terms must be a whole number of days';
        }
      }
    }
    if (type === 'Contractor' && website.trim() && !websiteRe.test(website.trim())) {
      return 'Website must be a valid URL or domain';
    }
    if (type === 'Employee') {
      const tfn = digitsOnly(abn);
      if (tfn && !/^\d{8,9}$/.test(tfn)) return 'TFN must be 8 or 9 digits';
      if (employeeNo.trim() && !/^\d+$/.test(employeeNo.trim())) {
        return 'Employee Id must be numeric';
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
        <>
          <h2 className="sc">People</h2>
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

          {type === 'Employee' ? (
            <>
              <h2 className="sc">Employee</h2>
              <FieldRow label="Employee Id">
                <input
                  className="in"
                  inputMode="numeric"
                  value={employeeNo}
                  onChange={(e) => setEmployeeNo(digitsOnly(e.target.value))}
                  required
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
                  onChange={(e) => setPayTypeId(Number(e.target.value))}
                >
                  {payTypes.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
                </select>
              </FieldRow>
              <FieldRow label={payBasis === 'Salary' ? 'Annual salary' : 'Hourly rate'}>
                <input
                  className="in"
                  type="number"
                  value={rateDollars}
                  onChange={(e) => setRateDollars(e.target.value)}
                />
              </FieldRow>
              {payBasis === 'Hourly' ? (
                <FieldRow label="Default hours per pay period">
                  <input
                    className="in"
                    type="number"
                    value={defaultHours}
                    onChange={(e) => setDefaultHours(Number(e.target.value))}
                  />
                </FieldRow>
              ) : null}
              <FieldRow label="Start date">
                <input
                  className="in"
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                />
              </FieldRow>
              <FieldRow label="Address line 1">
                <input className="in" value={address1} onChange={(e) => setAddress1(e.target.value)} />
              </FieldRow>
              <FieldRow label="Address line 2">
                <input className="in" value={address2} onChange={(e) => setAddress2(e.target.value)} />
              </FieldRow>
              <FieldRow label="Tax-free threshold claimed">
                <Segmented
                  options={['Yes', 'No']}
                  value={taxFree ? 'Yes' : 'No'}
                  onChange={(v) => setTaxFree(v === 'Yes' ? 1 : 0)}
                  width={140}
                />
              </FieldRow>
              <FieldRow label="Tax scale">
                <select
                  className="in"
                  value={taxScaleId || ''}
                  onChange={(e) => setTaxScaleId(Number(e.target.value))}
                >
                  {scales.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </FieldRow>
              <FieldRow label="Extra tax withheld per pay">
                <input
                  className="in"
                  type="number"
                  value={extraTax}
                  onChange={(e) => setExtraTax(e.target.value)}
                />
              </FieldRow>
              <FieldRow label="Super fund name">
                <input className="in" value={superFund} onChange={(e) => setSuperFund(e.target.value)} />
              </FieldRow>
              <FieldRow label="Super member number">
                <input className="in" value={superMem} onChange={(e) => setSuperMem(e.target.value)} />
              </FieldRow>
              <FieldRow label="Documents status">
                {docsExpiring ? <Pill label="Expiring" /> : <Pill label="Up to date" />}
              </FieldRow>
            </>
          ) : null}

          {type === 'Client' ? (
            <>
              <h2 className="sc">Client</h2>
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
              <FieldRow label="Payment terms (days)">
                <input
                  className="in"
                  type="number"
                  min={0}
                  step={1}
                  value={paymentTerms}
                  onChange={(e) => setPaymentTerms(Number(e.target.value))}
                  required
                />
              </FieldRow>
              <FieldRow label="Prices include GST">
                <Segmented
                  options={['Yes', 'No']}
                  value={priceMode === 'inclusive' ? 'Yes' : 'No'}
                  onChange={(v) => setPriceMode(v === 'Yes' ? 'inclusive' : 'exclusive')}
                  width={140}
                />
              </FieldRow>
              <p className="mu" style={{ marginTop: 8 }}>
                Manage properties on the Contacts → Properties tab (linked to this client as owner).
              </p>
            </>
          ) : null}

          {type === 'Contractor' ? (
            <>
              <h2 className="sc">Contractor</h2>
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
              <FieldRow label="Payment terms (days)">
                <input
                  className="in"
                  type="number"
                  min={0}
                  step={1}
                  value={paymentTerms}
                  onChange={(e) => setPaymentTerms(Number(e.target.value))}
                  required
                />
              </FieldRow>
            </>
          ) : null}
        </>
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
                <input
                  className="in"
                  type="number"
                  value={openingGross}
                  onChange={(e) => setOpeningGross(e.target.value)}
                />
              </FieldRow>
              <FieldRow label="Opening year-to-date tax">
                <input
                  className="in"
                  type="number"
                  value={openingTax}
                  onChange={(e) => setOpeningTax(e.target.value)}
                />
              </FieldRow>
              <FieldRow label="Opening year-to-date super">
                <input
                  className="in"
                  type="number"
                  value={openingSuper}
                  onChange={(e) => setOpeningSuper(e.target.value)}
                />
              </FieldRow>
              {balanceLeaveTypes.map((lt) => (
                <FieldRow key={lt.id} label={`Opening balance (hours) – ${lt.name}`}>
                  <input
                    className="in"
                    type="number"
                    value={leaveOpeningHours[lt.id] ?? ''}
                    onChange={(e) =>
                      setLeaveOpeningHours((m) => ({ ...m, [lt.id]: e.target.value }))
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
                <input
                  key="i"
                  className="in"
                  type="date"
                  value={d.issued}
                  onChange={(e) => {
                    const next = [...documents];
                    next[i] = { ...d, issued: e.target.value };
                    setDocuments(next);
                  }}
                />,
                <input
                  key="e"
                  className="in"
                  type="date"
                  value={d.expires}
                  onChange={(e) => {
                    const next = [...documents];
                    next[i] = { ...d, expires: e.target.value };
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

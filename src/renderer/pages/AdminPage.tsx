import React, { useEffect, useState } from 'react';
import { BUSINESS_COLOUR_NAMES } from '../../shared/constants';
import { formatDateAU, getTodayISO } from '../../shared/calc';
import { TABLE_PAGE_SIZE } from '../../shared/paging';
import {
  BackupRow,
  BackupStatus,
  Business,
  ListItem,
  PublicHoliday,
  SettingsMap,
  TaxCode,
  TaxScale,
  TaxScaleRow,
} from '../../shared/types';
import { DataTable } from '../components/DataTable';
import { TablePager } from '../components/TablePager';
import { BusinessLogo, FieldRow, Modal, Pill, Segmented, Tabs } from '../components/UI';
import { useAppStore } from '../store/useAppStore';

export function AdminPage() {
  const admSub = useAppStore((s) => s.admSub);
  if (admSub === 'bz') return <BusinessesAdmin />;
  if (admSub === 'cs') return <CompanySettings />;
  if (admSub === 'bk') return <BankingDetails />;
  if (admSub === 'tx') return <TaxAdmin />;
  if (admSub === 'pl') return <PayrollLeaveAdmin />;
  if (admSub === 'wa') return <WorkAlertsAdmin />;
  if (admSub === 'ls') return <ListsAdmin />;
  if (admSub === 'sc') return <SecurityAdmin />;
  if (admSub === 'ap') return <AppearanceAdmin />;
  if (admSub === 'au') return <AuditAdmin />;
  return <BackupAdmin />;
}

function BusinessesAdmin() {
  const refreshTick = useAppStore((s) => s.refreshTick);
  const showToast = useAppStore((s) => s.showToast);
  const refresh = useAppStore((s) => s.refresh);
  const [rows, setRows] = useState<Business[]>([]);
  const [edit, setEdit] = useState<Partial<Business> | null>(null);
  const [isNew, setIsNew] = useState(false);

  useEffect(() => {
    void window.api.businesses.list().then(setRows);
  }, [refreshTick]);

  const save = async () => {
    if (!edit?.name?.trim()) {
      showToast('Type the business name');
      return;
    }
    const res = await window.api.businesses.save(edit);
    if (!res.ok) {
      showToast(res.error || 'Could not save');
      return;
    }
    setEdit(null);
    await refresh();
    showToast('Business saved');
  };

  return (
    <>
      <div className="row">
        <h1 className="ti" style={{ margin: 0 }}>
          Businesses
        </h1>
        <span className="sp" />
        <button
          type="button"
          className="b pl"
          onClick={() => {
            setIsNew(true);
            setEdit({
              name: '',
              legal_name: '',
              abn: '',
              address: '',
              bank_account_name: '',
              bank_name: '',
              bsb: '',
              account_no: '',
              color_name: 'Blue',
              eft_enabled: 1,
            });
          }}
        >
          + Add business
        </button>
      </div>
      <p className="mu">
        Shared by the whole system. Each business has its own contacts, invoices, bills, jobs,
        payroll, numbering and top-bar colour. Things that belong to one business only (rates,
        templates, user roles) are in Portfolio Settings.
      </p>
      <DataTable
        headers={['Business', 'Legal name', 'ABN', 'Address', '>Staff', '>Clients', '', '']}
        rows={rows.map((b) => ({
          key: b.id,
          cells: [
            <span key="n" style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              <BusinessLogo business={b} height={26} /> <b>{b.name}</b>
            </span>,
            b.legal_name,
            b.abn,
            b.address,
            b.staff_count ?? 0,
            b.client_count ?? 0,
            <button
              key="e"
              type="button"
              className="b ol"
              onClick={() => {
                setIsNew(false);
                setEdit({ ...b });
              }}
            >
              Edit
            </button>,
            <button
              key="d"
              type="button"
              className="b ol"
              onClick={async () => {
                const res = await window.api.businesses.delete(b.id);
                if (!res.ok) showToast(res.error || 'Cannot delete');
                else {
                  await refresh();
                  showToast('Business deleted');
                }
              }}
            >
              Delete
            </button>,
          ],
        }))}
      />

      {edit ? (
        <Modal
          title={isNew ? 'Add business' : `Edit business – ${edit.name}`}
          onClose={() => setEdit(null)}
          width={640}
          footer={
            <>
              <button type="button" className="b ol" onClick={() => setEdit(null)}>
                Cancel
              </button>
              <button type="button" className="b bl" onClick={() => void save()}>
                Save
              </button>
            </>
          }
        >
          <FieldRow label="Business name">
            <input
              className="in"
              value={edit.name || ''}
              onChange={(e) => setEdit({ ...edit, name: e.target.value })}
            />
          </FieldRow>
          <FieldRow label="Legal name (printed on payslips)">
            <input
              className="in"
              value={edit.legal_name || ''}
              onChange={(e) => setEdit({ ...edit, legal_name: e.target.value })}
            />
          </FieldRow>
          <FieldRow label="ABN">
            <input
              className="in"
              value={edit.abn || ''}
              onChange={(e) => setEdit({ ...edit, abn: e.target.value })}
            />
          </FieldRow>
          <FieldRow label="Address">
            <input
              className="in"
              value={edit.address || ''}
              onChange={(e) => setEdit({ ...edit, address: e.target.value })}
            />
          </FieldRow>
          <h2 className="sc">Bank details</h2>
          <FieldRow label="Account name">
            <input
              className="in"
              value={edit.bank_account_name || ''}
              onChange={(e) => setEdit({ ...edit, bank_account_name: e.target.value })}
            />
          </FieldRow>
          <FieldRow label="Bank">
            <input
              className="in"
              value={edit.bank_name || ''}
              onChange={(e) => setEdit({ ...edit, bank_name: e.target.value })}
            />
          </FieldRow>
          <FieldRow label="BSB">
            <input
              className="in"
              value={edit.bsb || ''}
              onChange={(e) => setEdit({ ...edit, bsb: e.target.value })}
            />
          </FieldRow>
          <FieldRow label="Account number">
            <input
              className="in"
              value={edit.account_no || ''}
              onChange={(e) => setEdit({ ...edit, account_no: e.target.value })}
            />
          </FieldRow>
          <h2 className="sc">Logo and colour</h2>
          <FieldRow label="Top bar colour">
            <select
              className="in"
              value={edit.color_name || 'Blue'}
              onChange={(e) => setEdit({ ...edit, color_name: e.target.value })}
            >
              {BUSINESS_COLOUR_NAMES.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </FieldRow>
          {!isNew && edit.id ? (
            <div className="row">
              <input
                type="file"
                accept="image/*"
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  if (!f || !edit.id) return;
                  const buf = new Uint8Array(await f.arrayBuffer());
                  await window.api.businesses.setLogo(edit.id, buf, f.name);
                  await refresh();
                  showToast('Logo uploaded');
                }}
              />
              <button
                type="button"
                className="b ol"
                onClick={async () => {
                  if (!edit.id) return;
                  await window.api.businesses.removeLogo(edit.id);
                  await refresh();
                }}
              >
                Remove logo
              </button>
            </div>
          ) : null}
        </Modal>
      ) : null}
    </>
  );
}

function SettingForm({
  title,
  keys,
}: {
  title: string;
  keys: Array<{ key: keyof SettingsMap | string; label: string; type?: string; hint?: string }>;
}) {
  const settings = useAppStore((s) => s.settings);
  const refresh = useAppStore((s) => s.refresh);
  const showToast = useAppStore((s) => s.showToast);
  const [form, setForm] = useState<Record<string, unknown>>({});

  useEffect(() => {
    if (!settings) return;
    const next: Record<string, unknown> = {};
    keys.forEach((k) => {
      next[k.key] = (settings as Record<string, unknown>)[k.key];
    });
    setForm(next);
  }, [settings, keys]);

  const save = async () => {
    await window.api.settings.save(form as Partial<SettingsMap>);
    await refresh();
    showToast('Saved');
  };

  return (
    <>
      <h1 className="ti">{title}</h1>
      {keys.map((k) => (
        <FieldRow key={k.key} label={k.label}>
          {k.type === 'yesno' ? (
            <Segmented
              options={['Yes', 'No']}
              value={form[k.key] ? 'Yes' : 'No'}
              onChange={(v) => setForm({ ...form, [k.key]: v === 'Yes' })}
              width={140}
            />
          ) : k.type === 'select-start' ? (
            <select
              className="in"
              value={String(form[k.key] || 'Last used business')}
              onChange={(e) => setForm({ ...form, [k.key]: e.target.value })}
            >
              <option>Last used business</option>
              <option>Ask me</option>
            </select>
          ) : k.type === 'weekdays' ? (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
              {WEEKDAYS.map((d) => {
                const selected = Array.isArray(form[k.key])
                  ? (form[k.key] as string[]).includes(d)
                  : String(form[k.key] || '')
                      .split(',')
                      .map((x) => x.trim())
                      .includes(d);
                return (
                  <label key={d} style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                    <input
                      type="checkbox"
                      checked={selected}
                      onChange={(e) => {
                        const cur = Array.isArray(form[k.key])
                          ? [...(form[k.key] as string[])]
                          : String(form[k.key] || '')
                              .split(',')
                              .map((x) => x.trim())
                              .filter(Boolean);
                        const next = e.target.checked
                          ? WEEKDAYS.filter((x) => cur.includes(x) || x === d)
                          : cur.filter((x) => x !== d);
                        setForm({ ...form, [k.key]: next });
                      }}
                    />
                    {d}
                  </label>
                );
              })}
            </div>
          ) : (
            <input
              className="in"
              type={k.type || 'text'}
              value={
                Array.isArray(form[k.key])
                  ? (form[k.key] as string[]).join(', ')
                  : String(form[k.key] ?? '')
              }
              onChange={(e) => {
                const v = k.type === 'number' ? Number(e.target.value) : e.target.value;
                setForm({ ...form, [k.key]: v });
              }}
            />
          )}
        </FieldRow>
      ))}
      <button type="button" className="b bl" onClick={() => void save()}>
        Save
      </button>
    </>
  );
}

const DASHBOARD_CARD_KEYS: Array<{ key: string; label: string }> = [
  { key: 'tile_active_jobs', label: 'Active jobs tile' },
  { key: 'tile_invoices_due', label: 'Invoices due tile' },
  { key: 'tile_bills_due', label: 'Bills due tile' },
  { key: 'tile_bills_overdue', label: 'Bills overdue tile' },
  { key: 'tile_payroll_due', label: 'Payroll due tile' },
  { key: 'tile_on_leave', label: 'On leave today tile' },
  { key: 'card_jobs_to_move', label: 'Jobs to move on' },
  { key: 'card_arrears', label: 'Unpaid invoices – overdue' },
  { key: 'card_expiring_docs', label: 'Expiring documents' },
  { key: 'card_backup', label: 'Backup' },
  { key: 'card_active_jobs', label: 'Active Jobs chart' },
  { key: 'card_revenue', label: 'Revenue by month' },
  { key: 'card_tasks', label: 'Tasks' },
];

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

function CompanySettings() {
  const settings = useAppStore((s) => s.settings);
  const refresh = useAppStore((s) => s.refresh);
  const showToast = useAppStore((s) => s.showToast);
  const [form, setForm] = useState<Partial<SettingsMap>>({});
  const [whOpen, setWhOpen] = useState(false);
  const [instrOpen, setInstrOpen] = useState(false);
  const [holidays, setHolidays] = useState<PublicHoliday[]>([]);
  const [holDate, setHolDate] = useState('');
  const [holName, setHolName] = useState('');

  useEffect(() => {
    if (!settings) return;
    setForm({
      show_gst_on_docs: settings.show_gst_on_docs,
      show_job_no_on_invoices: settings.show_job_no_on_invoices,
      employee_id_start: settings.employee_id_start,
      next_job_no: settings.next_job_no,
      next_bill_no: settings.next_bill_no,
      next_task_no: settings.next_task_no,
      start_with: settings.start_with,
      working_hours: settings.working_hours,
      payment_instructions: settings.payment_instructions,
      dashboard_hidden_cards: settings.dashboard_hidden_cards || [],
    });
  }, [settings]);

  useEffect(() => {
    void window.api.holidays.list().then(setHolidays);
  }, []);

  const save = async () => {
    await window.api.settings.save(form);
    await refresh();
    showToast('Saved');
  };

  const hidden = new Set(form.dashboard_hidden_cards || []);
  const workingHours =
    (form.working_hours as SettingsMap['working_hours']) || settings?.working_hours || {};

  return (
    <>
      <h1 className="ti">Company settings</h1>
      <FieldRow label="Show GST on documents">
        <Segmented
          options={['Yes', 'No']}
          value={form.show_gst_on_docs ? 'Yes' : 'No'}
          onChange={(v) => setForm({ ...form, show_gst_on_docs: v === 'Yes' })}
          width={140}
        />
      </FieldRow>
      <FieldRow label="Show job number on invoices">
        <Segmented
          options={['Yes', 'No']}
          value={form.show_job_no_on_invoices ? 'Yes' : 'No'}
          onChange={(v) => setForm({ ...form, show_job_no_on_invoices: v === 'Yes' })}
          width={140}
        />
      </FieldRow>
      <FieldRow label="Working hours">
        <button type="button" className="b ol" onClick={() => setWhOpen(true)}>
          Working Hours
        </button>
      </FieldRow>
      <FieldRow label="Invoice payment instructions">
        <button type="button" className="b ol" onClick={() => setInstrOpen(true)}>
          Edit text
        </button>
      </FieldRow>
      <FieldRow label="Employee Id start">
        <input
          className="in"
          type="number"
          value={Number(form.employee_id_start ?? 0)}
          onChange={(e) => setForm({ ...form, employee_id_start: Number(e.target.value) })}
        />
      </FieldRow>
      <FieldRow label="Next job number">
        <input
          className="in"
          type="number"
          value={Number(form.next_job_no ?? 0)}
          onChange={(e) => setForm({ ...form, next_job_no: Number(e.target.value) })}
        />
      </FieldRow>
      <FieldRow label="Next bill number">
        <input
          className="in"
          type="number"
          value={Number(form.next_bill_no ?? 0)}
          onChange={(e) => setForm({ ...form, next_bill_no: Number(e.target.value) })}
        />
      </FieldRow>
      <FieldRow label="Next task number">
        <input
          className="in"
          type="number"
          value={Number(form.next_task_no ?? 0)}
          onChange={(e) => setForm({ ...form, next_task_no: Number(e.target.value) })}
        />
      </FieldRow>
      <FieldRow label="Start with">
        <select
          className="in"
          value={String(form.start_with || 'Last used business')}
          onChange={(e) =>
            setForm({
              ...form,
              start_with: e.target.value as SettingsMap['start_with'],
            })
          }
        >
          <option>Last used business</option>
          <option>Ask me</option>
        </select>
      </FieldRow>
      <h2 className="sc">Dashboard cards</h2>
      <p className="mu">Unticked cards are hidden on the Dashboard.</p>
      {DASHBOARD_CARD_KEYS.map((c) => (
        <p key={c.key}>
          <label>
            <input
              type="checkbox"
              checked={!hidden.has(c.key)}
              onChange={(e) => {
                const next = new Set(hidden);
                if (e.target.checked) next.delete(c.key);
                else next.add(c.key);
                setForm({ ...form, dashboard_hidden_cards: [...next] });
              }}
            />{' '}
            {c.label}
          </label>
        </p>
      ))}
      <h2 className="sc">Public holidays</h2>
      <div className="row">
        <input className="in" type="date" value={holDate} onChange={(e) => setHolDate(e.target.value)} />
        <input
          className="in"
          placeholder="Name"
          value={holName}
          onChange={(e) => setHolName(e.target.value)}
        />
        <button
          type="button"
          className="b pl"
          onClick={async () => {
            if (!holDate || !holName.trim()) return;
            await window.api.holidays.add(holDate, holName.trim());
            setHolDate('');
            setHolName('');
            setHolidays(await window.api.holidays.list());
          }}
        >
          Add holiday
        </button>
      </div>
      <DataTable
        headers={['Date', 'Name', '']}
        rows={holidays.map((h) => ({
          key: h.date,
          cells: [
            formatDateAU(h.date),
            h.name,
            <button
              key="r"
              type="button"
              className="b ol"
              onClick={async () => {
                await window.api.holidays.remove(h.date);
                setHolidays(await window.api.holidays.list());
              }}
            >
              Remove
            </button>,
          ],
        }))}
      />
      <button type="button" className="b bl" onClick={() => void save()}>
        Save
      </button>

      {whOpen ? (
        <Modal
          title="Working hours"
          onClose={() => setWhOpen(false)}
          width={520}
          footer={
            <button type="button" className="b bl" onClick={() => setWhOpen(false)}>
              Done
            </button>
          }
        >
          {WEEKDAYS.map((day) => {
            const row = workingHours[day] || { enabled: false, start: '09:00', end: '17:00' };
            return (
              <FieldRow key={day} label={day}>
                <label style={{ marginRight: 8 }}>
                  <input
                    type="checkbox"
                    checked={row.enabled}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        working_hours: {
                          ...workingHours,
                          [day]: { ...row, enabled: e.target.checked },
                        },
                      })
                    }
                  />{' '}
                  On
                </label>
                <input
                  className="in"
                  type="time"
                  style={{ width: 120 }}
                  value={row.start}
                  disabled={!row.enabled}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      working_hours: {
                        ...workingHours,
                        [day]: { ...row, start: e.target.value },
                      },
                    })
                  }
                />
                <span> – </span>
                <input
                  className="in"
                  type="time"
                  style={{ width: 120 }}
                  value={row.end}
                  disabled={!row.enabled}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      working_hours: {
                        ...workingHours,
                        [day]: { ...row, end: e.target.value },
                      },
                    })
                  }
                />
              </FieldRow>
            );
          })}
        </Modal>
      ) : null}

      {instrOpen ? (
        <Modal
          title="Invoice payment instructions"
          onClose={() => setInstrOpen(false)}
          width={520}
          footer={
            <button type="button" className="b bl" onClick={() => setInstrOpen(false)}>
              Done
            </button>
          }
        >
          <textarea
            className="in"
            rows={8}
            style={{ width: '100%' }}
            value={String(form.payment_instructions || '')}
            onChange={(e) => setForm({ ...form, payment_instructions: e.target.value })}
          />
        </Modal>
      ) : null}
    </>
  );
}

function BankingDetails() {
  const businesses = useAppStore((s) => s.businesses);
  const refresh = useAppStore((s) => s.refresh);
  const showToast = useAppStore((s) => s.showToast);
  const [bizId, setBizId] = useState(businesses[0]?.id || 1);
  const biz = businesses.find((b) => b.id === bizId) || businesses[0];
  const [form, setForm] = useState({
    bank_account_name: '',
    bank_name: '',
    bsb: '',
    account_no: '',
    eft_enabled: 1,
  });

  useEffect(() => {
    if (!biz) return;
    setForm({
      bank_account_name: biz.bank_account_name,
      bank_name: biz.bank_name,
      bsb: biz.bsb,
      account_no: biz.account_no,
      eft_enabled: biz.eft_enabled,
    });
  }, [biz]);

  return (
    <>
      <h1 className="ti">Banking details</h1>
      <FieldRow label="Business">
        <select className="in" value={bizId} onChange={(e) => setBizId(Number(e.target.value))}>
          {businesses.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </select>
      </FieldRow>
      <FieldRow label="Account name">
        <input
          className="in"
          value={form.bank_account_name}
          onChange={(e) => setForm({ ...form, bank_account_name: e.target.value })}
        />
      </FieldRow>
      <FieldRow label="Bank">
        <input
          className="in"
          value={form.bank_name}
          onChange={(e) => setForm({ ...form, bank_name: e.target.value })}
        />
      </FieldRow>
      <FieldRow label="BSB">
        <input
          className="in"
          value={form.bsb}
          onChange={(e) => setForm({ ...form, bsb: e.target.value })}
        />
      </FieldRow>
      <FieldRow label="Account number">
        <input
          className="in"
          value={form.account_no}
          onChange={(e) => setForm({ ...form, account_no: e.target.value })}
        />
      </FieldRow>
      <FieldRow label="EFT payments enabled">
        <Segmented
          options={['Yes', 'No']}
          value={form.eft_enabled ? 'Yes' : 'No'}
          onChange={(v) => setForm({ ...form, eft_enabled: v === 'Yes' ? 1 : 0 })}
          width={140}
        />
      </FieldRow>
      <p className="mu">These details are printed on every invoice of {biz?.name}.</p>
      <button
        type="button"
        className="b bl"
        onClick={async () => {
          await window.api.businesses.save({ id: bizId, ...form });
          await refresh();
          showToast('Saved. Invoices of this business now show these details.');
        }}
      >
        Save
      </button>
    </>
  );
}

function TaxAdmin() {
  const settings = useAppStore((s) => s.settings);
  const refresh = useAppStore((s) => s.refresh);
  const showToast = useAppStore((s) => s.showToast);
  const [tab, setTab] = useState('GST');
  const [gst, setGst] = useState(settings?.gst_pct ?? 10);
  const [mode, setMode] = useState(settings?.default_price_mode || 'inclusive');
  const [fallback, setFallback] = useState(settings?.payg_fallback_pct ?? 20);
  const [codes, setCodes] = useState<TaxCode[]>([]);
  const [scales, setScales] = useState<TaxScale[]>([]);
  const [codeEdit, setCodeEdit] = useState<Partial<TaxCode> | null>(null);
  const [scaleEdit, setScaleEdit] = useState<{
    id?: number;
    name: string;
    tax_free_threshold: number;
    valid_from: string;
    active: number;
    rows: TaxScaleRow[];
  } | null>(null);

  const loadTax = async () => {
    setCodes(await window.api.tax.listCodes());
    setScales(await window.api.tax.listScales());
  };

  useEffect(() => {
    void loadTax();
  }, []);

  const saveCode = async () => {
    if (!codeEdit) return;
    const res = await window.api.tax.saveCode(codeEdit);
    if (!res.ok) {
      showToast(res.error || 'Could not save');
      return;
    }
    setCodeEdit(null);
    await loadTax();
    showToast('Tax code saved');
  };

  const saveScale = async () => {
    if (!scaleEdit) return;
    const res = await window.api.tax.saveScale(scaleEdit);
    if (!res.ok) {
      showToast(res.error || 'Could not save');
      return;
    }
    setScaleEdit(null);
    await loadTax();
    showToast('PAYG table saved');
  };

  return (
    <>
      <h1 className="ti">Tax (GST and PAYG)</h1>
      <Tabs items={['GST', 'Tax codes', 'PAYG tables']} active={tab} onChange={setTab} />
      {tab === 'GST' ? (
        <>
          <FieldRow label="GST %">
            <input
              className="in"
              type="number"
              value={gst}
              onChange={(e) => setGst(Number(e.target.value))}
            />
          </FieldRow>
          <FieldRow label="Default price mode">
            <select
              className="in"
              value={mode}
              onChange={(e) => setMode(e.target.value as 'inclusive' | 'exclusive')}
            >
              <option value="inclusive">Tax inclusive</option>
              <option value="exclusive">Tax exclusive</option>
            </select>
          </FieldRow>
          <FieldRow label="PAYG fallback %">
            <input
              className="in"
              type="number"
              value={fallback}
              onChange={(e) => setFallback(Number(e.target.value))}
            />
          </FieldRow>
          <button
            type="button"
            className="b bl"
            onClick={async () => {
              await window.api.settings.save({
                gst_pct: gst,
                default_price_mode: mode,
                payg_fallback_pct: fallback,
              });
              await refresh();
              showToast('Saved');
            }}
          >
            Save
          </button>
        </>
      ) : null}
      {tab === 'Tax codes' ? (
        <>
          <div className="row">
            <button
              type="button"
              className="b pl"
              onClick={() =>
                setCodeEdit({ name: '', rate_pct: null, applies_to: 'both', active: 1 })
              }
            >
              + Add tax code
            </button>
          </div>
          <DataTable
            headers={['Name', 'Rate %', 'Applies to', 'Active', '']}
            rows={codes.map((c) => ({
              key: c.id,
              cells: [
                c.name,
                c.rate_pct ?? '–',
                c.applies_to,
                c.active ? <Pill label="On" /> : <Pill label="Off" />,
                <button
                  key="e"
                  type="button"
                  className="b ol"
                  onClick={() => setCodeEdit({ ...c })}
                >
                  Edit
                </button>,
              ],
            }))}
          />
        </>
      ) : null}
      {tab === 'PAYG tables' ? (
        <>
          <div className="row">
            <button
              type="button"
              className="b pl"
              onClick={() =>
                setScaleEdit({
                  name: '',
                  tax_free_threshold: 1,
                  valid_from: getTodayISO(),
                  active: 1,
                  rows: [{ less_than: 100000, a: 0, b: 0 }],
                })
              }
            >
              + Add PAYG table
            </button>
          </div>
          <DataTable
            headers={['Name', 'Tax-free threshold', 'Valid from', 'Active', 'Rows', '']}
            rows={scales.map((s) => ({
              key: s.id,
              cells: [
                s.name,
                s.tax_free_threshold ? 'Yes' : 'No',
                formatDateAU(s.valid_from),
                s.active ? <Pill label="On" /> : <Pill label="Off" />,
                s.rows?.length || 0,
                <span key="a">
                  <button type="button" className="b ol" onClick={() => setScaleEdit({ ...s, rows: s.rows || [] })}>
                    Edit
                  </button>{' '}
                  <button
                    type="button"
                    className="b ol"
                    onClick={async () => {
                      await window.api.tax.deleteScale(s.id);
                      await loadTax();
                    }}
                  >
                    Delete
                  </button>
                </span>,
              ],
            }))}
          />
        </>
      ) : null}

      {codeEdit ? (
        <Modal
          title={codeEdit.id ? 'Edit tax code' : 'Add tax code'}
          onClose={() => setCodeEdit(null)}
          width={480}
          footer={
            <>
              <button type="button" className="b ol" onClick={() => setCodeEdit(null)}>
                Cancel
              </button>
              <button type="button" className="b bl" onClick={() => void saveCode()}>
                Save
              </button>
            </>
          }
        >
          <FieldRow label="Name">
            <input
              className="in"
              value={codeEdit.name || ''}
              onChange={(e) => setCodeEdit({ ...codeEdit, name: e.target.value })}
            />
          </FieldRow>
          <FieldRow label="Rate % (empty = use GST %)">
            <input
              className="in"
              type="number"
              value={codeEdit.rate_pct ?? ''}
              onChange={(e) =>
                setCodeEdit({
                  ...codeEdit,
                  rate_pct: e.target.value === '' ? null : Number(e.target.value),
                })
              }
            />
          </FieldRow>
          <FieldRow label="Applies to">
            <select
              className="in"
              value={codeEdit.applies_to || 'both'}
              onChange={(e) => setCodeEdit({ ...codeEdit, applies_to: e.target.value })}
            >
              <option value="both">Both</option>
              <option value="sales">Sales</option>
              <option value="purchases">Purchases</option>
            </select>
          </FieldRow>
          <FieldRow label="Active">
            <Segmented
              options={['Yes', 'No']}
              value={codeEdit.active ? 'Yes' : 'No'}
              onChange={(v) => setCodeEdit({ ...codeEdit, active: v === 'Yes' ? 1 : 0 })}
              width={140}
            />
          </FieldRow>
        </Modal>
      ) : null}

      {scaleEdit ? (
        <Modal
          title={scaleEdit.id ? 'Edit PAYG table' : 'Add PAYG table'}
          onClose={() => setScaleEdit(null)}
          width={640}
          footer={
            <>
              <button type="button" className="b ol" onClick={() => setScaleEdit(null)}>
                Cancel
              </button>
              <button type="button" className="b bl" onClick={() => void saveScale()}>
                Save
              </button>
            </>
          }
        >
          <FieldRow label="Name">
            <input
              className="in"
              value={scaleEdit.name}
              onChange={(e) => setScaleEdit({ ...scaleEdit, name: e.target.value })}
            />
          </FieldRow>
          <FieldRow label="Tax-free threshold">
            <Segmented
              options={['Yes', 'No']}
              value={scaleEdit.tax_free_threshold ? 'Yes' : 'No'}
              onChange={(v) =>
                setScaleEdit({ ...scaleEdit, tax_free_threshold: v === 'Yes' ? 1 : 0 })
              }
              width={140}
            />
          </FieldRow>
          <FieldRow label="Valid from">
            <input
              className="in"
              type="date"
              value={scaleEdit.valid_from}
              onChange={(e) => setScaleEdit({ ...scaleEdit, valid_from: e.target.value })}
            />
          </FieldRow>
          <FieldRow label="Active">
            <Segmented
              options={['Yes', 'No']}
              value={scaleEdit.active ? 'Yes' : 'No'}
              onChange={(v) => setScaleEdit({ ...scaleEdit, active: v === 'Yes' ? 1 : 0 })}
              width={140}
            />
          </FieldRow>
          <h2 className="sc">Scale rows</h2>
          <DataTable
            headers={['Less than ($ weekly)', 'a', 'b', '']}
            rows={scaleEdit.rows.map((r, i) => ({
              key: i,
              cells: [
                <input
                  key="l"
                  className="in"
                  type="number"
                  placeholder="No limit"
                  value={r.less_than ?? ''}
                  onChange={(e) => {
                    const rows = [...scaleEdit.rows];
                    rows[i] = {
                      ...r,
                      less_than: e.target.value === '' ? null : Number(e.target.value),
                    };
                    setScaleEdit({ ...scaleEdit, rows });
                  }}
                />,
                <input
                  key="a"
                  className="in"
                  type="number"
                  step="0.0001"
                  value={r.a}
                  onChange={(e) => {
                    const rows = [...scaleEdit.rows];
                    rows[i] = { ...r, a: Number(e.target.value) };
                    setScaleEdit({ ...scaleEdit, rows });
                  }}
                />,
                <input
                  key="b"
                  className="in"
                  type="number"
                  step="0.0001"
                  value={r.b}
                  onChange={(e) => {
                    const rows = [...scaleEdit.rows];
                    rows[i] = { ...r, b: Number(e.target.value) };
                    setScaleEdit({ ...scaleEdit, rows });
                  }}
                />,
                <button
                  key="d"
                  type="button"
                  className="b ol"
                  onClick={() =>
                    setScaleEdit({
                      ...scaleEdit,
                      rows: scaleEdit.rows.filter((_, j) => j !== i),
                    })
                  }
                >
                  ✕
                </button>,
              ],
            }))}
          />
          <button
            type="button"
            className="b ol"
            onClick={() =>
              setScaleEdit({
                ...scaleEdit,
                rows: [...scaleEdit.rows, { less_than: null, a: 0, b: 0 }],
              })
            }
          >
            Add row
          </button>
        </Modal>
      ) : null}
    </>
  );
}

function PayrollLeaveAdmin() {
  return (
    <SettingForm
      title="Payroll and leave"
      keys={[
        { key: 'hours_per_day', label: 'Hours per day', type: 'number' },
        { key: 'working_days', label: 'Working days', type: 'weekdays' },
        { key: 'standard_hours_per_week', label: 'Standard hours per week', type: 'number' },
        { key: 'weeks_per_year', label: 'Weeks per year', type: 'number' },
        { key: 'pay_cycle_days', label: 'Pay cycle days', type: 'number' },
        { key: 'pay_cycle_anchor', label: 'Pay cycle anchor', type: 'date' },
        { key: 'date_paid_offset_days', label: 'Date paid offset days', type: 'number' },
        { key: 'financial_year_start', label: 'Financial year start' },
        { key: 'super_pct', label: 'Super %', type: 'number' },
        { key: 'leave_excludes_holidays', label: 'Leave excludes holidays', type: 'yesno' },
      ]}
    />
  );
}

function WorkAlertsAdmin() {
  return (
    <SettingForm
      title="Work and alerts"
      keys={[
        { key: 'payment_terms_days', label: 'Payment terms days', type: 'number' },
        { key: 'bill_default_due_days', label: 'Bill default due days', type: 'number' },
        { key: 'bill_due_window_days', label: 'Bill due window days', type: 'number' },
        { key: 'notify_soon_days', label: 'Notify soon days', type: 'number' },
        { key: 'notify_payrun_days', label: 'Notify pay run days', type: 'number' },
        { key: 'doc_expiry_alert_days', label: 'Document expiry alert days', type: 'number' },
        { key: 'calendar_first_hour', label: 'Calendar first hour', type: 'number' },
        { key: 'calendar_last_hour', label: 'Calendar last hour', type: 'number' },
        { key: 'default_job_priority', label: 'Default job priority' },
        { key: 'default_task_priority', label: 'Default task priority' },
        { key: 'arrears_chart_days', label: 'Arrears chart days', type: 'number' },
        { key: 'revenue_chart_months', label: 'Revenue chart months', type: 'number' },
      ]}
    />
  );
}

function ListsAdmin() {
  const showToast = useAppStore((s) => s.showToast);
  const [tab, setTab] = useState('Roles');
  const [items, setItems] = useState<ListItem[]>([]);
  const [name, setName] = useState('');
  const [metaEdit, setMetaEdit] = useState<{ item: ListItem; meta: Record<string, unknown> } | null>(
    null
  );

  const map: Record<string, string> = {
    Roles: 'roles',
    'Pay types': 'pay_types',
    'Pay items': 'pay_items',
    'Leave types': 'leave_types',
    'Document types': 'document_types',
    Trades: 'trades',
    Labels: 'labels',
    'Reported by': 'reported_by',
    Access: 'access',
    'Chart categories': 'chart_categories',
    'Fee charging': 'fee_charging',
  };

  const load = async () => {
    setItems(await window.api.lists.list(map[tab], true));
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  return (
    <>
      <h1 className="ti">Lists</h1>
      <Tabs items={Object.keys(map)} active={tab} onChange={setTab} />
      <div className="row">
        <input
          className="in"
          style={{ width: 220 }}
          placeholder="New item name"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <button
          type="button"
          className="b pl"
          onClick={async () => {
            if (!name.trim()) return;
            const res = await window.api.lists.save({
              list_key: map[tab],
              name: name.trim(),
              active: 1,
            });
            if (!res.ok) showToast(res.error || 'Could not save');
            else {
              setName('');
              await load();
            }
          }}
        >
          Add
        </button>
      </div>
      <DataTable
        headers={['Name', 'Active', '']}
        rows={items.map((it) => ({
          key: it.id,
          cells: [
            it.name,
            it.active ? <Pill label="On" /> : <Pill label="Off" />,
            <span key="a">
              {map[tab] === 'pay_types' ||
              map[tab] === 'pay_items' ||
              map[tab] === 'leave_types' ||
              map[tab] === 'document_types' ? (
                <button
                  type="button"
                  className="b ol"
                  onClick={() => setMetaEdit({ item: it, meta: { ...(it.meta || {}) } })}
                >
                  Edit
                </button>
              ) : null}{' '}
              <button
                type="button"
                className="b ol"
                onClick={async () => {
                  await window.api.lists.toggleActive(it.id, !it.active);
                  await load();
                }}
              >
                {it.active ? 'Make inactive' : 'Make active'}
              </button>{' '}
              <button
                type="button"
                className="b ol"
                onClick={async () => {
                  if (!window.confirm(`Delete “${it.name}”?`)) return;
                  const res = await window.api.lists.delete(it.id);
                  if (!res.ok) showToast(res.error || 'Could not delete');
                  else {
                    showToast('Deleted');
                    await load();
                  }
                }}
              >
                Delete
              </button>
            </span>,
          ],
        }))}
      />

      {metaEdit ? (
        <Modal
          title={`Edit – ${metaEdit.item.name}`}
          onClose={() => setMetaEdit(null)}
          width={520}
          footer={
            <>
              <button type="button" className="b ol" onClick={() => setMetaEdit(null)}>
                Cancel
              </button>
              <button
                type="button"
                className="b bl"
                onClick={async () => {
                  const res = await window.api.lists.save({
                    id: metaEdit.item.id,
                    list_key: metaEdit.item.list_key,
                    name: metaEdit.item.name,
                    active: metaEdit.item.active,
                    meta: metaEdit.meta,
                  });
                  if (!res.ok) showToast(res.error || 'Could not save');
                  else {
                    setMetaEdit(null);
                    await load();
                    showToast('Saved');
                  }
                }}
              >
                Save
              </button>
            </>
          }
        >
          {map[tab] === 'pay_types' ? (
            <>
              <FieldRow label="Basis">
                <select
                  className="in"
                  value={String(metaEdit.meta.basis || 'Hourly')}
                  onChange={(e) =>
                    setMetaEdit({ ...metaEdit, meta: { ...metaEdit.meta, basis: e.target.value } })
                  }
                >
                  <option>Hourly</option>
                  <option>Salary</option>
                </select>
              </FieldRow>
              <FieldRow label="Loading %">
                <input
                  className="in"
                  type="number"
                  value={Number(metaEdit.meta.loading_pct ?? 0)}
                  onChange={(e) =>
                    setMetaEdit({
                      ...metaEdit,
                      meta: { ...metaEdit.meta, loading_pct: Number(e.target.value) },
                    })
                  }
                />
              </FieldRow>
              <FieldRow label="Leave entitled">
                <Segmented
                  options={['Yes', 'No']}
                  value={metaEdit.meta.leave_entitled !== false ? 'Yes' : 'No'}
                  onChange={(v) =>
                    setMetaEdit({
                      ...metaEdit,
                      meta: { ...metaEdit.meta, leave_entitled: v === 'Yes' },
                    })
                  }
                  width={140}
                />
              </FieldRow>
            </>
          ) : null}
          {map[tab] === 'pay_items' ? (
            <>
              <FieldRow label="Multiplier">
                <input
                  className="in"
                  type="number"
                  step="0.01"
                  value={Number(metaEdit.meta.multiplier ?? 1)}
                  onChange={(e) =>
                    setMetaEdit({
                      ...metaEdit,
                      meta: { ...metaEdit.meta, multiplier: Number(e.target.value) },
                    })
                  }
                />
              </FieldRow>
              <FieldRow label="OTE">
                <Segmented
                  options={['Yes', 'No']}
                  value={metaEdit.meta.ote ? 'Yes' : 'No'}
                  onChange={(v) =>
                    setMetaEdit({ ...metaEdit, meta: { ...metaEdit.meta, ote: v === 'Yes' } })}
                  width={140}
                />
              </FieldRow>
            </>
          ) : null}
          {map[tab] === 'leave_types' ? (
            <>
              <FieldRow label="Paid">
                <Segmented
                  options={['Yes', 'No']}
                  value={metaEdit.meta.paid !== false ? 'Yes' : 'No'}
                  onChange={(v) =>
                    setMetaEdit({ ...metaEdit, meta: { ...metaEdit.meta, paid: v === 'Yes' } })}
                  width={140}
                />
              </FieldRow>
              <FieldRow label="Accrual amount">
                <input
                  className="in"
                  type="number"
                  step="0.01"
                  value={Number(metaEdit.meta.accrual_amount ?? 0)}
                  onChange={(e) =>
                    setMetaEdit({
                      ...metaEdit,
                      meta: { ...metaEdit.meta, accrual_amount: Number(e.target.value) },
                    })
                  }
                />
              </FieldRow>
              <FieldRow label="Accrual unit">
                <input
                  className="in"
                  value={String(metaEdit.meta.accrual_unit || '')}
                  onChange={(e) =>
                    setMetaEdit({
                      ...metaEdit,
                      meta: { ...metaEdit.meta, accrual_unit: e.target.value },
                    })
                  }
                />
              </FieldRow>
              <FieldRow label="Has balance">
                <Segmented
                  options={['Yes', 'No']}
                  value={metaEdit.meta.has_balance ? 'Yes' : 'No'}
                  onChange={(v) =>
                    setMetaEdit({
                      ...metaEdit,
                      meta: { ...metaEdit.meta, has_balance: v === 'Yes' },
                    })
                  }
                  width={140}
                />
              </FieldRow>
            </>
          ) : null}
          {map[tab] === 'document_types' ? (
            <FieldRow label="Alert days (empty = none)">
              <input
                className="in"
                type="number"
                value={
                  metaEdit.meta.alert_days === null || metaEdit.meta.alert_days === undefined
                    ? ''
                    : Number(metaEdit.meta.alert_days)
                }
                onChange={(e) =>
                  setMetaEdit({
                    ...metaEdit,
                    meta: {
                      ...metaEdit.meta,
                      alert_days: e.target.value === '' ? null : Number(e.target.value),
                    },
                  })
                }
              />
            </FieldRow>
          ) : null}
        </Modal>
      ) : null}
    </>
  );
}

function SecurityAdmin() {
  const settings = useAppStore((s) => s.settings);
  const refresh = useAppStore((s) => s.refresh);
  const showToast = useAppStore((s) => s.showToast);
  const lockScreen = useAppStore((s) => s.lockScreen);
  const [username, setUsername] = useState('');
  const [savedUsername, setSavedUsername] = useState('');
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [repeat, setRepeat] = useState('');
  const [al, setAl] = useState(settings?.auto_lock_minutes ?? 10);

  useEffect(() => {
    void window.api.auth.getUsername().then((name) => {
      setUsername(name);
      setSavedUsername(name);
    });
  }, []);

  return (
    <>
      <h1 className="ti">Login & security</h1>
      <p className="mu">
        Admin and Portfolio Settings ask for the admin password every time you open them. Click the
        logo in the top bar to lock the screen at any time.
      </p>
      <h2 className="sc">Username</h2>
      <FieldRow label="Username">
        <input className="in" value={username} onChange={(e) => setUsername(e.target.value)} />
      </FieldRow>
      <h2 className="sc">Admin password</h2>
      <FieldRow label="Current admin password">
        <input
          className="in"
          type="password"
          value={current}
          onChange={(e) => setCurrent(e.target.value)}
        />
      </FieldRow>
      <FieldRow label="New admin password (leave empty to keep)">
        <input
          className="in"
          type="password"
          value={next}
          onChange={(e) => setNext(e.target.value)}
        />
      </FieldRow>
      <FieldRow label="Repeat new admin password">
        <input
          className="in"
          type="password"
          value={repeat}
          onChange={(e) => setRepeat(e.target.value)}
        />
      </FieldRow>
      <h2 className="sc">Automatic lock</h2>
      <FieldRow label="Lock after minutes of no use (0 = never)">
        <input
          className="in"
          type="number"
          value={al}
          onChange={(e) => setAl(Number(e.target.value))}
        />
      </FieldRow>
      <div className="row">
        <button
          type="button"
          className="b bl"
          onClick={async () => {
            const usernameChanged = username.trim() !== savedUsername;
            if (usernameChanged) {
              const userRes = await window.api.auth.changeUsername(current, username);
              if (!userRes.ok) {
                showToast(userRes.error || 'Could not change username');
                return;
              }
              setSavedUsername(username.trim());
            }
            if (next) {
              if (next !== repeat) {
                showToast('The two new passwords do not match');
                return;
              }
              const res = await window.api.auth.changeAdminPassword(current, next, repeat);
              if (!res.ok) {
                showToast(res.error || 'Could not change admin password');
                return;
              }
              setNext('');
              setRepeat('');
            }
            setCurrent('');
            await window.api.settings.save({ auto_lock_minutes: al });
            await refresh();
            showToast('Security settings saved');
          }}
        >
          Save
        </button>
        <button type="button" className="b ol" onClick={lockScreen}>
          Lock screen now
        </button>
      </div>
    </>
  );
}

function AppearanceAdmin() {
  const settings = useAppStore((s) => s.settings);
  const applyTheme = useAppStore((s) => s.applyTheme);
  const refresh = useAppStore((s) => s.refresh);
  const theme = settings?.theme || 'auto';

  return (
    <>
      <h1 className="ti">Appearance</h1>
      <p>
        Night vision uses dark colours that are easier on the eyes when you work late. Documents you
        print stay white.
      </p>
      <div className="row">
        {(
          [
            ['light', '☀ Day'],
            ['dark', '🌙 Night vision'],
            ['auto', 'Automatic (follow the computer)'],
          ] as const
        ).map(([v, l]) => (
          <button
            key={v}
            type="button"
            className={`b ${theme === v ? 'bl' : 'ol'}`}
            onClick={async () => {
              applyTheme(v);
              await window.api.settings.save({ theme: v });
              await refresh();
            }}
          >
            {l}
          </button>
        ))}
      </div>
    </>
  );
}

function AuditAdmin() {
  const showToast = useAppStore((s) => s.showToast);
  const [rows, setRows] = useState<Array<{ audit_no: number; at: string; text: string }>>([]);
  const [filter, setFilter] = useState('');
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [loadingPage, setLoadingPage] = useState(false);

  useEffect(() => {
    setPage(1);
  }, [filter]);

  useEffect(() => {
    void (async () => {
      setLoadingPage(true);
      try {
        const pg = await window.api.audit.listPage({
          limit: TABLE_PAGE_SIZE,
          page,
          q: filter.trim() || undefined,
        });
        setRows(pg.rows);
        setTotal(pg.total ?? pg.rows.length);
      } finally {
        setLoadingPage(false);
      }
    })();
  }, [filter, page]);

  const exportCsv = async () => {
    const csv = await window.api.audit.exportCsv({ q: filter.trim() || undefined });
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'audit-log.csv';
    a.click();
    URL.revokeObjectURL(url);
    showToast('Audit log exported');
  };

  return (
    <>
      <h1 className="ti">Audit log</h1>
      <p className="mu">Who changed what, and when. This list cannot be edited.</p>
      <div className="row">
        <input
          className="in"
          style={{ width: 240 }}
          placeholder="Filter..."
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
        <button type="button" className="b ol" onClick={() => void exportCsv()}>
          Export CSV
        </button>
      </div>
      <DataTable
        headers={['When', 'What happened']}
        rows={rows.map((a) => ({
          key: a.audit_no,
          cells: [a.at, a.text],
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

function BackupAdmin() {
  const settings = useAppStore((s) => s.settings);
  const refresh = useAppStore((s) => s.refresh);
  const showToast = useAppStore((s) => s.showToast);
  const [status, setStatus] = useState<BackupStatus | null>(null);
  const [hist, setHist] = useState<BackupRow[]>([]);
  const [form, setForm] = useState({
    backup_folder: '',
    backup_drive_link: '',
    backup_auto: true,
    backup_freq: 'Daily' as 'Daily' | 'Weekly' | 'Every 6 hours',
    backup_time: '18:00',
    backup_keep: 7,
  });

  useEffect(() => {
    void (async () => {
      setStatus(await window.api.backup.status());
      setHist(await window.api.backup.history());
    })();
  }, []);

  useEffect(() => {
    if (!settings) return;
    setForm({
      backup_folder: settings.backup_folder || '',
      backup_drive_link: settings.backup_drive_link || '',
      backup_auto: Boolean(settings.backup_auto),
      backup_freq: settings.backup_freq || 'Daily',
      backup_time: settings.backup_time || '18:00',
      backup_keep: Number(settings.backup_keep || 7),
    });
  }, [settings]);

  return (
    <>
      <h1 className="ti">Backup and restore</h1>
      {status ? (
        <div className="row">
          <Pill label={status.status} colour={status.colour} />
          <span className="mu">
            {status.text}. Last backup {status.lastAt || '–'}. Next: {status.nextText}.
          </span>
        </div>
      ) : null}
      <p className="mu">
        This backup covers all businesses. The status also shows on the Dashboard and in the
        notifications bell.
      </p>
      <h2 className="sc">Backup settings</h2>
      <FieldRow label="Backup folder on this PC">
        <div className="row" style={{ margin: 0 }}>
          <input
            className="in"
            value={form.backup_folder}
            onChange={(e) => setForm({ ...form, backup_folder: e.target.value })}
          />
          <button
            type="button"
            className="b ol"
            onClick={async () => {
              const folder = await window.api.backup.pickFolder();
              if (folder) setForm({ ...form, backup_folder: folder });
            }}
          >
            Browse
          </button>
        </div>
      </FieldRow>
      <FieldRow label="Google Drive link">
        <input
          className="in"
          value={form.backup_drive_link}
          onChange={(e) => setForm({ ...form, backup_drive_link: e.target.value })}
        />
      </FieldRow>
      <FieldRow label="Automatic backup">
        <Segmented
          options={['Yes', 'No']}
          value={form.backup_auto ? 'Yes' : 'No'}
          onChange={(v) => setForm({ ...form, backup_auto: v === 'Yes' })}
          width={140}
        />
      </FieldRow>
      <FieldRow label="Repeat">
        <select
          className="in"
          value={form.backup_freq}
          onChange={(e) =>
            setForm({
              ...form,
              backup_freq: e.target.value as 'Daily' | 'Weekly' | 'Every 6 hours',
            })
          }
        >
          <option>Daily</option>
          <option>Weekly</option>
          <option>Every 6 hours</option>
        </select>
      </FieldRow>
      <FieldRow label="Backup time">
        <input
          className="in"
          type="time"
          value={form.backup_time}
          onChange={(e) => setForm({ ...form, backup_time: e.target.value })}
        />
      </FieldRow>
      <FieldRow label="Keep the last … backups">
        <input
          className="in"
          type="number"
          value={form.backup_keep}
          onChange={(e) => setForm({ ...form, backup_keep: Number(e.target.value) })}
        />
      </FieldRow>
      <div className="row">
        <button
          type="button"
          className="b bl"
          onClick={async () => {
            await window.api.backup.saveSettings(form);
            await refresh();
            setStatus(await window.api.backup.status());
            showToast('Backup settings saved');
          }}
        >
          Save settings
        </button>
        <button
          type="button"
          className="b st"
          onClick={async () => {
            const res = await window.api.backup.runNow();
            if (!res.ok) showToast(res.error || 'Backup failed');
            else showToast(`Backup saved to ${form.backup_folder || 'folder'}`);
            setStatus(await window.api.backup.status());
            setHist(await window.api.backup.history());
          }}
        >
          Back up now
        </button>
        {form.backup_drive_link ? (
          <button
            type="button"
            className="b ol"
            onClick={() => void window.api.backup.openDriveLink(form.backup_drive_link)}
          >
            Open Drive link
          </button>
        ) : null}
        <button
          type="button"
          className="b ol"
          onClick={async () => {
            const zip = await window.api.backup.pickZip();
            if (!zip) return;
            const res = await window.api.backup.restore(zip);
            if (!res.ok) showToast(res.error || 'Restore failed');
            else showToast('Restored. The app will reload.');
          }}
        >
          Restore from file
        </button>
      </div>
      <h2 className="sc">Backup history</h2>
      <DataTable
        headers={['When', 'Size', 'Result']}
        rows={hist.map((h) => ({
          key: h.id,
          cells: [
            h.at,
            `${(h.size_bytes / (1024 * 1024)).toFixed(1)} MB`,
            <Pill key="r" label={h.result} />,
          ],
        }))}
      />
    </>
  );
}

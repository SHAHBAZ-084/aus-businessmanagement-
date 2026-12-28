import React, { useCallback, useEffect, useState } from 'react';
import { WEEKDAY_NAMES } from '../../shared/constants';
import { StoredPayrollSettings } from '../../shared/payrollSettings';
import { ListItem } from '../../shared/types';
import { DateField } from '../components/DateField';
import { NonNegativeInput } from '../components/NonNegativeInput';
import { DataTable } from '../components/DataTable';
import { FieldRow, Modal, Pill, Segmented, Tabs } from '../components/UI';
import { useAppStore } from '../store/useAppStore';

type Snapshot = {
  settings: StoredPayrollSettings;
  pay_types: ListItem[];
  pay_items: ListItem[];
  leave_types: ListItem[];
  holidays: Array<{ date: string; name: string }>;
  warnings: string[];
  payg_tax_scale_example: string;
};

function triLabel(v: boolean | null | undefined): 'Not set' | 'Yes' | 'No' {
  if (v === true) return 'Yes';
  if (v === false) return 'No';
  return 'Not set';
}

function parseTri(v: string): boolean | null {
  if (v === 'Yes') return true;
  if (v === 'No') return false;
  return null;
}

function numStr(v: number | null | undefined): string | number {
  return v === null || v === undefined ? '' : v;
}

export function PayrollLeaveAdmin() {
  const refreshTick = useAppStore((s) => s.refreshTick);
  const bumpRefresh = useAppStore((s) => s.bumpRefresh);
  const showToast = useAppStore((s) => s.showToast);
  const [tab, setTab] = useState('Settings');
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [form, setForm] = useState<Record<string, unknown>>({});
  const [listEdit, setListEdit] = useState<{
    list_key: string;
    id?: number;
    name: string;
    sort: number;
    active: number;
    meta: Record<string, unknown>;
  } | null>(null);
  const [holidayDate, setHolidayDate] = useState('');
  const [holidayName, setHolidayName] = useState('');
  const [snapLoadError, setSnapLoadError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    setSnapLoadError(null);
    try {
      setSnap((await window.api.payroll.adminSnapshot()) as Snapshot);
    } catch (err) {
      setSnap(null);
      setSnapLoadError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload, refreshTick]);

  useEffect(() => {
    if (!snap) return;
    const s = snap.settings;
    setForm({
      hours_per_day: numStr(s.hours_per_day),
      standard_hours_per_week: numStr(s.standard_hours_per_week),
      weeks_per_year: numStr(s.weeks_per_year),
      pay_cycle_days: numStr(s.pay_cycle_days),
      pay_cycle_anchor: s.pay_cycle_anchor || '',
      date_paid_offset_days: numStr(s.date_paid_offset_days),
      financial_year_start: s.financial_year_start || '',
      super_pct: numStr(s.super_pct),
      leave_excludes_holidays: s.leave_excludes_holidays,
      payg_method: s.payg_method || 'Not set',
      payg_fallback_pct: numStr(s.payg_fallback_pct),
      working_days: s.working_days || [],
      pay_item_saturday_id: s.pay_item_saturday_id ?? 'Not set',
      pay_item_sunday_id: s.pay_item_sunday_id ?? 'Not set',
      pay_item_public_holiday_id: s.pay_item_public_holiday_id ?? 'Not set',
    });
  }, [snap]);

  const saveSettings = async () => {
    const payload: Record<string, unknown> = {};
    const numOrNull = (key: string) => {
      const v = form[key];
      if (v === '' || v === null || v === undefined) payload[key] = null;
      else payload[key] = Number(v);
    };
    numOrNull('hours_per_day');
    numOrNull('standard_hours_per_week');
    numOrNull('weeks_per_year');
    numOrNull('pay_cycle_days');
    numOrNull('date_paid_offset_days');
    numOrNull('super_pct');
    numOrNull('payg_fallback_pct');
    payload.pay_cycle_anchor = form.pay_cycle_anchor || null;
    payload.financial_year_start = form.financial_year_start || null;
    payload.working_days = form.working_days;
    payload.leave_excludes_holidays = form.leave_excludes_holidays ?? null;
    const pm = form.payg_method;
    payload.payg_method = pm === 'Not set' || !pm ? null : pm;
    for (const key of [
      'pay_item_saturday_id',
      'pay_item_sunday_id',
      'pay_item_public_holiday_id',
    ] as const) {
      const v = form[key];
      payload[key] = v === 'Not set' || v === '' || v == null ? null : Number(v);
    }
    const res = await window.api.payroll.saveSettings(payload);
    if (!res.ok) {
      showToast(res.error || 'Could not save');
      return;
    }
    bumpRefresh();
    await reload();
    showToast('Payroll settings saved');
  };

  const openListEdit = (list_key: string, row?: ListItem) => {
    const meta = (row?.meta || {}) as Record<string, unknown>;
    setListEdit({
      list_key,
      id: row?.id,
      name: row?.name || '',
      sort: row?.sort ?? 1,
      active: row?.active ?? 1,
      meta: { ...meta },
    });
  };

  const saveListEdit = async () => {
    if (!listEdit) return;
    const res = await window.api.payrollLists.save({
      id: listEdit.id,
      list_key: listEdit.list_key,
      name: listEdit.name,
      sort: listEdit.sort,
      active: listEdit.active,
      meta: listEdit.meta,
    });
    if (!res.ok) {
      showToast(res.error || 'Could not save');
      return;
    }
    setListEdit(null);
    bumpRefresh();
    showToast('Saved');
  };

  const removeList = async (row: ListItem) => {
    const res = await window.api.payrollLists.remove(row.id);
    if (res.inUse) {
      if (window.confirm(`${row.name} is in use. Deactivate it instead?`)) {
        await window.api.payrollLists.hide(row.id);
        bumpRefresh();
      }
      return;
    }
    if (!res.ok) showToast(res.error || 'Could not remove');
    else bumpRefresh();
  };

  if (snapLoadError) {
    return (
      <>
        <h1 className="ti">Payroll and leave</h1>
        <p className="or2" role="alert" style={{ maxWidth: 560 }}>
          {snapLoadError}
        </p>
        <button type="button" className="b bl" onClick={() => void reload()}>
          Retry
        </button>
      </>
    );
  }

  if (!snap) return <h1 className="ti">Payroll and leave</h1>;

  return (
    <>
      <h1 className="ti">Payroll and leave</h1>
      {snap.warnings.map((w) => (
        <p key={w} className="mu" style={{ color: 'var(--warn, #b45309)' }}>
          {w}
        </p>
      ))}
      <Tabs
        items={['Settings', 'Pay types', 'Pay items', 'Leave types', 'Public holidays']}
        active={tab}
        onChange={setTab}
      />

      {tab === 'Settings' ? (
        <>
          <FieldRow label="Hours per day">
            <NonNegativeInput
              ariaLabel="Hours per day"
              value={form.hours_per_day as string | number}
              onValue={(v) => setForm({ ...form, hours_per_day: v })}
            />
          </FieldRow>
          <FieldRow label="Standard hours per week">
            <NonNegativeInput
              ariaLabel="Standard hours per week"
              value={form.standard_hours_per_week as string | number}
              onValue={(v) => setForm({ ...form, standard_hours_per_week: v })}
            />
          </FieldRow>
          <FieldRow label="Weeks per year">
            <NonNegativeInput
              ariaLabel="Weeks per year"
              value={form.weeks_per_year as string | number}
              onValue={(v) => setForm({ ...form, weeks_per_year: v })}
            />
          </FieldRow>
          <FieldRow label="Working days">
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
              {WEEKDAY_NAMES.map((d) => {
                const selected = Array.isArray(form.working_days)
                  ? (form.working_days as string[]).includes(d)
                  : false;
                return (
                  <label key={d} style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                    <input
                      type="checkbox"
                      checked={selected}
                      onChange={() => {
                        const cur = Array.isArray(form.working_days)
                          ? [...(form.working_days as string[])]
                          : [];
                        const next = selected ? cur.filter((x) => x !== d) : [...cur, d];
                        setForm({ ...form, working_days: next });
                      }}
                    />
                    {d}
                  </label>
                );
              })}
            </div>
          </FieldRow>
          <FieldRow label="Saturday pay item">
            <select
              className="in"
              value={String(form.pay_item_saturday_id ?? 'Not set')}
              onChange={(e) =>
                setForm({
                  ...form,
                  pay_item_saturday_id:
                    e.target.value === 'Not set' ? 'Not set' : Number(e.target.value),
                })
              }
            >
              <option value="Not set">Not set</option>
              {snap.pay_items
                .filter((p) => p.active)
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
            </select>
          </FieldRow>
          <FieldRow label="Sunday pay item">
            <select
              className="in"
              value={String(form.pay_item_sunday_id ?? 'Not set')}
              onChange={(e) =>
                setForm({
                  ...form,
                  pay_item_sunday_id:
                    e.target.value === 'Not set' ? 'Not set' : Number(e.target.value),
                })
              }
            >
              <option value="Not set">Not set</option>
              {snap.pay_items
                .filter((p) => p.active)
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
            </select>
          </FieldRow>
          <FieldRow label="Public holiday pay item">
            <select
              className="in"
              value={String(form.pay_item_public_holiday_id ?? 'Not set')}
              onChange={(e) =>
                setForm({
                  ...form,
                  pay_item_public_holiday_id:
                    e.target.value === 'Not set' ? 'Not set' : Number(e.target.value),
                })
              }
            >
              <option value="Not set">Not set</option>
              {snap.pay_items
                .filter((p) => p.active)
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
            </select>
          </FieldRow>
          <FieldRow label="Pay cycle length (days)">
            <NonNegativeInput
              ariaLabel="Pay cycle days"
              value={form.pay_cycle_days as string | number}
              onValue={(v) => setForm({ ...form, pay_cycle_days: v })}
            />
          </FieldRow>
          <FieldRow label="Pay cycle start date">
            <DateField
              ariaLabel="Pay cycle anchor"
              value={String(form.pay_cycle_anchor || '')}
              onChange={(v) => setForm({ ...form, pay_cycle_anchor: v })}
            />
          </FieldRow>
          <FieldRow label="Date paid offset days">
            <NonNegativeInput
              ariaLabel="Date paid offset"
              value={form.date_paid_offset_days as string | number}
              onValue={(v) => setForm({ ...form, date_paid_offset_days: v })}
            />
          </FieldRow>
          <FieldRow label="Financial year start (MM-DD)">
            <input
              className="in"
              placeholder="07-01"
              value={String(form.financial_year_start || '')}
              onChange={(e) => setForm({ ...form, financial_year_start: e.target.value })}
            />
          </FieldRow>
          <FieldRow label="Super %">
            <NonNegativeInput
              ariaLabel="Super percent"
              value={form.super_pct as string | number}
              onValue={(v) => setForm({ ...form, super_pct: v })}
            />
          </FieldRow>
          <FieldRow label="Leave excludes public holidays">
            <Segmented
              options={['Not set', 'Yes', 'No']}
              value={triLabel(form.leave_excludes_holidays as boolean | null)}
              onChange={(v) => setForm({ ...form, leave_excludes_holidays: parseTri(v) })}
              width={220}
            />
          </FieldRow>
          <FieldRow label="PAYG method">
            <select
              className="in"
              value={String(form.payg_method || 'Not set')}
              onChange={(e) => setForm({ ...form, payg_method: e.target.value })}
            >
              <option value="Not set">Not set</option>
              <option value="manual">Manual entry per payslip</option>
              <option value="fallback">Fallback %</option>
              <option value="tax_scale">Employee tax scale</option>
            </select>
          </FieldRow>
          {form.payg_method === 'tax_scale' ? (
            <pre className="mu" style={{ whiteSpace: 'pre-wrap', fontSize: 12 }}>
              {snap.payg_tax_scale_example}
            </pre>
          ) : null}
          {form.payg_method === 'fallback' ? (
            <FieldRow label="PAYG fallback %">
              <NonNegativeInput
                ariaLabel="PAYG fallback"
                value={form.payg_fallback_pct as string | number}
                onValue={(v) => setForm({ ...form, payg_fallback_pct: v })}
              />
            </FieldRow>
          ) : null}
          <button type="button" className="b bl" onClick={() => void saveSettings()}>
            Save settings
          </button>
        </>
      ) : null}

      {tab === 'Pay types' ? (
        <>
          <button type="button" className="b pl" onClick={() => openListEdit('pay_types')}>
            + Add pay type
          </button>
          <DataTable
            headers={['Name', 'Basis', 'Loading %', 'Leave entitled', 'Active', '']}
            rows={snap.pay_types.map((row) => {
              const m = (row.meta || {}) as Record<string, unknown>;
              return {
                key: row.id,
                cells: [
                  row.name,
                  String(m.basis || 'Not set'),
                  m.loading_pct != null ? String(m.loading_pct) : 'Not set',
                  triLabel(m.leave_entitled as boolean | null | undefined),
                  row.active ? <Pill label="On" /> : <Pill label="Off" />,
                  <>
                    <button type="button" className="b ol" onClick={() => openListEdit('pay_types', row)}>
                      Edit
                    </button>{' '}
                    {row.active ? (
                      <button type="button" className="b ol" onClick={() => void window.api.payrollLists.hide(row.id).then(bumpRefresh)}>
                        Deactivate
                      </button>
                    ) : (
                      <button type="button" className="b ol" onClick={() => void window.api.payrollLists.restore(row.id).then(bumpRefresh)}>
                        Restore
                      </button>
                    )}{' '}
                    <button type="button" className="b ol" onClick={() => void removeList(row)}>
                      Remove
                    </button>
                  </>,
                ],
              };
            })}
          />
        </>
      ) : null}

      {tab === 'Pay items' ? (
        <>
          <button type="button" className="b pl" onClick={() => openListEdit('pay_items')}>
            + Add pay item
          </button>
          <DataTable
            headers={['Name', 'Multiplier', 'Super', 'Leave accrual', 'Order', 'Active', '']}
            rows={snap.pay_items.map((row) => {
              const m = (row.meta || {}) as Record<string, unknown>;
              return {
                key: row.id,
                cells: [
                  row.name,
                  m.multiplier != null ? String(m.multiplier) : 'Not set',
                  triLabel(m.ote as boolean | null),
                  triLabel(m.leave_accrual as boolean | null),
                  row.sort,
                  row.active ? <Pill label="On" /> : <Pill label="Off" />,
                  <button type="button" className="b ol" onClick={() => openListEdit('pay_items', row)}>
                    Edit
                  </button>,
                ],
              };
            })}
          />
        </>
      ) : null}

      {tab === 'Leave types' ? (
        <>
          <button type="button" className="b pl" onClick={() => openListEdit('leave_types')}>
            + Add leave type
          </button>
          <DataTable
            headers={['Name', 'Paid', 'Has balance', 'Show on payslip', 'Active', '']}
            rows={snap.leave_types.map((row) => {
              const m = (row.meta || {}) as Record<string, unknown>;
              return {
                key: row.id,
                cells: [
                  row.name,
                  triLabel(m.paid as boolean | null),
                  triLabel(m.has_balance as boolean | null),
                  triLabel(m.show_on_payslip as boolean | null),
                  row.active ? <Pill label="On" /> : <Pill label="Off" />,
                  <button type="button" className="b ol" onClick={() => openListEdit('leave_types', row)}>
                    Edit
                  </button>,
                ],
              };
            })}
          />
        </>
      ) : null}

      {tab === 'Public holidays' ? (
        <>
          <FieldRow label="Date">
            <DateField ariaLabel="Holiday date" value={holidayDate} onChange={setHolidayDate} />
          </FieldRow>
          <FieldRow label="Name">
            <input className="in" value={holidayName} onChange={(e) => setHolidayName(e.target.value)} />
          </FieldRow>
          <button
            type="button"
            className="b pl"
            onClick={async () => {
              const res = await window.api.holidays.add(holidayDate, holidayName);
              if (!res.ok) showToast(res.error || 'Could not add');
              else {
                setHolidayDate('');
                setHolidayName('');
                bumpRefresh();
              }
            }}
          >
            Add holiday
          </button>
          <DataTable
            headers={['Date', 'Name', '']}
            rows={snap.holidays.map((h) => ({
              key: h.date,
              cells: [
                h.date,
                h.name,
                <button
                  key="r"
                  type="button"
                  className="b ol"
                  onClick={() => void window.api.holidays.remove(h.date).then(bumpRefresh)}
                >
                  Remove
                </button>,
              ],
            }))}
          />
        </>
      ) : null}

      {listEdit ? (
        <Modal
          title={listEdit.id ? 'Edit entry' : 'Add entry'}
          onClose={() => setListEdit(null)}
          width={520}
          footer={
            <>
              <button type="button" className="b ol" onClick={() => setListEdit(null)}>
                Cancel
              </button>
              <button type="button" className="b bl" onClick={() => void saveListEdit()}>
                Save
              </button>
            </>
          }
        >
          <FieldRow label="Name">
            <input
              className="in"
              value={listEdit.name}
              onChange={(e) => setListEdit({ ...listEdit, name: e.target.value })}
            />
          </FieldRow>
          <FieldRow label="Sort order">
            <input
              className="in"
              type="number"
              value={listEdit.sort}
              onChange={(e) => setListEdit({ ...listEdit, sort: Number(e.target.value) })}
            />
          </FieldRow>
          <FieldRow label="Active">
            <Segmented
              options={['Yes', 'No']}
              value={listEdit.active ? 'Yes' : 'No'}
              onChange={(v) => setListEdit({ ...listEdit, active: v === 'Yes' ? 1 : 0 })}
              width={140}
            />
          </FieldRow>
          {listEdit.list_key === 'pay_types' ? (
            <>
              <FieldRow label="Basis">
                <select
                  className="in"
                  value={String(listEdit.meta.basis || 'Not set')}
                  onChange={(e) =>
                    setListEdit({
                      ...listEdit,
                      meta: {
                        ...listEdit.meta,
                        basis: e.target.value === 'Not set' ? null : e.target.value,
                      },
                    })
                  }
                >
                  <option value="Not set">Not set</option>
                  <option value="Hourly">Hourly</option>
                  <option value="Salary">Salary</option>
                </select>
              </FieldRow>
              <FieldRow label="Loading %">
                <NonNegativeInput
                  ariaLabel="Loading"
                  value={listEdit.meta.loading_pct as string | number}
                  onValue={(v) =>
                    setListEdit({ ...listEdit, meta: { ...listEdit.meta, loading_pct: v } })
                  }
                />
              </FieldRow>
              <FieldRow label="Leave entitled (stored on type)">
                <Segmented
                  options={['Not set', 'Yes', 'No']}
                  value={triLabel(listEdit.meta.leave_entitled as boolean | null)}
                  onChange={(v) =>
                    setListEdit({
                      ...listEdit,
                      meta: { ...listEdit.meta, leave_entitled: parseTri(v) },
                    })
                  }
                  width={220}
                />
              </FieldRow>
            </>
          ) : null}
          {listEdit.list_key === 'pay_items' ? (
            <>
              <FieldRow label="Rate multiplier">
                <NonNegativeInput
                  ariaLabel="Multiplier"
                  step="0.01"
                  value={listEdit.meta.multiplier as string | number}
                  onValue={(v) =>
                    setListEdit({ ...listEdit, meta: { ...listEdit.meta, multiplier: v } })
                  }
                />
              </FieldRow>
              <FieldRow label="Counts for super (OTE)">
                <Segmented
                  options={['Not set', 'Yes', 'No']}
                  value={triLabel(listEdit.meta.ote as boolean | null)}
                  onChange={(v) =>
                    setListEdit({ ...listEdit, meta: { ...listEdit.meta, ote: parseTri(v) } })
                  }
                  width={220}
                />
              </FieldRow>
              <FieldRow label="Counts for leave accrual">
                <Segmented
                  options={['Not set', 'Yes', 'No']}
                  value={triLabel(listEdit.meta.leave_accrual as boolean | null)}
                  onChange={(v) =>
                    setListEdit({
                      ...listEdit,
                      meta: { ...listEdit.meta, leave_accrual: parseTri(v) },
                    })
                  }
                  width={220}
                />
              </FieldRow>
              <FieldRow label="Show when zero">
                <Segmented
                  options={['Not set', 'Yes', 'No']}
                  value={triLabel(listEdit.meta.show_when_zero as boolean | null)}
                  onChange={(v) =>
                    setListEdit({
                      ...listEdit,
                      meta: { ...listEdit.meta, show_when_zero: parseTri(v) },
                    })
                  }
                  width={220}
                />
              </FieldRow>
            </>
          ) : null}
          {listEdit.list_key === 'leave_types' ? (
            <>
              <FieldRow label="Paid">
                <Segmented
                  options={['Not set', 'Yes', 'No']}
                  value={triLabel(listEdit.meta.paid as boolean | null)}
                  onChange={(v) =>
                    setListEdit({ ...listEdit, meta: { ...listEdit.meta, paid: parseTri(v) } })
                  }
                  width={220}
                />
              </FieldRow>
              <FieldRow label="Accrual amount">
                <NonNegativeInput
                  ariaLabel="Accrual amount"
                  value={listEdit.meta.accrual_amount as string | number}
                  onValue={(v) =>
                    setListEdit({ ...listEdit, meta: { ...listEdit.meta, accrual_amount: v } })
                  }
                />
              </FieldRow>
              <FieldRow label="Accrual unit">
                <select
                  className="in"
                  value={String(listEdit.meta.accrual_unit || 'Not set')}
                  onChange={(e) =>
                    setListEdit({
                      ...listEdit,
                      meta: {
                        ...listEdit.meta,
                        accrual_unit: e.target.value === 'Not set' ? null : e.target.value,
                      },
                    })
                  }
                >
                  <option value="Not set">Not set</option>
                  <option value="none">none</option>
                  <option value="weeks per year">weeks per year</option>
                  <option value="days per year">days per year</option>
                  <option value="weeks per 10 years">weeks per 10 years</option>
                </select>
              </FieldRow>
              <FieldRow label="Has balance">
                <Segmented
                  options={['Not set', 'Yes', 'No']}
                  value={triLabel(listEdit.meta.has_balance as boolean | null)}
                  onChange={(v) =>
                    setListEdit({
                      ...listEdit,
                      meta: { ...listEdit.meta, has_balance: parseTri(v) },
                    })
                  }
                  width={220}
                />
              </FieldRow>
              <FieldRow label="Show on payslip">
                <Segmented
                  options={['Not set', 'Yes', 'No']}
                  value={triLabel(listEdit.meta.show_on_payslip as boolean | null)}
                  onChange={(v) =>
                    setListEdit({
                      ...listEdit,
                      meta: { ...listEdit.meta, show_on_payslip: parseTri(v) },
                    })
                  }
                  width={220}
                />
              </FieldRow>
              <FieldRow label="Pay types that earn this leave">
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {snap.pay_types
                    .filter((p) => p.active)
                    .map((pt) => {
                      const ids = Array.isArray(listEdit.meta.accrual_pay_type_ids)
                        ? (listEdit.meta.accrual_pay_type_ids as number[])
                        : [];
                      const checked = ids.includes(pt.id);
                      return (
                        <label key={pt.id} style={{ display: 'flex', gap: 6 }}>
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => {
                              const next = checked
                                ? ids.filter((id) => id !== pt.id)
                                : [...ids, pt.id];
                              setListEdit({
                                ...listEdit,
                                meta: { ...listEdit.meta, accrual_pay_type_ids: next },
                              });
                            }}
                          />
                          {pt.name}
                        </label>
                      );
                    })}
                </div>
              </FieldRow>
            </>
          ) : null}
        </Modal>
      ) : null}
    </>
  );
}
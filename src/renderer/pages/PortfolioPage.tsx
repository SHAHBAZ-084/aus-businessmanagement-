import React, { useEffect, useState } from 'react';
import { formatMoney } from '../../shared/calc';
import { DataTable } from '../components/DataTable';
import { FieldRow, Modal, Pill, Segmented, Tabs } from '../components/UI';
import { ListItem } from '../../shared/types';
import { useAppStore } from '../store/useAppStore';
import { NonNegativeInput } from '../components/NonNegativeInput';

export function PortfolioPage() {
  const portSub = useAppStore((s) => s.portSub);
  const businesses = useAppStore((s) => s.businesses);
  const activeBusinessId = useAppStore((s) => s.activeBusinessId);
  const biz = businesses.find((b) => b.id === activeBusinessId);

  return (
    <>
      <p className="mu" style={{ margin: '0 0 6px' }}>
        Portfolio settings for <b>{biz?.name}</b> only. Use the top bar to switch to another
        business.
      </p>
      {portSub === 'fe' ? <FeesView /> : null}
      {portSub === 'ca' ? <ChartView /> : null}
      {portSub === 'rt' ? <RolesTradesView /> : null}
      {portSub === 'ti' ? <TemplateView kind="invoice" /> : null}
      {portSub === 'tb' ? <TemplateView kind="bill" /> : null}
      {portSub === 'tp' ? <PayslipTemplatesView /> : null}
    </>
  );
}

function FeesView() {
  const activeBusinessId = useAppStore((s) => s.activeBusinessId);
  const refreshTick = useAppStore((s) => s.refreshTick);
  const showToast = useAppStore((s) => s.showToast);
  const bumpRefresh = useAppStore((s) => s.bumpRefresh);
  const [fees, setFees] = useState<
    Array<{
      id: number;
      name: string;
      charging: string;
      type: string;
      value_cents: number;
      account_name: string;
      active: number;
    }>
  >([]);
  const [accounts, setAccounts] = useState<Array<{ name: string; type: string }>>([]);
  const [edit, setEdit] = useState<{
    id?: number;
    name: string;
    charging: string;
    value: string;
    account_name: string;
  } | null>(null);
  const [removeFee, setRemoveFee] = useState<{ id: number; name: string } | null>(null);

  const openEdit = (f: (typeof fees)[number]) =>
    setEdit({
      id: f.id,
      name: f.name,
      charging: f.charging,
      value: String((f.value_cents || 0) / 100),
      account_name: f.account_name,
    });

  useEffect(() => {
    void (async () => {
      setFees(await window.api.portfolio.listFees(activeBusinessId));
      setAccounts(await window.api.portfolio.listAccounts(activeBusinessId));
    })();
  }, [activeBusinessId, refreshTick]);

  return (
    <>
      <h1 className="ti">Rates & Fees</h1>
      <div className="row">
        <button
          type="button"
          className="b st"
          onClick={() =>
            setEdit({
              name: '',
              charging: 'Per hour',
              value: '',
              account_name: accounts.find((a) => a.type === 'Income')?.name || '',
            })
          }
        >
          New Fee
        </button>
      </div>
      <DataTable
        headers={['Display Name', 'Charging', 'Type', '>Value', 'Account', 'Actions']}
        rows={fees.map((f) => ({
          key: f.id,
          onClick: () => openEdit(f),
          cells: [
            f.name,
            f.charging,
            f.type || 'Manual',
            formatMoney(f.value_cents),
            f.account_name,
            <span
              key="a"
              onClick={(e) => e.stopPropagation()}
              style={{ display: 'flex', gap: 8, alignItems: 'center' }}
            >
              <button type="button" className="b ol" onClick={() => openEdit(f)}>
                Edit
              </button>
              <button
                type="button"
                className="b ol"
                onClick={() => setRemoveFee({ id: f.id, name: f.name })}
              >
                Remove
              </button>
            </span>,
          ],
        }))}
      />

      {edit ? (
        <Modal
          title={edit.id ? 'Edit Fee' : 'New Fee'}
          onClose={() => setEdit(null)}
          width={480}
          footer={
            <>
              <button type="button" className="b ol" onClick={() => setEdit(null)}>
                Cancel
              </button>
              <button
                type="button"
                className="b bl"
                onClick={async () => {
                  await window.api.portfolio.saveFee({
                    id: edit.id,
                    business_id: activeBusinessId,
                    name: edit.name,
                    charging: edit.charging,
                    value_cents: Math.round(Number(edit.value || 0) * 100),
                    account_name: edit.account_name,
                    ...(edit.id ? {} : { type: 'Manual', active: 1 }),
                  });
                  setEdit(null);
                  bumpRefresh();
                }}
              >
                Save
              </button>
            </>
          }
        >
          <FieldRow label="Display name">
            <input
              className="in"
              value={edit.name}
              onChange={(e) => setEdit({ ...edit, name: e.target.value })}
            />
          </FieldRow>
          <FieldRow label="Charging">
            <select
              className="in"
              value={edit.charging}
              onChange={(e) => setEdit({ ...edit, charging: e.target.value })}
            >
              <option>Per hour</option>
              <option>Per job</option>
              <option>Per month</option>
            </select>
          </FieldRow>
          <FieldRow label="Value ($)">
            <NonNegativeInput
              ariaLabel="Fee value"
              value={edit.value}
              onValue={(value) => setEdit({ ...edit, value })}
            />
          </FieldRow>
          <FieldRow label="Account">
            <select
              className="in"
              value={edit.account_name}
              onChange={(e) => setEdit({ ...edit, account_name: e.target.value })}
            >
              {accounts
                .filter((a) => a.type === 'Income')
                .map((a) => (
                  <option key={a.name}>{a.name}</option>
                ))}
            </select>
          </FieldRow>
        </Modal>
      ) : null}

      {removeFee ? (
        <Modal
          title="Remove fee"
          onClose={() => setRemoveFee(null)}
          width={440}
          footer={
            <>
              <button type="button" className="b ol" onClick={() => setRemoveFee(null)}>
                Cancel
              </button>
              <button
                type="button"
                className="b bl"
                onClick={async () => {
                  const res = await window.api.portfolio.removeFee(removeFee.id, activeBusinessId);
                  if (!res?.ok) {
                    showToast(res?.error || 'Could not remove fee');
                    return;
                  }
                  setRemoveFee(null);
                  bumpRefresh();
                }}
              >
                Remove
              </button>
            </>
          }
        >
          <p>Remove {removeFee.name}? Existing invoices and bills will not change.</p>
        </Modal>
      ) : null}
    </>
  );
}

function ChartView() {
  const activeBusinessId = useAppStore((s) => s.activeBusinessId);
  const refreshTick = useAppStore((s) => s.refreshTick);
  const bumpRefresh = useAppStore((s) => s.bumpRefresh);
  const showToast = useAppStore((s) => s.showToast);
  const [rows, setRows] = useState<
    Array<{
      id: number;
      number: number;
      name: string;
      type: string;
      tax_mode: string;
      category: string;
      hidden: number;
      system: number;
      description: string;
      mnemonic?: string | null;
      descriptions?: string[];
      description_presets?: Array<{ description: string; unit_price_cents: number | null }>;
    }>
  >([]);
  const [selected, setSelected] = useState<number[]>([]);
  const [editId, setEditId] = useState<number | null>(null);
  const [open, setOpen] = useState(false);
  const emptyForm = {
    number: 0 as string | number,
    name: '',
    type: 'Expense',
    tax_mode: 'Inclusive',
    category: 'Services',
    hidden: 'No',
    description: '',
    mnemonic: '',
    description_presets: [] as Array<{ description: string; unit_price: string }>,
    newDescription: '',
    newUnitPrice: '',
  };
  const [form, setForm] = useState(emptyForm);

  const reload = async () => {
    setRows(await window.api.portfolio.listAccounts(activeBusinessId));
    setSelected([]);
  };

  useEffect(() => {
    void reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeBusinessId, refreshTick]);

  const openAdd = () => {
    setEditId(null);
    setForm(emptyForm);
    setOpen(true);
  };

  const openEdit = (a: (typeof rows)[number]) => {
    setEditId(a.id);
    setForm({
      number: a.number,
      name: a.name,
      type: a.type || 'Expense',
      tax_mode: a.tax_mode || 'Inclusive',
      category: a.category || '(none)',
      hidden: a.hidden ? 'Yes' : 'No',
      description: a.description || '',
      mnemonic: a.mnemonic || '',
      description_presets: (a.description_presets?.length
        ? a.description_presets
        : (a.descriptions || []).map((description) => ({
            description,
            unit_price_cents: null as number | null,
          }))
      ).map((p) => ({
        description: p.description,
        unit_price:
          p.unit_price_cents != null ? (p.unit_price_cents / 100).toFixed(2) : '',
      })),
      newDescription: '',
      newUnitPrice: '',
    });
    setOpen(true);
  };

  const addPreset = () => {
    const text = form.newDescription.trim();
    if (!text) {
      showToast('Description cannot be empty');
      return;
    }
    if (
      form.description_presets.some(
        (item) => item.description.toLowerCase() === text.toLowerCase()
      )
    ) {
      showToast('That description is already on this account');
      return;
    }
    setForm({
      ...form,
      description_presets: [
        ...form.description_presets,
        { description: text, unit_price: form.newUnitPrice },
      ],
      newDescription: '',
      newUnitPrice: '',
    });
  };

  const movePreset = (index: number, direction: -1 | 1) => {
    const next = [...form.description_presets];
    const target = index + direction;
    if (target < 0 || target >= next.length) return;
    const current = next[index];
    next[index] = next[target];
    next[target] = current;
    setForm({ ...form, description_presets: next });
  };

  const saveAccount = async () => {
    const pending = form.newDescription.trim();
    const presets = pending
      ? [
          ...form.description_presets,
          { description: pending, unit_price: form.newUnitPrice },
        ]
      : form.description_presets;
    if (presets.some((item) => !item.description.trim())) {
      showToast('Description cannot be empty');
      return;
    }
    const seen = new Set<string>();
    for (const item of presets) {
      const key = item.description.trim().toLowerCase();
      if (seen.has(key)) {
        showToast('That description is already on this account');
        return;
      }
      seen.add(key);
    }
    const res = await window.api.portfolio.saveAccount({
      id: editId || undefined,
      business_id: activeBusinessId,
      number: Number(form.number) || 0,
      name: form.name,
      type: form.type,
      tax_mode: form.tax_mode,
      category: form.category,
      hidden: form.hidden === 'Yes' ? 1 : 0,
      description: form.description,
      mnemonic: form.mnemonic,
      description_presets: presets.map((item) => ({
        description: item.description.trim(),
        unit_price: item.unit_price,
      })),
      system: 0,
    });
    if (!res?.ok) {
      showToast(res?.error || 'Could not save account');
      return;
    }
    setOpen(false);
    bumpRefresh();
    showToast(editId ? 'Account updated' : 'Account added');
  };

  const deleteOne = async (a: (typeof rows)[number]) => {
    if (a.system) {
      showToast('System accounts cannot be removed');
      return;
    }
    if (!window.confirm(`Delete “${a.name}”?`)) return;
    const res = await window.api.portfolio.removeAccounts([a.id], activeBusinessId);
    if (!res.ok) showToast(res.error || 'Could not delete');
    else {
      showToast('Deleted');
      bumpRefresh();
    }
  };

  const removeSelected = async () => {
    if (!selected.length) {
      showToast('Tick accounts to remove');
      return;
    }
    const res = await window.api.portfolio.removeAccounts(selected, activeBusinessId);
    if (!res.ok) showToast(res.error || 'System accounts cannot be removed');
    else {
      showToast('Removed');
      bumpRefresh();
    }
  };

  const toggleSelect = (id: number, system: number) => {
    if (system) {
      showToast('System accounts cannot be removed');
      return;
    }
    setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  return (
    <>
      <h1 className="ti">Chart of Accounts</h1>
      <div className="row">
        <button type="button" className="b st" onClick={openAdd}>
          🏷 Add Account
        </button>
        <button type="button" className="b ol" onClick={() => void removeSelected()}>
          Remove
        </button>
      </div>
      <DataTable
        headers={['', 'No.', 'Mnemonic', 'Name', 'Type', 'Tax', 'Category', 'System Account', '']}
        rows={rows.map((a) => ({
          key: a.id,
          cells: [
            <input
              key="c"
              type="checkbox"
              checked={selected.includes(a.id)}
              disabled={!!a.system}
              onChange={() => toggleSelect(a.id, a.system)}
              aria-label={`Select ${a.name}`}
            />,
            a.number,
            a.mnemonic || '–',
            a.name,
            <Pill key="t" label={a.type} colour={a.type === 'Income' ? 'g' : 'r'} />,
            a.tax_mode,
            a.category,
            a.system ? '✔' : '',
            <span key="a">
              <button type="button" className="b ol" onClick={() => openEdit(a)}>
                Edit
              </button>{' '}
              <button type="button" className="b ol" onClick={() => void deleteOne(a)}>
                Delete
              </button>
            </span>,
          ],
        }))}
      />

      {open ? (
        <Modal
          title={editId ? 'Edit Account' : 'Add Account'}
          onClose={() => setOpen(false)}
          width={520}
          footer={
            <>
              <button type="button" className="b" onClick={() => setOpen(false)}>
                ✖ Cancel
              </button>
              <button type="button" className="b bl" onClick={() => void saveAccount()}>
                Save
              </button>
            </>
          }
        >
          <FieldRow label="Account number">
            <input
              className="in"
              type="number"
              value={form.number}
              onChange={(e) => setForm({ ...form, number: e.target.value })}
            />
          </FieldRow>
          <b>Account type</b>
          <Segmented
            options={['Income', 'Expense']}
            value={form.type}
            onChange={(v) => setForm({ ...form, type: v })}
          />
          <FieldRow label="Name">
            <input
              className="in"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
          </FieldRow>
          <FieldRow label="Mnemonic">
            <input
              className="in"
              value={form.mnemonic}
              onChange={(e) => setForm({ ...form, mnemonic: e.target.value.toUpperCase() })}
              placeholder="e.g. MF100"
            />
          </FieldRow>
          <b>Tax</b>
          <Segmented
            options={['Inclusive', 'Exclusive']}
            value={form.tax_mode}
            onChange={(v) => setForm({ ...form, tax_mode: v })}
          />
          <FieldRow label="Category">
            <select
              className="in"
              value={form.category}
              onChange={(e) => setForm({ ...form, category: e.target.value })}
            >
              <option>(none)</option>
              <option>Fees</option>
              <option>Services</option>
              <option>Contractors</option>
              <option>Materials</option>
              <option>Vehicles</option>
              <option>Payroll</option>
            </select>
          </FieldRow>
          <b>Hidden</b>
          <Segmented
            options={['Yes', 'No']}
            value={form.hidden}
            onChange={(v) => setForm({ ...form, hidden: v })}
          />
          <FieldRow label="Description">
            <input
              className="in"
              placeholder="Bill details (optional)"
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
            />
          </FieldRow>
          <b>Invoice descriptions</b>
          <p className="mu">The first description is the default on Add invoice.</p>
          {form.description_presets.map((item, index) => (
            <div className="row" key={index} style={{ marginTop: 6, flexWrap: 'wrap', gap: 6 }}>
              <input
                className="in"
                style={{ flex: '1 1 200px' }}
                value={item.description}
                aria-label={`Invoice description ${index + 1}`}
                onChange={(e) => {
                  const next = [...form.description_presets];
                  next[index] = { ...next[index], description: e.target.value };
                  setForm({ ...form, description_presets: next });
                }}
              />
              <NonNegativeInput
                ariaLabel={`Unit price for description ${index + 1}`}
                step="0.01"
                className="in"
                value={item.unit_price}
                onValue={(value) => {
                  const next = [...form.description_presets];
                  next[index] = { ...next[index], unit_price: value };
                  setForm({ ...form, description_presets: next });
                }}
              />
              <button
                type="button"
                className="b ol"
                disabled={index === 0}
                onClick={() => movePreset(index, -1)}
              >
                Up
              </button>
              <button
                type="button"
                className="b ol"
                disabled={index === form.description_presets.length - 1}
                onClick={() => movePreset(index, 1)}
              >
                Down
              </button>
              <button
                type="button"
                className="b ol"
                onClick={() =>
                  setForm({
                    ...form,
                    description_presets: form.description_presets.filter((_, i) => i !== index),
                  })
                }
              >
                Remove
              </button>
            </div>
          ))}
          <p className="mu" style={{ margin: '4px 0 0' }}>
            Unit price is optional (GST exclusive). Leave blank for no preset.
          </p>
          <div className="row" style={{ marginTop: 6, flexWrap: 'wrap', gap: 6 }}>
            <input
              className="in"
              style={{ flex: '1 1 200px' }}
              placeholder="Add a description"
              value={form.newDescription}
              onChange={(e) => setForm({ ...form, newDescription: e.target.value })}
            />
            <NonNegativeInput
              ariaLabel="Unit price for new description"
              step="0.01"
              className="in"
              value={form.newUnitPrice}
              onValue={(value) => setForm({ ...form, newUnitPrice: value })}
            />
            <button type="button" className="b ol" onClick={addPreset}>
              Add
            </button>
          </div>
        </Modal>
      ) : null}
    </>
  );
}

function TemplateView({ kind }: { kind: 'invoice' | 'bill' }) {
  const activeBusinessId = useAppStore((s) => s.activeBusinessId);
  const businesses = useAppStore((s) => s.businesses);
  const refresh = useAppStore((s) => s.refresh);
  const showToast = useAppStore((s) => s.showToast);
  const biz = businesses.find((b) => b.id === activeBusinessId);
  const [templates, setTemplates] = useState<
    Array<{ id: number; name: string; file_name: string; updated_on?: string }>
  >([]);
  const [nextNo, setNextNo] = useState<string | number>(biz?.next_invoice_no || 1);

  useEffect(() => {
    void window.api.templates.list(activeBusinessId).then((t) =>
      setTemplates(t.filter((x: { kind: string }) => x.kind === kind))
    );
    setNextNo(biz?.next_invoice_no || 1);
  }, [activeBusinessId, kind, biz?.next_invoice_no]);

  const inv = kind === 'invoice';
  const tpl = templates[0];

  return (
    <>
      <h1 className="ti">{inv ? 'Invoice' : 'Bill'} template</h1>
      <p>
        {inv
          ? 'Every business uses the same invoice layout. Only the business name, logo, ABN, address and bank details change. These come from Admin → Businesses.'
          : 'Every business uses the same bill layout. Only the business details change.'}
      </p>
      <FieldRow label="Template file">
        <b>
          {tpl?.file_name || 'Built-in template'}{' '}
          {tpl?.updated_on ? `(updated ${tpl.updated_on})` : ''}
        </b>
      </FieldRow>
      {inv ? (
        <FieldRow label="Next invoice number">
          <input
            className="in"
            type="number"
            value={nextNo}
            onChange={(e) => setNextNo(e.target.value)}
          />
        </FieldRow>
      ) : null}
      <div className="row">
        <input
          type="file"
          id="tf"
          hidden
          onChange={async (e) => {
            const f = e.target.files?.[0];
            if (!f) return;
            const buf = new Uint8Array(await f.arrayBuffer());
            await window.api.templates.upload(activeBusinessId, kind, f.name, buf);
            showToast('Template saved');
            await refresh();
          }}
        />
        <button
          type="button"
          className="b pl"
          onClick={() => document.getElementById('tf')?.click()}
        >
          Upload new template
        </button>
        {inv ? (
          <button
            type="button"
            className="b bl"
            onClick={async () => {
              await window.api.templates.setNextInvoiceNo(activeBusinessId, Number(nextNo) || 0);
              await refresh();
              showToast('Saved');
            }}
          >
            Save number
          </button>
        ) : null}
      </div>
    </>
  );
}

function PayslipTemplatesView() {
  const activeBusinessId = useAppStore((s) => s.activeBusinessId);
  const showToast = useAppStore((s) => s.showToast);
  const bumpRefresh = useAppStore((s) => s.bumpRefresh);
  const [templates, setTemplates] = useState<
    Array<{ id: number; name: string; file_name: string; updated_on?: string }>
  >([]);

  useEffect(() => {
    void window.api.templates.list(activeBusinessId).then((t) =>
      setTemplates(t.filter((x: { kind: string }) => x.kind === 'payslip'))
    );
  }, [activeBusinessId]);

  return (
    <>
      <h1 className="ti">Payslip templates</h1>
      <p>
        These templates appear in the drop-down when you press <b>Generate Payslip</b> in Accounts →
        Payroll. The system fills the layout with the figures it calculates.
      </p>
      <div className="row">
        <input
          type="file"
          id="tfp"
          hidden
          onChange={async (e) => {
            const f = e.target.files?.[0];
            if (!f) return;
            const buf = new Uint8Array(await f.arrayBuffer());
            await window.api.templates.upload(
              activeBusinessId,
              'payslip',
              f.name,
              buf,
              f.name.replace(/\.[^.]+$/, '')
            );
            bumpRefresh();
            showToast('Template saved');
            setTemplates(
              (await window.api.templates.list(activeBusinessId)).filter(
                (x: { kind: string }) => x.kind === 'payslip'
              )
            );
          }}
        />
        <button
          type="button"
          className="b pl"
          onClick={() => document.getElementById('tfp')?.click()}
        >
          Upload new template
        </button>
      </div>
      <DataTable
        headers={['Template', 'File', 'Updated', '']}
        rows={templates.map((x, i) => ({
          key: x.id,
          cells: [
            <>
              <b>{x.name}</b>
              {i === 0 ? (
                <>
                  {' '}
                  <Pill label="Default" colour="b" />
                </>
              ) : null}
            </>,
            x.file_name,
            x.updated_on || '–',
            i ? (
              <button
                key="r"
                type="button"
                className="b ol"
                onClick={async () => {
                  await window.api.templates.remove(x.id);
                  bumpRefresh();
                  setTemplates(
                    (await window.api.templates.list(activeBusinessId)).filter(
                      (t: { kind: string }) => t.kind === 'payslip'
                    )
                  );
                }}
              >
                Remove
              </button>
            ) : (
              ''
            ),
          ],
        }))}
      />
      <p className="mu">
        Layout fields: company box (name, ABN, period, date paid, employee id), pay summary, wages,
        taxes, super, bank payments, super contributions and leave details.
      </p>
    </>
  );
}

function RolesTradesView() {
  const refreshTick = useAppStore((s) => s.refreshTick);
  const showToast = useAppStore((s) => s.showToast);
  const bumpRefresh = useAppStore((s) => s.bumpRefresh);
  const [tab, setTab] = useState('Roles');
  const [rows, setRows] = useState<ListItem[]>([]);
  const [edit, setEdit] = useState<{ id?: number; name: string } | null>(null);
  const listKey = tab === 'Roles' ? 'roles' : 'trades';
  const singular = tab === 'Roles' ? 'role' : 'trade';

  const reload = async () => {
    setRows(await window.api.lists.adminList(listKey));
  };

  useEffect(() => {
    void reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listKey, refreshTick]);

  const save = async () => {
    if (!edit) return;
    const res = await window.api.lists.save({
      id: edit.id,
      list_key: listKey,
      name: edit.name,
    });
    if (!res.ok) {
      showToast(res.error || 'Could not save');
      return;
    }
    setEdit(null);
    bumpRefresh();
    showToast(edit.id ? `${tab.slice(0, -1)} renamed` : `${tab.slice(0, -1)} added`);
  };

  const remove = async (row: ListItem) => {
    const res = await window.api.lists.remove(row.id);
    if (res.inUse) {
      if (
        window.confirm(
          `“${row.name}” is used by existing contacts. Hide it instead? Hidden ${singular}s stay on those contacts and disappear from new forms.`
        )
      ) {
        const hidden = await window.api.lists.hide(row.id);
        if (!hidden.ok) showToast(hidden.error || 'Could not hide');
        else {
          showToast('Hidden');
          bumpRefresh();
        }
      }
      return;
    }
    if (!res.ok) {
      showToast(res.error || 'Could not remove');
      return;
    }
    showToast('Removed');
    bumpRefresh();
  };

  const restore = async (row: ListItem) => {
    const res = await window.api.lists.restore(row.id);
    if (!res.ok) showToast(res.error || 'Could not restore');
    else {
      showToast('Restored');
      bumpRefresh();
    }
  };

  return (
    <>
      <h1 className="ti">Roles and Trades</h1>
      <p className="mu">Roles and trades are shared by every business.</p>
      <Tabs items={['Roles', 'Trades']} active={tab} onChange={setTab} />
      <div className="row">
        <button type="button" className="b st" onClick={() => setEdit({ name: '' })}>
          Add
        </button>
      </div>
      <DataTable
        headers={['Name', 'Status', '']}
        rows={rows.map((row) => ({
          key: row.id,
          cells: [
            row.name,
            row.active ? 'Active' : 'Hidden',
            <span key="a">
              <button
                type="button"
                className="b ol"
                onClick={() => setEdit({ id: row.id, name: row.name })}
              >
                Edit
              </button>{' '}
              {row.active ? (
                <button type="button" className="b ol" onClick={() => void remove(row)}>
                  Remove
                </button>
              ) : (
                <button type="button" className="b ol" onClick={() => void restore(row)}>
                  Restore
                </button>
              )}
            </span>,
          ],
        }))}
      />
      {edit ? (
        <Modal
          title={edit.id ? `Edit ${singular}` : `Add ${singular}`}
          onClose={() => setEdit(null)}
          footer={
            <>
              <button type="button" className="b ol" onClick={() => setEdit(null)}>
                Cancel
              </button>
              <button type="button" className="b st" onClick={() => void save()}>
                Save
              </button>
            </>
          }
        >
          <FieldRow label="Name">
            <input
              className="in"
              value={edit.name}
              onChange={(e) => setEdit({ ...edit, name: e.target.value })}
            />
          </FieldRow>
        </Modal>
      ) : null}
    </>
  );
}

import React, { useEffect, useMemo, useState } from 'react';
import { Contact } from '../../shared/types';
import { DataTable } from '../components/DataTable';
import { FieldRow, Tabs } from '../components/UI';
import { useAppStore } from '../store/useAppStore';

const STANDARD: Array<{ group: 'o' | 'f' | 'b'; key: string; title: string }> = [
  { group: 'o', key: 'jobs_by_property', title: 'Jobs – Sorted by Property' },
  { group: 'o', key: 'jobs_by_assignee', title: 'Jobs – Sorted by Contractor or Staff' },
  { group: 'o', key: 'tasks', title: 'Tasks' },
  { group: 'o', key: 'leave', title: 'Leave' },
  { group: 'o', key: 'employee_details', title: 'Employee Details' },
  { group: 'f', key: 'bills', title: 'Bills' },
  { group: 'f', key: 'bills_unpaid', title: 'Bills – Unpaid' },
  { group: 'f', key: 'bills_paid', title: 'Bills – Paid' },
  { group: 'f', key: 'invoices', title: 'Invoices' },
  { group: 'f', key: 'invoices_unpaid', title: 'Invoices – Unpaid' },
  { group: 'f', key: 'invoices_paid', title: 'Invoices – Paid' },
  { group: 'f', key: 'folio_ledger', title: 'Folio Ledger' },
  { group: 'f', key: 'transactions', title: 'Transactions' },
  { group: 'f', key: 'payroll_summary', title: 'Payroll Summary' },
  { group: 'f', key: 'gst_summary', title: 'GST Summary' },
  { group: 'b', key: 'profit_and_loss', title: 'Profit and Loss' },
  { group: 'b', key: 'revenue_by_month', title: 'Revenue by Month' },
  { group: 'b', key: 'revenue_by_client', title: 'Revenue by Client' },
  { group: 'b', key: 'profit_per_job', title: 'Profit per Job' },
  { group: 'b', key: 'business_comparison', title: 'Business Comparison' },
];

type ReportDataset =
  | 'Jobs'
  | 'Tasks'
  | 'Invoices'
  | 'Bills'
  | 'Transactions'
  | 'Contacts'
  | 'Payslips';

type CustomDef = {
  dataset: ReportDataset;
  columns: string[];
  filters?: Array<{ column: string; op: 'is' | 'contains' | 'gt' | 'lt'; value: string }>;
  sortColumn?: string;
};

const DATASET_COLUMNS: Record<ReportDataset, string[]> = {
  Jobs: ['Job #', 'Summary', 'Property', 'Client', 'Assigned', 'Due', 'Priority', 'Status', 'Quote'],
  Tasks: ['Task #', 'Summary', 'Assigned', 'Due', 'Priority', 'Status'],
  Invoices: ['Invoice #', 'Client', 'Ref', 'Issued', 'Due', 'Paid', 'Total'],
  Bills: ['Bill #', 'Supplier', 'Ref', 'Due', 'Detail', 'Priority', 'Amount'],
  Transactions: ['Audit #', 'Date', 'Ref', 'Type', 'Summary', 'Amount'],
  Contacts: ['Folio', 'Name', 'Type', 'Phone', 'Email'],
  Payslips: ['#', 'Employee', 'Period Start', 'Period End', 'Date Paid', 'Gross', 'Tax', 'Super', 'Net'],
};

const FILTER_OPS: Array<'is' | 'contains' | 'gt' | 'lt'> = ['is', 'contains', 'gt', 'lt'];

function downloadReportCsv(
  fileTitle: string,
  columns: string[],
  rows: Array<{ cells: Array<string | number> }>
) {
  const stripMoney = (c: string) => c.replace(/^>/, '');
  const headers = columns.map(stripMoney);
  const escape = (v: string | number) => {
    const s = String(v ?? '');
    if (/[",\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
    return s;
  };
  const lines = [
    headers.map(escape).join(','),
    ...rows.map((r) => r.cells.map(escape).join(',')),
  ];
  const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${fileTitle.replace(/[^\w\-]+/g, '_')}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

const emptyBuilder = (): CustomDef => ({
  dataset: 'Jobs',
  columns: [...DATASET_COLUMNS.Jobs],
  filters: [{ column: '', op: 'contains', value: '' }],
  sortColumn: '',
});

export function ReportsPage() {
  const activeBusinessId = useAppStore((s) => s.activeBusinessId);
  const businesses = useAppStore((s) => s.businesses);
  const reportView = useAppStore((s) => s.reportView);
  const setReportView = useAppStore((s) => s.setReportView);
  const tabs = useAppStore((s) => s.tabs);
  const setTab = useAppStore((s) => s.setTab);
  const showToast = useAppStore((s) => s.showToast);
  const biz = businesses.find((b) => b.id === activeBusinessId);

  const [result, setResult] = useState<{
    title: string;
    columns: string[];
    rows: Array<{ cells: Array<string | number> }>;
  } | null>(null);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [folioId, setFolioId] = useState(0);
  const [period, setPeriod] = useState('This Month');
  const [savedReports, setSavedReports] = useState<
    Array<{ id: number; name: string; definition_json: string }>
  >([]);
  const [builder, setBuilder] = useState<CustomDef>(emptyBuilder);
  const [builderName, setBuilderName] = useState('');
  const [customTitle, setCustomTitle] = useState('');

  const listTab = tabs.rp0 || 'Standard';

  const loadSaved = () => {
    void window.api.reports.listSaved().then((rows) => {
      setSavedReports(
        (rows as Array<{ id: number; name: string; definition_json: string }>) || []
      );
    });
  };

  useEffect(() => {
    if (listTab === 'Custom') loadSaved();
  }, [listTab, activeBusinessId]);

  useEffect(() => {
    if (reportView.kind === 'builder') {
      setBuilder(reportView.customDef ? (reportView.customDef as CustomDef) : emptyBuilder());
      setBuilderName('');
      setResult(null);
      return;
    }
    if (reportView.kind === 'custom' && reportView.customDef) {
      setResult(null);
      void window.api.reports
        .runCustom(reportView.customDef, activeBusinessId)
        .then((r) => setResult(r));
      return;
    }
    if (reportView.kind !== 'standard' || !reportView.key) {
      setResult(null);
      return;
    }
    void (async () => {
      const key = reportView.key;
      if (!key) return;
      const filters: Record<string, unknown> = { period };
      if (key === 'folio_ledger' && folioId) filters.contactId = folioId;
      const r = await window.api.reports.run(key, activeBusinessId, filters);
      setResult(r);
    })();
  }, [reportView, activeBusinessId, folioId, period]);

  useEffect(() => {
    void window.api.contacts.list(activeBusinessId).then((c) => {
      setContacts(c);
      if (c[0]) setFolioId(c[0].id);
    });
  }, [activeBusinessId]);

  const exportCurrent = async (kind: 'csv' | 'pdf' = 'csv') => {
    if (!result) return;
    const title = customTitle || STANDARD.find((s) => s.key === reportView.key)?.title || result.title;
    if (kind === 'csv') {
      downloadReportCsv(`${biz?.name || 'Report'}_${title}`, result.columns, result.rows);
      showToast('CSV downloaded');
      return;
    }
    const headers = result.columns.map((c) => c.replace(/^>/, ''));
    const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${title}</title>
      <style>body{font-family:Segoe UI,sans-serif;padding:24px}table{border-collapse:collapse;width:100%}
      th,td{border:1px solid #ccc;padding:6px 8px;text-align:left;font-size:12px}th{background:#f3f3f3}</style></head>
      <body><h1>${title}</h1><p>${biz?.name || ''}</p>
      <table><thead><tr>${headers.map((h) => `<th>${h}</th>`).join('')}</tr></thead>
      <tbody>${result.rows
        .map((r) => `<tr>${r.cells.map((c) => `<td>${String(c ?? '')}</td>`).join('')}</tr>`)
        .join('')}</tbody></table></body></html>`;
    await window.api.documents.print(html);
  };

  const datasetCols = useMemo(() => DATASET_COLUMNS[builder.dataset], [builder.dataset]);

  const reportTableView =
    (reportView.kind === 'standard' && reportView.key && result) ||
    (reportView.kind === 'custom' && reportView.customDef && result);

  if (reportTableView && result) {
    const meta = STANDARD.find((s) => s.key === reportView.key);
    const displayTitle =
      customTitle || (reportView.kind === 'custom' ? result.title : meta?.title || result.title);
    return (
      <>
        <div className="row">
          <button type="button" className="b" onClick={() => void exportCurrent('csv')}>
            Export CSV
          </button>
          <button type="button" className="b ol" onClick={() => void exportCurrent('pdf')}>
            Export PDF
          </button>
          <button
            type="button"
            className="b ol"
            onClick={() => {
              setCustomTitle('');
              setReportView({ kind: 'list' });
            }}
          >
            ← All Reports
          </button>
        </div>
        <div className="cd" style={{ minHeight: 0, marginBottom: 12 }}>
          <div className="row" style={{ margin: 0 }}>
            <b>Period</b>
            <select
              className="in"
              style={{ width: 140 }}
              value={period}
              onChange={(e) => setPeriod(e.target.value)}
            >
              <option>This Month</option>
              <option>Last Month</option>
              <option>This Year</option>
            </select>
            {reportView.key === 'folio_ledger' ? (
              <select
                className="in"
                style={{ width: 200 }}
                value={folioId}
                onChange={(e) => setFolioId(Number(e.target.value))}
              >
                {contacts.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.type})
                  </option>
                ))}
              </select>
            ) : null}
          </div>
        </div>
        <div className="cd" style={{ minHeight: 0 }}>
          <h2 className="sc" style={{ color: 'var(--tx)', fontSize: 22 }}>
            {biz?.name} – {displayTitle}
          </h2>
          <p className="mu">Drag a column header and drop it here to group by that column</p>
          <DataTable
            headers={result.columns.map((c) =>
              /amount|total|gross|net|tax|super|debit|credit|balance|quote|revenue|price|cost|profit/i.test(
                c
              )
                ? `>${c}`
                : c
            )}
            rows={result.rows.map((r, i) => ({
              key: i,
              cells: r.cells,
            }))}
          />
        </div>
      </>
    );
  }

  if (reportView.kind === 'builder') {
    const setDataset = (ds: ReportDataset) => {
      setBuilder({
        ...builder,
        dataset: ds,
        columns: [...DATASET_COLUMNS[ds]],
        filters: builder.filters?.length ? builder.filters : [{ column: '', op: 'contains', value: '' }],
        sortColumn: '',
      });
    };

    const toggleColumn = (col: string, on: boolean) => {
      setBuilder((b) => ({
        ...b,
        columns: on
          ? [...b.columns, col]
          : b.columns.filter((c) => c !== col),
      }));
    };

    const runPreview = async () => {
      const def: CustomDef = {
        dataset: builder.dataset,
        columns: builder.columns.length ? builder.columns : datasetCols,
        filters: builder.filters?.filter((f) => f.column && f.value !== ''),
        sortColumn: builder.sortColumn || undefined,
      };
      const r = await window.api.reports.runCustom(def, activeBusinessId);
      setResult(r);
      setCustomTitle(builderName.trim() || builder.dataset);
      setReportView({ kind: 'custom', customDef: def });
    };

    const saveCustom = async () => {
      if (!builderName.trim()) {
        showToast('Type a name for this report');
        return;
      }
      const def: CustomDef = {
        dataset: builder.dataset,
        columns: builder.columns.length ? builder.columns : datasetCols,
        filters: builder.filters?.filter((f) => f.column && f.value !== ''),
        sortColumn: builder.sortColumn || undefined,
      };
      const res = await window.api.reports.saveCustom(builderName.trim(), def);
      if (!res.ok) {
        showToast('Could not save');
        return;
      }
      showToast('Custom report saved');
      setTab('rp0', 'Custom');
      loadSaved();
      setReportView({ kind: 'list' });
    };

    return (
      <>
        <div className="row">
          <button
            type="button"
            className="b ol"
            onClick={() => setReportView({ kind: 'list' })}
          >
            ← All Reports
          </button>
        </div>
        <div className="cd">
          <h2 className="sc">New custom report</h2>
          <FieldRow label="Report name">
            <input
              className="in"
              value={builderName}
              onChange={(e) => setBuilderName(e.target.value)}
              placeholder="My report"
            />
          </FieldRow>
          <FieldRow label="Data set">
            <select
              className="in"
              value={builder.dataset}
              onChange={(e) => setDataset(e.target.value as ReportDataset)}
            >
              {(Object.keys(DATASET_COLUMNS) as ReportDataset[]).map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          </FieldRow>
          <b>Columns</b>
          <div className="cl" style={{ gridTemplateColumns: 'repeat(3, 1fr)', marginBottom: 12 }}>
            {datasetCols.map((col) => (
              <label key={col}>
                <input
                  type="checkbox"
                  checked={builder.columns.includes(col)}
                  onChange={(e) => toggleColumn(col, e.target.checked)}
                />{' '}
                {col}
              </label>
            ))}
          </div>
          <b>Filters</b>
          {(builder.filters || []).map((f, i) => (
            <div className="row" key={i} style={{ marginBottom: 6 }}>
              <select
                className="in"
                style={{ width: 140 }}
                value={f.column}
                onChange={(e) => {
                  const filters = [...(builder.filters || [])];
                  filters[i] = { ...filters[i], column: e.target.value };
                  setBuilder({ ...builder, filters });
                }}
              >
                <option value="">Column…</option>
                {datasetCols.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
              <select
                className="in"
                style={{ width: 120 }}
                value={f.op}
                onChange={(e) => {
                  const filters = [...(builder.filters || [])];
                  filters[i] = {
                    ...filters[i],
                    op: e.target.value as 'is' | 'contains' | 'gt' | 'lt',
                  };
                  setBuilder({ ...builder, filters });
                }}
              >
                {FILTER_OPS.map((op) => (
                  <option key={op} value={op}>
                    {op}
                  </option>
                ))}
              </select>
              <input
                className="in"
                style={{ flex: 1 }}
                value={f.value}
                onChange={(e) => {
                  const filters = [...(builder.filters || [])];
                  filters[i] = { ...filters[i], value: e.target.value };
                  setBuilder({ ...builder, filters });
                }}
                placeholder="Value"
              />
              <button
                type="button"
                className="b ol"
                onClick={() => {
                  const filters = [...(builder.filters || [])];
                  filters.splice(i, 1);
                  setBuilder({ ...builder, filters });
                }}
              >
                ×
              </button>
            </div>
          ))}
          <button
            type="button"
            className="b ol"
            onClick={() =>
              setBuilder({
                ...builder,
                filters: [
                  ...(builder.filters || []),
                  { column: '', op: 'contains', value: '' },
                ],
              })
            }
          >
            + Add filter
          </button>
          <FieldRow label="Sort by">
            <select
              className="in"
              value={builder.sortColumn || ''}
              onChange={(e) => setBuilder({ ...builder, sortColumn: e.target.value })}
            >
              <option value="">None</option>
              {datasetCols.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </FieldRow>
          <div className="row" style={{ marginTop: 16 }}>
            <button type="button" className="b ol" onClick={() => void runPreview()}>
              Run
            </button>
            <button type="button" className="b bl" onClick={() => void saveCustom()}>
              Save
            </button>
          </div>
        </div>
      </>
    );
  }

  const group = (g: 'o' | 'f' | 'b') =>
    STANDARD.filter((r) => r.group === g).map((r) => (
      <div key={r.key} style={{ padding: '10px 8px', borderBottom: '1px solid var(--ln)' }}>
        <a
          className="lk"
          onClick={() => setReportView({ kind: 'standard', key: r.key })}
        >
          {r.title}
        </a>
      </div>
    ));

  return (
    <>
      <h1 className="ti">All Reports</h1>
      <Tabs
        items={['Standard', 'Custom']}
        active={listTab}
        onChange={(v) => setTab('rp0', v)}
      />
      {listTab === 'Custom' ? (
        <div>
          {savedReports.length === 0 ? (
            <p className="mu">No custom reports yet.</p>
          ) : (
            <div className="cd" style={{ padding: 0, marginBottom: 12 }}>
              {savedReports.map((s) => (
                <div
                  key={s.id}
                  style={{ padding: '10px 8px', borderBottom: '1px solid var(--ln)' }}
                >
                  <a
                    className="lk"
                    onClick={() => {
                      try {
                        const def = JSON.parse(s.definition_json) as CustomDef;
                        setCustomTitle(s.name);
                        setReportView({ kind: 'custom', customDef: def });
                      } catch {
                        showToast('Could not open saved report');
                      }
                    }}
                  >
                    {s.name}
                  </a>
                </div>
              ))}
            </div>
          )}
          <button
            type="button"
            className="b pl"
            onClick={() => setReportView({ kind: 'builder' })}
          >
            + New custom report
          </button>
        </div>
      ) : (
        <div
          className="g4"
          style={{
            gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))',
            alignItems: 'start',
          }}
        >
          <div className="cd" style={{ padding: 0 }}>
            <div style={{ padding: 10, background: 'var(--hv)' }}>Job and People Reports</div>
            {group('o')}
          </div>
          <div>
            <div className="cd" style={{ padding: 0, marginBottom: 12 }}>
              <div style={{ padding: 10, background: 'var(--hv)' }}>Financial Reports</div>
              {group('f')}
            </div>
            <div className="cd" style={{ padding: 0 }}>
              <div style={{ padding: 10, background: 'var(--hv)' }}>Business Reports</div>
              {group('b')}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
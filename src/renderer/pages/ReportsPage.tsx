import React, { useEffect, useMemo, useRef, useState } from 'react';
import { DEFAULT_PAGE_SIZE, TABLE_PAGE_SIZE } from '../../shared/paging';
import { AsyncSelect } from '../components/AsyncSelect';
import { DataTable } from '../components/DataTable';
import { TablePager } from '../components/TablePager';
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
  groupByColumn?: string;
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

function escapeHtml(value: string | number) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safePdfFileName(businessName: string, reportTitle: string) {
  const safe = (value: string) => value.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_');
  return `${safe(businessName)}_${safe(reportTitle)}.pdf`;
}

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
    nextCursor?: string | null;
    totals?: Record<string, number | string>;
    totalRowCount?: number;
  } | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(TABLE_PAGE_SIZE);
  const [reportTotal, setReportTotal] = useState(0);
  const [loadingPage, setLoadingPage] = useState(false);
  const loadSeq = useRef(0);
  const pageFilterKey = useRef('');
  const [folioId, setFolioId] = useState(0);
  const [folioLabel, setFolioLabel] = useState('');
  const [period, setPeriod] = useState('This Month');
  const [groupByColumn, setGroupByColumn] = useState<string | null>(null);
  const [dragCol, setDragCol] = useState<string | null>(null);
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

  const filterKey = [
    reportView.kind,
    reportView.key || '',
    activeBusinessId,
    folioId,
    period,
    pageSize,
    groupByColumn || '',
    reportView.kind === 'custom' ? JSON.stringify(reportView.customDef || {}) : '',
  ].join('|');

  useEffect(() => {
    if (reportView.kind === 'builder') {
      setBuilder(reportView.customDef ? (reportView.customDef as CustomDef) : emptyBuilder());
      setBuilderName('');
      setResult(null);
      setReportTotal(0);
      return;
    }
    if (pageFilterKey.current !== filterKey) {
      pageFilterKey.current = filterKey;
      if (page !== 1) {
        setPage(1);
        return;
      }
    }
    if (reportView.kind !== 'custom' && (reportView.kind !== 'standard' || !reportView.key)) {
      setResult(null);
      setReportTotal(0);
      return;
    }

    const seq = ++loadSeq.current;
    setLoadingPage(true);
    void (async () => {
      try {
        if (reportView.kind === 'custom' && reportView.customDef) {
          const full = await window.api.reports.runCustom(reportView.customDef, activeBusinessId);
          if (seq !== loadSeq.current) return;
          const total = full.rows.length;
          const pageCount = Math.max(1, Math.ceil(total / pageSize) || 1);
          const safePage = Math.min(page, pageCount);
          const start = (safePage - 1) * pageSize;
          setReportTotal(total);
          setResult({ ...full, rows: full.rows.slice(start, start + pageSize) });
          return;
        }

        const key = reportView.key;
        if (!key) return;
        const filters: Record<string, unknown> = { period, limit: pageSize };
        if (key === 'folio_ledger' && folioId) filters.contactId = folioId;

        let cursor: string | null = null;
        let pageResult = await window.api.reports.run(key, activeBusinessId, filters);
        if (seq !== loadSeq.current) return;
        const serverPaged =
          Boolean(pageResult.nextCursor) ||
          (pageResult.totalRowCount != null && pageResult.totalRowCount > pageResult.rows.length);

        if (!serverPaged) {
          const total = pageResult.totalRowCount ?? pageResult.rows.length;
          const pageCount = Math.max(1, Math.ceil(total / pageSize) || 1);
          const safePage = Math.min(page, pageCount);
          const start = (safePage - 1) * pageSize;
          setReportTotal(total);
          setResult({
            ...pageResult,
            rows: pageResult.rows.slice(start, start + pageSize),
          });
          return;
        }

        for (let n = 2; n <= page; n++) {
          if (!pageResult.nextCursor) break;
          cursor = pageResult.nextCursor;
          pageResult = await window.api.reports.run(key, activeBusinessId, { ...filters, cursor });
          if (seq !== loadSeq.current) return;
        }
        setReportTotal(pageResult.totalRowCount ?? pageResult.rows.length);
        setResult(pageResult);
      } finally {
        if (seq === loadSeq.current) setLoadingPage(false);
      }
    })();
  }, [reportView, activeBusinessId, folioId, period, page, pageSize, filterKey]);

  const exportCurrent = async (kind: 'csv' | 'pdf' = 'csv') => {
    if (!result) return;
    const title = customTitle || STANDARD.find((s) => s.key === reportView.key)?.title || result.title;
    if (kind === 'csv') {
      if (reportView.kind === 'standard' && reportView.key && window.api.reports.exportCsv) {
        const filters: Record<string, unknown> = { period };
        if (reportView.key === 'folio_ledger' && folioId) filters.contactId = folioId;
        const csv = await window.api.reports.exportCsv(reportView.key, activeBusinessId, filters);
        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `${biz?.name || 'Report'}_${title}.csv`.replace(/\s+/g, '_');
        a.click();
        URL.revokeObjectURL(a.href);
      } else {
        const full =
          reportView.kind === 'custom' && reportView.customDef
            ? await window.api.reports.runCustom(reportView.customDef, activeBusinessId)
            : result;
        downloadReportCsv(`${biz?.name || 'Report'}_${title}`, full.columns, full.rows);
      }
      showToast('CSV downloaded');
      return;
    }
    const headers = result.columns.map((c) => c.replace(/^>/, ''));
    let rows = [...result.rows];
    try {
      if (reportView.kind === 'custom' && reportView.customDef) {
        const full = await window.api.reports.runCustom(reportView.customDef, activeBusinessId);
        rows = full.rows;
      } else if (reportView.kind === 'standard' && reportView.key) {
        const filters: Record<string, unknown> = { period };
        if (reportView.key === 'folio_ledger' && folioId) filters.contactId = folioId;
        const first = await window.api.reports.run(reportView.key, activeBusinessId, filters);
        rows = [...first.rows];
        let cursor = first.nextCursor || null;
        for (let i = 0; cursor && i < 100000; i++) {
          const next = await window.api.reports.run(reportView.key, activeBusinessId, {
            ...filters,
            cursor,
          });
          rows.push(...next.rows);
          cursor = next.nextCursor || null;
        }
      }
      const businessName = biz?.name || '';
      const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title>
      <style>body{font-family:Segoe UI,sans-serif;padding:24px}table{border-collapse:collapse;width:100%}
      th,td{border:1px solid #ccc;padding:6px 8px;text-align:left;font-size:12px}th{background:#f3f3f3}</style></head>
      <body><h1>${escapeHtml(title)}</h1><p>${escapeHtml(businessName)}</p>
      <table><thead><tr>${headers.map((h) => `<th>${escapeHtml(h)}</th>`).join('')}</tr></thead>
      <tbody>${rows
        .map((r) => `<tr>${r.cells.map((c) => `<td>${escapeHtml(c ?? '')}</td>`).join('')}</tr>`)
        .join('')}</tbody></table></body></html>`;
      const res = await window.api.documents.savePdf(
        html,
        safePdfFileName(businessName || 'Report', title),
        { landscape: result.columns.length > 6 }
      );
      if (res.canceled) return;
      if (!res.ok) {
        showToast(res.error || 'Could not save PDF');
        return;
      }
      showToast('PDF saved');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not save PDF');
    }
  };

  const datasetCols = useMemo(() => DATASET_COLUMNS[builder.dataset], [builder.dataset]);

  const reportTableView =
    (reportView.kind === 'standard' && reportView.key && result) ||
    (reportView.kind === 'custom' && reportView.customDef && result);

  if (reportTableView && result) {
    const meta = STANDARD.find((s) => s.key === reportView.key);
    const displayTitle =
      customTitle || (reportView.kind === 'custom' ? result.title : meta?.title || result.title);
    const cols = result.columns.map((c) => c.replace(/^>/, ''));
    const moneyish = (c: string) =>
      /amount|total|gross|net|tax|super|debit|credit|balance|quote|revenue|price|cost|profit/i.test(
        c
      );
    const groupIdx = groupByColumn ? cols.indexOf(groupByColumn) : -1;

    type OutRow =
      | { kind: 'group'; key: string; label: string; count: number }
      | { kind: 'data'; key: string; cells: Array<string | number> };

    const displayRows: OutRow[] = [];
    if (groupIdx >= 0) {
      const buckets = new Map<string, Array<Array<string | number>>>();
      for (const r of result.rows) {
        const g = String(r.cells[groupIdx] ?? '–');
        if (!buckets.has(g)) buckets.set(g, []);
        buckets.get(g)!.push(r.cells);
      }
      const keys = [...buckets.keys()].sort((a, b) => a.localeCompare(b));
      for (const g of keys) {
        const items = buckets.get(g)!;
        displayRows.push({ kind: 'group', key: `g-${g}`, label: g, count: items.length });
        items.forEach((cells, i) =>
          displayRows.push({ kind: 'data', key: `d-${g}-${i}`, cells })
        );
      }
    } else {
      result.rows.forEach((r, i) =>
        displayRows.push({ kind: 'data', key: `r-${i}`, cells: r.cells })
      );
    }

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
              setGroupByColumn(null);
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
            <b>Group by</b>
            <select
              className="in"
              style={{ width: 180 }}
              value={groupByColumn || ''}
              onChange={(e) => setGroupByColumn(e.target.value || null)}
            >
              <option value="">None</option>
              {cols.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
            {groupByColumn ? (
              <button type="button" className="b ol" onClick={() => setGroupByColumn(null)}>
                Clear group
              </button>
            ) : null}
            {reportView.key === 'folio_ledger' ? (
              <div style={{ width: 220 }}>
                <AsyncSelect
                  value={folioId || null}
                  selectedLabel={folioLabel}
                  placeholder="Choose contact…"
                  loadPage={async ({ q, cursor }) => {
                    const page = await window.api.contacts.listPage(activeBusinessId, {
                      q: q || undefined,
                      limit: 50,
                      cursor,
                    });
                    return {
                      rows: page.rows.map((c) => ({
                        id: c.id,
                        label: `${c.name} (${c.type})`,
                      })),
                      nextCursor: page.nextCursor,
                    };
                  }}
                  onChange={(id, item) => {
                    setFolioId(id ? Number(id) : 0);
                    setFolioLabel(item?.label || '');
                  }}
                />
              </div>
            ) : null}
          </div>
        </div>
        <div className="cd" style={{ minHeight: 0 }}>
          <h2 className="sc" style={{ color: 'var(--tx)', fontSize: 22 }}>
            {biz?.name} – {displayTitle}
          </h2>
          <div
            className="em"
            style={{
              border: '1px dashed var(--bd, #ccc)',
              padding: 10,
              marginBottom: 12,
              background: dragCol ? 'rgba(59,125,196,0.08)' : undefined,
            }}
            onDragOver={(e) => {
              e.preventDefault();
            }}
            onDrop={(e) => {
              e.preventDefault();
              const col = e.dataTransfer.getData('text/plain') || dragCol;
              if (col && cols.includes(col)) setGroupByColumn(col);
              setDragCol(null);
            }}
          >
            {groupByColumn
              ? `Grouped by ${groupByColumn}. Drag another column header here to change.`
              : 'Drag a column header and drop it here to group by that column'}
          </div>
          <div className="tw">
            <table className="tb">
              <thead>
                <tr>
                  {cols.map((c) => (
                    <th
                      key={c}
                      className={moneyish(c) ? 'r' : undefined}
                      draggable
                      onDragStart={(e) => {
                        setDragCol(c);
                        e.dataTransfer.setData('text/plain', c);
                        e.dataTransfer.effectAllowed = 'copy';
                      }}
                      onDragEnd={() => setDragCol(null)}
                      style={{ cursor: 'grab' }}
                      title="Drag to the group box above"
                    >
                      {c}
                      {groupByColumn === c ? ' ★' : ''}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {displayRows.length === 0 ? (
                  <tr>
                    <td colSpan={cols.length} className="em">
                      Nothing to show here yet.
                    </td>
                  </tr>
                ) : (
                  displayRows.map((row) =>
                    row.kind === 'group' ? (
                      <tr key={row.key}>
                        <td
                          colSpan={cols.length}
                          style={{ fontWeight: 700, background: 'var(--sf, #f5f5f5)' }}
                        >
                          {groupByColumn}: {row.label}{' '}
                          <span className="mu">({row.count})</span>
                        </td>
                      </tr>
                    ) : (
                      <tr key={row.key}>
                        {row.cells.map((cell, ci) => (
                          <td key={ci} className={moneyish(cols[ci] || '') ? 'r' : undefined}>
                            {cell}
                          </td>
                        ))}
                      </tr>
                    )
                  )
                )}
              </tbody>
            </table>
          </div>
          {reportTotal > 0 || result.totals?.amount != null ? (
            <p className="mu" style={{ marginTop: 8 }}>
              {reportTotal > 0 ? `${reportTotal} rows` : null}
              {result.totals?.amount != null ? ` · Total ${String(result.totals.amount)}` : null}
            </p>
          ) : null}
          <div className="row" style={{ marginTop: 8, alignItems: 'center' }}>
            <label className="mu">
              Rows{' '}
              <select
                className="in"
                style={{ width: 80 }}
                value={pageSize}
                onChange={(e) => setPageSize(Number(e.target.value))}
              >
                <option value={TABLE_PAGE_SIZE}>{TABLE_PAGE_SIZE}</option>
                <option value={DEFAULT_PAGE_SIZE}>{DEFAULT_PAGE_SIZE}</option>
              </select>
            </label>
          </div>
          <TablePager
            page={page}
            pageSize={pageSize}
            total={reportTotal}
            disabled={loadingPage}
            onChange={setPage}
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
        groupByColumn: builder.groupByColumn || undefined,
      };
      const r = await window.api.reports.runCustom(def, activeBusinessId);
      setResult(r);
      setCustomTitle(builderName.trim() || builder.dataset);
      setGroupByColumn(builder.groupByColumn || null);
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
        groupByColumn: builder.groupByColumn || undefined,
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
          <FieldRow label="Group by">
            <select
              className="in"
              value={builder.groupByColumn || ''}
              onChange={(e) =>
                setBuilder({ ...builder, groupByColumn: e.target.value || undefined })
              }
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
            <button
              type="button"
              className="b ol"
              onClick={async () => {
                await runPreview();
                if (builder.groupByColumn) setGroupByColumn(builder.groupByColumn);
              }}
            >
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
                        setGroupByColumn(def.groupByColumn || null);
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
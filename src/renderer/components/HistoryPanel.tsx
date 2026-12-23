import React, { useEffect, useMemo, useState } from 'react';
import { formatDateAU } from '../../shared/calc';
import { JOB_STATUSES } from '../../shared/constants';
import { HistoryType } from '../../shared/history';
import { TABLE_PAGE_SIZE } from '../../shared/paging';
import { Property } from '../../shared/types';
import { makeContactLoadPage } from '../utils/asyncPickers';
import { AsyncSelect } from './AsyncSelect';
import { DataTable } from './DataTable';
import { TablePager } from './TablePager';
import { FieldRow } from './UI';

const INSPECTION_STATUSES = ['To Do', 'In Progress', 'Pending', 'Complete', 'Cancelled'];

export function HistoryPanel({
  businessId,
  title,
  lockedPropertyId,
  lockedContactId,
  properties: propertiesProp,
  showToast,
}: {
  businessId: number;
  title: string;
  lockedPropertyId?: number;
  lockedContactId?: number;
  properties?: Property[];
  showToast: (msg: string) => void;
}) {
  const [loadedProperties, setLoadedProperties] = useState<Property[]>(propertiesProp || []);
  const properties = propertiesProp || loadedProperties;
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [personId, setPersonId] = useState<number | null>(null);
  const [personLabel, setPersonLabel] = useState('');
  const [propertyId, setPropertyId] = useState(lockedPropertyId || 0);
  const [type, setType] = useState<HistoryType>('all');
  const [status, setStatus] = useState('all');
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [rows, setRows] = useState<
    Array<{
      kind: 'job' | 'inspection';
      no: number;
      date: string;
      summary: string;
      property_address: string;
      person_name: string;
      status_label: string;
    }>
  >([]);

  const loadPeople = useMemo(
    () => makeContactLoadPage(businessId, { types: ['Employee', 'Contractor'] }),
    [businessId]
  );

  const filters = {
    from: from || undefined,
    to: to || undefined,
    personId: personId || undefined,
    propertyId: lockedPropertyId || propertyId || undefined,
    contactId: lockedContactId || undefined,
    type,
    status,
  };

  useEffect(() => {
    if (propertiesProp || lockedPropertyId) return;
    void window.api.properties.list(businessId).then(setLoadedProperties);
  }, [businessId, propertiesProp, lockedPropertyId]);

  useEffect(() => {
    setPage(1);
  }, [from, to, personId, propertyId, type, status, lockedPropertyId, lockedContactId]);

  useEffect(() => {
    void window.api.reports
      .history(businessId, { ...filters, page, limit: TABLE_PAGE_SIZE })
      .then((res) => {
        setRows(res.rows);
        setTotal(res.total);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [businessId, from, to, personId, propertyId, type, status, page, lockedPropertyId, lockedContactId]);

  const downloadCsv = async () => {
    const csv = await window.api.reports.historyCsv(businessId, filters);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${title.replace(/[^\w\-]+/g, '_')}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const downloadPdf = async () => {
    const html = await window.api.reports.historyHtml(businessId, filters, title);
    const res = await window.api.documents.savePdf(html, `${title.replace(/[^\w\-]+/g, '_')}.pdf`);
    if (!res.ok && !res.canceled) showToast(res.error || 'Could not save PDF');
  };

  const statusOptions =
    type === 'job'
      ? JOB_STATUSES.map((label, index) => ({ value: String(index), label }))
      : type === 'inspection'
        ? INSPECTION_STATUSES.map((label, index) => ({ value: String(index), label }))
        : [
            { value: 'open', label: 'Open' },
            { value: 'closed', label: 'Closed' },
          ];

  return (
    <>
      <div className="sh">
        <h3 style={{ fontSize: 16 }}>{title}</h3>
      </div>
      <div className="row">
        <FieldRow label="From">
          <input className="in" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </FieldRow>
        <FieldRow label="To">
          <input className="in" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </FieldRow>
        <FieldRow label="Person">
          <AsyncSelect
            value={personId}
            label={personLabel}
            placeholder="Anyone"
            loadPage={loadPeople}
            onChange={(id, item) => {
              setPersonId(id != null ? Number(id) : null);
              setPersonLabel(item?.label || '');
            }}
          />
        </FieldRow>
        {lockedPropertyId ? null : (
          <FieldRow label="Property">
            <select
              className="in"
              value={propertyId || ''}
              onChange={(e) => setPropertyId(Number(e.target.value))}
            >
              <option value="">All properties</option>
              {properties.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.address}
                </option>
              ))}
            </select>
          </FieldRow>
        )}
        <FieldRow label="Type">
          <select
            className="in"
            value={type}
            onChange={(e) => {
              setType(e.target.value as HistoryType);
              setStatus('all');
            }}
          >
            <option value="all">All</option>
            <option value="job">Jobs</option>
            <option value="inspection">Inspections</option>
          </select>
        </FieldRow>
        <FieldRow label="Status">
          <select className="in" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="all">All</option>
            {statusOptions.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </FieldRow>
      </div>
      <div className="row">
        <span className="mu">{total} matching</span>
        <span className="sp" />
        <button type="button" className="b ol" onClick={() => void downloadCsv()}>
          CSV
        </button>
        <button type="button" className="b ol" onClick={() => void downloadPdf()}>
          PDF
        </button>
      </div>
      {rows.length ? (
        <DataTable
          headers={['Type', 'No', 'Date', 'Summary', 'Property', 'Person', 'Status']}
          rows={rows.map((row) => ({
            key: `${row.kind}-${row.no}`,
            cells: [
              row.kind === 'job' ? 'Job' : 'Inspection',
              row.no,
              formatDateAU(row.date),
              row.summary,
              row.property_address || '–',
              row.person_name,
              row.status_label,
            ],
          }))}
        />
      ) : (
        <p className="mu">No matching jobs or inspections.</p>
      )}
      <TablePager page={page} pageSize={TABLE_PAGE_SIZE} total={total} onChange={setPage} />
    </>
  );
}

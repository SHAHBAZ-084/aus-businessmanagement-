import React, { useEffect, useState } from 'react';
import { addDaysISO, formatDateAU, getTodayISO } from '../../shared/calc';
import { weekStartMonday } from '../../shared/history';
import { DataTable } from './DataTable';

type WorkloadRow = {
  no: number;
  date: string;
  summary: string;
  property_address: string;
  person_name: string;
  status_label: string;
};

export function WorkloadView({
  businessId,
  refreshTick,
}: {
  businessId: number;
  refreshTick: number;
}) {
  const [weekStart, setWeekStart] = useState(weekStartMonday(getTodayISO()));
  const [data, setData] = useState<{
    week_start: string;
    week_end: string;
    people: Array<{
      person_id: number;
      person_name: string;
      jobs: number;
      inspections: number;
      total: number;
    }>;
    unassigned: number;
    overdue: number;
    unassigned_rows: WorkloadRow[];
    overdue_rows: WorkloadRow[];
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [retryTick, setRetryTick] = useState(0);

  useEffect(() => {
    let live = true;
    const load = async () => {
      try {
        const next = await window.api.reports.workload(businessId, weekStart);
        if (!live) return;
        setError(null);
        setData(next);
      } catch (err) {
        if (!live) return;
        setError(err instanceof Error ? err.message : String(err));
      }
    };
    void load();
    return () => {
      live = false;
    };
  }, [businessId, weekStart, refreshTick, retryTick]);

  if (error) {
    return (
      <div className="em">
        Could not load workload. Close and reopen the app.
        <div style={{ marginTop: 12 }}>
          <button
            type="button"
            className="b ol"
            onClick={() => {
              setError(null);
              setRetryTick((n) => n + 1);
            }}
          >
            Retry
          </button>
        </div>
        <small>{error}</small>
      </div>
    );
  }

  if (!data) return <div className="em">Loading…</div>;

  const jobRows = (rows: WorkloadRow[]) =>
    rows.map((row) => ({
      key: row.no,
      cells: [
        row.no,
        row.summary,
        row.property_address || '–',
        row.person_name,
        formatDateAU(row.date),
        row.status_label,
      ],
    }));

  return (
    <>
      <div className="row">
        <button
          type="button"
          className="b ol"
          onClick={() => setWeekStart(addDaysISO(data.week_start, -7))}
        >
          ‹
        </button>
        <b>
          {formatDateAU(data.week_start)} – {formatDateAU(data.week_end)}
        </b>
        <button
          type="button"
          className="b ol"
          onClick={() => setWeekStart(addDaysISO(data.week_start, 7))}
        >
          ›
        </button>
        <button
          type="button"
          className="b ol"
          onClick={() => setWeekStart(weekStartMonday(getTodayISO()))}
        >
          This week
        </button>
      </div>
      <div className="row">
        <span>
          <b>{data.unassigned}</b> unassigned
        </span>
        <span>
          <b>{data.overdue}</b> overdue
        </span>
      </div>
      <h2 className="sc">Workload per person this week</h2>
      {data.people.length ? (
        <DataTable
          headers={['Person', 'Jobs', 'Inspections', 'Total']}
          rows={data.people.map((person) => ({
            key: person.person_id,
            cells: [person.person_name, person.jobs, person.inspections, person.total],
          }))}
        />
      ) : (
        <p className="mu">No assigned jobs or inspections this week.</p>
      )}
      <h2 className="sc">Unassigned</h2>
      {data.unassigned_rows.length ? (
        <DataTable
          headers={['Job #', 'Summary', 'Property', 'Assigned', 'Due', 'Status']}
          rows={jobRows(data.unassigned_rows)}
        />
      ) : (
        <p className="mu">No unassigned jobs.</p>
      )}
      <h2 className="sc">Overdue</h2>
      {data.overdue_rows.length ? (
        <DataTable
          headers={['Job #', 'Summary', 'Property', 'Assigned', 'Due', 'Status']}
          rows={jobRows(data.overdue_rows)}
        />
      ) : (
        <p className="mu">No overdue jobs.</p>
      )}
    </>
  );
}

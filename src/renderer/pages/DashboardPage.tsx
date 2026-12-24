import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { formatDateTimeAU, formatMoney } from '../../shared/calc';
import { BackupStatus } from '../../shared/types';
import { BarChart, DonutChart, Modal, Pill, SparkLine } from '../components/UI';
import { useAppStore } from '../store/useAppStore';

interface DashData {
  tiles: {
    active_jobs: number;
    invoices_due_cents: number;
    bills_due_cents: number;
    bills_overdue: number;
    payroll_due_cents: number;
    on_leave_today: number;
  };
  jobs_to_move: { to_approve: number; to_assign: number; to_invoice: number };
  arrears: { pct: number; overdue_count: number; points: number[] };
  expiring_docs: { count: number; buckets: number[] };
  backup: BackupStatus;
  active_jobs_breakdown: number[];
  jobs_finished?: number;
  jobs_closed?: number;
  jobs_on_hold?: number;
  jobs_cancelled?: number;
  jobs_unassigned?: number;
  jobs_overdue?: number;
  revenue_bars: Array<{ label: string; amount_cents: number }>;
  tasks_breakdown: { overdue: number; due_today: number };
  inspections_breakdown?: { overdue: number; due_today: number; due_week: number };
}

function TileValue({ value, color }: { value: string; color: string }) {
  const ref = useRef<HTMLElement>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;

    const fit = () => {
      el.style.fontSize = '26px';
      if (el.scrollWidth > el.clientWidth) {
        const next = Math.max(16, (26 * el.clientWidth) / el.scrollWidth);
        el.style.fontSize = `${next}px`;
      }
    };

    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(el.parentElement || el);
    return () => observer.disconnect();
  }, [value]);

  return (
    <b ref={ref} style={{ color }}>
      {value}
    </b>
  );
}

const DASHBOARD_ITEMS: Array<{ id: string; label: string }> = [
  { id: 'tile_active_jobs', label: 'Active jobs (tile)' },
  { id: 'tile_invoices_due', label: 'Invoices due (tile)' },
  { id: 'tile_bills_due', label: 'Bills due (tile)' },
  { id: 'tile_bills_overdue', label: 'Bills overdue (tile)' },
  { id: 'tile_payroll_due', label: 'Payroll due (tile)' },
  { id: 'tile_on_leave', label: 'On leave today (tile)' },
  { id: 'card_jobs_to_move', label: 'Jobs to move on' },
  { id: 'card_arrears', label: 'Unpaid invoices – overdue' },
  { id: 'card_expiring_docs', label: 'Expiring documents' },
  { id: 'card_backup', label: 'Backup' },
  { id: 'card_active_jobs', label: 'Active Jobs (chart)' },
  { id: 'card_revenue', label: 'Revenue by month' },
  { id: 'card_tasks', label: 'Tasks (chart)' },
  { id: 'card_inspections', label: 'Inspections' },
];

export function DashboardPage() {
  const activeBusinessId = useAppStore((s) => s.activeBusinessId);
  const businesses = useAppStore((s) => s.businesses);
  const settings = useAppStore((s) => s.settings);
  const refresh = useAppStore((s) => s.refresh);
  const refreshTick = useAppStore((s) => s.refreshTick);
  const navigate = useAppStore((s) => s.navigate);
  const setAccSub = useAppStore((s) => s.setAccSub);
  const setTab = useAppStore((s) => s.setTab);
  const setTaskView = useAppStore((s) => s.setTaskView);
  const setTaskDueFilter = useAppStore((s) => s.setTaskDueFilter);
  const setAdmSub = useAppStore((s) => s.setAdmSub);
  const showToast = useAppStore((s) => s.showToast);
  const biz = businesses.find((b) => b.id === activeBusinessId);
  const [data, setData] = useState<DashData | null>(null);
  const [editOpen, setEditOpen] = useState(false);
  const [editHidden, setEditHidden] = useState<string[]>([]);

  const hidden = useMemo(
    () => new Set(settings?.dashboard_hidden_cards || []),
    [settings?.dashboard_hidden_cards]
  );

  const isHidden = (id: string) => hidden.has(id);

  useEffect(() => {
    void window.api.reports.dashboard(activeBusinessId).then(setData);
  }, [activeBusinessId, refreshTick]);

  const openEdit = () => {
    setEditHidden([...(settings?.dashboard_hidden_cards || [])]);
    setEditOpen(true);
  };

  const saveEdit = async () => {
    await window.api.settings.save({ dashboard_hidden_cards: editHidden });
    await refresh();
    setEditOpen(false);
    showToast('Dashboard layout saved');
  };

  const toggleEditItem = (id: string, visible: boolean) => {
    setEditHidden((prev) => {
      const set = new Set(prev);
      if (visible) set.delete(id);
      else set.add(id);
      return [...set];
    });
  };

  if (!data) return <div className="em">Loading…</div>;

  const js = data.active_jobs_breakdown;
  const tiles: Array<[string, string, () => void, string, boolean, string]> = [
    [
      String(data.tiles.active_jobs),
      'active jobs',
      () => navigate('job'),
      '#3b7dc4',
      false,
      'tile_active_jobs',
    ],
    [
      formatMoney(data.tiles.invoices_due_cents),
      'invoices due',
      () => setAccSub('inv'),
      '#e8870a',
      true,
      'tile_invoices_due',
    ],
    [
      formatMoney(data.tiles.bills_due_cents),
      'bills due',
      () => setAccSub('bl'),
      '#e8870a',
      false,
      'tile_bills_due',
    ],
    [
      String(data.tiles.bills_overdue),
      'bills overdue',
      () => setAccSub('bl'),
      '#d94f5c',
      false,
      'tile_bills_overdue',
    ],
    [
      formatMoney(data.tiles.payroll_due_cents),
      'payroll due',
      () => setAccSub('pay'),
      '#2e9e5b',
      false,
      'tile_payroll_due',
    ],
    [
      String(data.tiles.on_leave_today),
      'on leave today',
      () => {
        setTab('con', 'Employees');
        navigate('con');
      },
      '#7e57c2',
      false,
      'tile_on_leave',
    ],
  ];

  const revVals = data.revenue_bars.map((r) => Math.round(r.amount_cents / 100000) || 0);
  const revLabels = data.revenue_bars.map((r) => r.label);

  return (
    <>
      <div className="row">
        <h1 className="ti" style={{ margin: 0 }}>
          {biz?.name}
        </h1>
        <span className="sp" />
        <button type="button" className="b pl" onClick={openEdit}>
          Edit Dashboard
        </button>
      </div>

      <div className="g6">
        {tiles
          .filter((t) => !isHidden(t[5]))
          .map((t, i) => (
            <button key={t[5]} type="button" className={`tl ${t[4] ? 'pc' : ''}`} onClick={t[2]}>
              <TileValue value={t[0]} color={t[3]} />
              {t[1]}
            </button>
          ))}
      </div>

      <div className="g4">
        {!isHidden('card_jobs_to_move') ? (
          <div className="cd ck" onClick={() => navigate('job')}>
            <div className="ch">
              Jobs to move on<span className="hp">?</span>
            </div>
            <p>
              <span className="bg" style={{ color: '#3b7dc4' }}>
                {data.jobs_to_move.to_approve}
              </span>{' '}
              <span className="mu">to approve</span>
            </p>
            <p>
              <span className="bg" style={{ color: '#7e57c2' }}>
                {data.jobs_to_move.to_assign}
              </span>{' '}
              <span className="mu">to assign</span>
            </p>
            <p>
              <span className="bg" style={{ color: '#2e9e5b' }}>
                {data.jobs_to_move.to_invoice}
              </span>{' '}
              <span className="mu">to invoice</span>
            </p>
          </div>
        ) : null}

        {!isHidden('card_arrears') ? (
          <div className="cd ck" onClick={() => setAccSub('inv')}>
            <div className="ch">
              Unpaid invoices – overdue<span className="hp">?</span>
            </div>
            <span className={`bg ${data.arrears.overdue_count ? 'rt' : 'gn'}`}>
              {data.arrears.pct}%
            </span>{' '}
            <span className="mu">
              arrears rate
              <br />
              {data.arrears.overdue_count} invoice(s) overdue
            </span>
            <SparkLine points={data.arrears.points} />
          </div>
        ) : null}

        {!isHidden('card_expiring_docs') ? (
          <div
            className="cd ck"
            onClick={() => {
              setTab('con', 'Employees');
              navigate('con');
            }}
          >
            <div className="ch">
              Expiring documents<span className="hp">?</span>
            </div>
            <span className={`bg ${data.expiring_docs.count ? 'rt' : 'gn'}`}>
              {data.expiring_docs.count}
            </span>{' '}
            <span className="mu">expiring</span>
            <BarChart
              values={data.expiring_docs.buckets}
              labels={['0-30 days', '31-60', '61-90']}
            />
          </div>
        ) : null}

        {!isHidden('card_backup') ? (
          <div
            className="cd ck"
            onClick={() => {
              setAdmSub('bu');
              navigate('adm');
            }}
          >
            <div className="ch">
              Backup<span className="hp">?</span>
            </div>
            <p style={{ textAlign: 'center', marginTop: 18 }}>
              <Pill label={data.backup.status} colour={data.backup.colour} />
              <br />
              <br />
              <span className="mu">
                Last backup {data.backup.lastAt ? formatDateTimeAU(data.backup.lastAt) : '–'}
                <br />
                Next: {data.backup.nextText}
              </span>
            </p>
          </div>
        ) : null}
      </div>

      <div className="g4">
        {!isHidden('card_active_jobs') ? (
          <div className="cd ck" onClick={() => navigate('job')}>
            <div className="ch">
              Active Jobs<span className="hp">?</span>
            </div>
            <div className="row" style={{ flexWrap: 'nowrap' }}>
              <DonutChart
                values={js}
                colours={['#e8870a', '#3b7dc4', '#1f9aa8', '#7e57c2']}
                centerText={js.reduce((a, b) => a + b, 0)}
              />
              <div className="lgd">
                {['reported', 'quoted', 'approved', 'assigned'].map((l, i) => (
                  <div key={l}>
                    <i style={{ background: ['#e8870a', '#3b7dc4', '#1f9aa8', '#7e57c2'][i] }} />
                    <b>{js[i]}</b> {l}
                  </div>
                ))}
                <div>
                  <b>{data.jobs_unassigned || 0}</b> unassigned
                </div>
                <div>
                  <b>{data.jobs_overdue || 0}</b> overdue
                </div>
              </div>
            </div>
          </div>
        ) : null}

        {!isHidden('card_revenue') ? (
          <div className="cd" style={{ gridColumn: 'span 2' }}>
            <div className="ch">
              Revenue by month ($1,000s)<span className="hp">?</span>
            </div>
            <BarChart values={revVals} labels={revLabels} colour="#2e9e5b" />
          </div>
        ) : null}

        {!isHidden('card_inspections') ? (
          <div className="cd">
            <div className="ch">
              Inspections<span className="hp">?</span>
            </div>
            {(
              [
                ['overdue', data.inspections_breakdown?.overdue || 0, 'overdue', '#d94f5c'],
                ['today', data.inspections_breakdown?.due_today || 0, 'due today', '#e8870a'],
                ['week', data.inspections_breakdown?.due_week || 0, 'due in 7 days', '#3b7dc4'],
              ] as const
            ).map(([due, count, label, colour]) => (
              <p key={due}>
                <button
                  type="button"
                  className="lk"
                  onClick={() => {
                    setTab('tk', 'Active');
                    setTaskView('list');
                    setTaskDueFilter(due);
                    navigate('tsk');
                  }}
                >
                  <span className="bg" style={{ color: colour }}>
                    {count}
                  </span>{' '}
                  {label}
                </button>
              </p>
            ))}
          </div>
        ) : null}

        {!isHidden('card_tasks') ? (
          <div className="cd ck" onClick={() => navigate('tsk')}>
            <div className="ch">
              Tasks<span className="hp">?</span>
            </div>
            <div className="row" style={{ flexWrap: 'nowrap' }}>
              <DonutChart
                values={[data.tasks_breakdown.overdue, data.tasks_breakdown.due_today]}
                colours={['#d94f5c', '#e8870a']}
                centerText={data.tasks_breakdown.overdue + data.tasks_breakdown.due_today}
              />
              <div className="lgd">
                <div>
                  <i style={{ background: '#d94f5c' }} />
                  <b>{data.tasks_breakdown.overdue}</b> overdue
                </div>
                <div>
                  <i style={{ background: '#e8870a' }} />
                  <b>{data.tasks_breakdown.due_today}</b> due today
                </div>
              </div>
            </div>
          </div>
        ) : null}
      </div>

      {editOpen ? (
        <Modal
          title="Edit Dashboard"
          onClose={() => setEditOpen(false)}
          width={480}
          footer={
            <>
              <button type="button" className="b ol" onClick={() => setEditOpen(false)}>
                Cancel
              </button>
              <button type="button" className="b bl" onClick={() => void saveEdit()}>
                Save
              </button>
            </>
          }
        >
          <p className="mu">Tick the tiles and cards you want to show on the dashboard.</p>
          {DASHBOARD_ITEMS.map((item) => {
            const visible = !editHidden.includes(item.id);
            return (
              <p key={item.id}>
                <label>
                  <input
                    type="checkbox"
                    checked={visible}
                    onChange={(e) => toggleEditItem(item.id, e.target.checked)}
                  />{' '}
                  {item.label}
                </label>
              </p>
            );
          })}
        </Modal>
      ) : null}
    </>
  );
}
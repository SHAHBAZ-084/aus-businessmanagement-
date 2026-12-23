import React, { useEffect, useMemo, useState } from 'react';
import { addDaysISO, formatDateAU, getTodayISO } from '../../shared/calc';
import { TASK_STATUSES, WEEKDAY_NAMES } from '../../shared/constants';
import { TABLE_PAGE_SIZE } from '../../shared/paging';
import { LeaveEntry, Property, Task } from '../../shared/types';
import { AsyncSelect } from '../components/AsyncSelect';
import { makeContactLoadPage } from '../utils/asyncPickers';
import { DataTable } from '../components/DataTable';
import { TablePager } from '../components/TablePager';
import { FieldRow, Modal, Pill, Segmented, StatBoxes, Tabs } from '../components/UI';
import { JobTemplateRow, JobTemplatesModal } from '../components/JobTemplatesModal';
import {
  InspectionFormModal,
  InspectionViewModal,
  emptyInspectionForm,
  snapshotFromInspection,
  type InspectionFormState,
} from '../components/InspectionModals';
import { InspectionSnapshot } from '../../shared/inspections';
import { useAppStore } from '../store/useAppStore';

function taskStatusLabel(status: number): string {
  if (status === 4) return 'Cancelled';
  return TASK_STATUSES[status] || 'Unknown';
}

function leaveFirstName(name: string): string {
  return name.trim().split(/\s+/)[0] || name;
}

function isWorkingCalendarDay(
  iso: string,
  workingDaysList: string[],
  excludesHolidays: boolean,
  holidays: Set<string>
): boolean {
  const [y, m, d] = iso.split('-').map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  const dayName = WEEKDAY_NAMES[dow];
  if (!workingDaysList.includes(dayName)) return false;
  if (excludesHolidays && holidays.has(iso)) return false;
  return true;
}

export function TasksPage() {
  const activeBusinessId = useAppStore((s) => s.activeBusinessId);
  const refreshTick = useAppStore((s) => s.refreshTick);
  const tabs = useAppStore((s) => s.tabs);
  const setTab = useAppStore((s) => s.setTab);
  const taskView = useAppStore((s) => s.taskView);
  const setTaskView = useAppStore((s) => s.setTaskView);
  const settings = useAppStore((s) => s.settings);
  const showToast = useAppStore((s) => s.showToast);
  const bumpRefresh = useAppStore((s) => s.bumpRefresh);

  const [tasks, setTasks] = useState<Task[]>([]);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [loadingPage, setLoadingPage] = useState(false);
  const [taskStats, setTaskStats] = useState({
    overdue: 0,
    due_today: 0,
    in_progress: 0,
    completed: 0,
  });
  const [filter, setFilter] = useState('');
  const [newOpen, setNewOpen] = useState(false);
  const [viewTask, setViewTask] = useState<Task | null>(null);
  const [statusEdit, setStatusEdit] = useState('To Do');
  const [weekStart, setWeekStart] = useState(getTodayISO());
  const [contactLabel, setContactLabel] = useState('');
  const [assigneeContactId, setAssigneeContactId] = useState<number | null>(null);
  const [properties, setProperties] = useState<Property[]>([]);
  const [leaveEntries, setLeaveEntries] = useState<LeaveEntry[]>([]);
  const [holidayDates, setHolidayDates] = useState<Set<string>>(new Set());
  const [presets, setPresets] = useState<
    Array<{ id: number; name: string; payload: Record<string, unknown> }>
  >([]);
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [jobTemplatesOpen, setJobTemplatesOpen] = useState(false);
  const [templateName, setTemplateName] = useState('');
  const [selectedPreset, setSelectedPreset] = useState(0);
  const [jobTemplates, setJobTemplates] = useState<JobTemplateRow[]>([]);
  const [inspectionOpen, setInspectionOpen] = useState(false);
  const [inspectionEdit, setInspectionEdit] = useState(false);
  const [inspectionForm, setInspectionForm] = useState<InspectionFormState>(
    emptyInspectionForm(getTodayISO())
  );
  const [inspectorLabel, setInspectorLabel] = useState('');
  const [viewInspection, setViewInspection] = useState<(Task & { snapshot?: InspectionSnapshot }) | null>(
    null
  );
  const [inspectionSnapshot, setInspectionSnapshot] = useState<InspectionSnapshot | null>(null);
  const [rescheduleOpen, setRescheduleOpen] = useState(false);
  const [rescheduleDate, setRescheduleDate] = useState('');
  const [rescheduleTime, setRescheduleTime] = useState('');
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [form, setForm] = useState({
    summary: '',
    property_id: null as number | null,
    contact_id: null as number | null,
    assignee: 'Admin',
    due_date: getTodayISO(),
    due_hour: 0,
    status: 'To Do',
    priority: settings?.default_task_priority || 'Medium',
  });

  const tab = tabs.tk || 'Active';
  const today = getTodayISO();
  const firstHour = Number(settings?.calendar_first_hour ?? 8);
  const lastHour = Number(settings?.calendar_last_hour ?? 16);

  const tasksListQuery = (pageNo: number): Record<string, unknown> => {
    const statusIdx = TASK_STATUSES.indexOf(tab as (typeof TASK_STATUSES)[number]);
    const pageQuery: Record<string, unknown> = { limit: TABLE_PAGE_SIZE, page: pageNo };
    if (tab === 'Active') pageQuery.activeOnly = true;
    else if (tab === 'Completed') pageQuery.status = 3;
    else if (tab === 'Cancelled') pageQuery.status = 4;
    else if (statusIdx >= 0) pageQuery.status = statusIdx;
    if (filter.trim()) pageQuery.q = filter.trim();
    return pageQuery;
  };

  useEffect(() => {
    setPage(1);
  }, [activeBusinessId, tab, filter]);

  useEffect(() => {
    void (async () => {
      setLoadingPage(true);
      try {
        const [pg, dash, p, leave, hols, presetList, jobPresetList] = await Promise.all([
          window.api.tasks.listPage(activeBusinessId, tasksListQuery(page)),
          window.api.reports.dashboard(activeBusinessId),
          window.api.properties.list(activeBusinessId),
          window.api.leave.list(activeBusinessId),
          window.api.holidays.list(),
          window.api.tasks.listPresets(activeBusinessId),
          window.api.jobs.listPresets(activeBusinessId),
        ]);
        setTasks(pg.rows);
        setTotal(pg.total ?? pg.rows.length);
        const tb = (dash.tasks_breakdown as typeof taskStats) || {};
        setTaskStats({
          overdue: tb.overdue ?? 0,
          due_today: tb.due_today ?? 0,
          in_progress: tb.in_progress ?? 0,
          completed: tb.completed ?? 0,
        });
        setProperties(p);
        setLeaveEntries(leave);
        setHolidayDates(new Set((hols as Array<{ date: string }>).map((h) => h.date)));
        setPresets(
          presetList as Array<{ id: number; name: string; payload: Record<string, unknown> }>
        );
        setJobTemplates(jobPresetList as JobTemplateRow[]);
      } finally {
        setLoadingPage(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reload on tab/filter/tick/page
  }, [activeBusinessId, refreshTick, tab, filter, page]);

  const loadTaskContacts = useMemo(
    () => makeContactLoadPage(activeBusinessId),
    [activeBusinessId]
  );
  const loadTaskEmployees = useMemo(
    () => makeContactLoadPage(activeBusinessId, { type: 'Employee' }),
    [activeBusinessId]
  );

  const workingDaysList = settings?.working_days || ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'];
  const leaveExcludesHolidays = Boolean(settings?.leave_excludes_holidays);

  const leaveByDay = useMemo(() => {
    const map = new Map<string, Array<{ key: string; label: string }>>();
    for (const entry of leaveEntries) {
      let cur = entry.first_day;
      while (cur <= entry.last_day) {
        if (isWorkingCalendarDay(cur, workingDaysList, leaveExcludesHolidays, holidayDates)) {
          const label = `${leaveFirstName(entry.employee_name || '')} off on`;
          const list = map.get(cur) || [];
          list.push({ key: `leave-${entry.id}-${cur}`, label });
          map.set(cur, list);
        }
        cur = addDaysISO(cur, 1);
      }
    }
    return map;
  }, [leaveEntries, workingDaysList, leaveExcludesHolidays, holidayDates]);


  const active = tasks.filter(
    (t) => t.status < 3 && t.job_status !== 6 && t.job_status !== 7
  );

  const filtered = tasks;

  const days = Array.from({ length: 7 }, (_, i) => addDaysISO(weekStart, i));
  const hours = Array.from({ length: lastHour - firstHour + 1 }, (_, i) => firstHour + i);

  const saveTask = async (andOpen = false) => {
    if (!form.summary.trim()) {
      showToast('Type a summary');
      return;
    }
    const res = await window.api.tasks.save({
      business_id: activeBusinessId,
      summary: form.summary,
      property_id: form.property_id,
      contact_id: form.contact_id,
      assignee: form.assignee,
      due_date: form.due_date,
      due_hour: form.due_hour || null,
      status: TASK_STATUSES.indexOf(form.status as (typeof TASK_STATUSES)[number]),
      priority: form.priority,
    });
    if (!res.ok) {
      showToast(res.error || 'Could not save');
      return;
    }
    setNewOpen(false);
    bumpRefresh();
    showToast('Task saved');
    if (andOpen && res.task) {
      const t = res.task;
      let contact_name = contactLabel || undefined;
      if (t.contact_id && !contact_name) {
        const c = await window.api.contacts.get(t.contact_id);
        contact_name = c?.name;
      }
      setViewTask({
        ...t,
        property_address: properties.find((p) => p.id === t.property_id)?.address,
        contact_name,
      });
      setStatusEdit(TASK_STATUSES[t.status] ?? TASK_STATUSES[0]);
    }
  };

  const applyPreset = (presetId: number) => {
    setSelectedPreset(presetId);
    if (!presetId) return;
    const p = presets.find((x) => x.id === presetId);
    if (!p) return;
    const pl = p.payload;
    setForm((f) => ({
      ...f,
      summary: String(pl.summary || f.summary),
      property_id: pl.property_id != null ? Number(pl.property_id) : f.property_id,
      contact_id: pl.contact_id != null ? Number(pl.contact_id) : f.contact_id,
      assignee: String(pl.assignee || f.assignee),
      due_date: String(pl.due_date || f.due_date),
      due_hour: pl.due_hour != null ? Number(pl.due_hour) : f.due_hour,
      status: String(pl.status || f.status),
      priority: String(pl.priority || f.priority),
    }));
  };

  const saveAsTemplate = async () => {
    if (!templateName.trim()) {
      showToast('Type a template name');
      return;
    }
    const res = await window.api.tasks.savePreset(activeBusinessId, templateName.trim(), {
      ...form,
    });
    if (!res.ok) {
      showToast('Could not save template');
      return;
    }
    setTemplateName('');
    setPresets(
      (await window.api.tasks.listPresets(activeBusinessId)) as Array<{
        id: number;
        name: string;
        payload: Record<string, unknown>;
      }>
    );
    showToast('Template saved');
  };

  const openRow = async (t: Task) => {
    if (t.kind === 'inspection') {
      const full = await window.api.tasks.getInspection(t.task_no);
      if (!full) {
        showToast('Inspection not found');
        return;
      }
      setViewInspection(full);
      setInspectionSnapshot(snapshotFromInspection(full));
      return;
    }
    setViewTask(t);
    setStatusEdit(TASK_STATUSES[t.status] ?? TASK_STATUSES[0]);
  };

  const saveInspectionForm = async () => {
    if (!inspectionForm.template_id) {
      showToast('Choose a template');
      return;
    }
    if (!inspectionForm.property_id) {
      showToast('Choose a property');
      return;
    }
    if (!inspectionForm.inspector_contact_id) {
      showToast('Choose an inspector');
      return;
    }
    if (!inspectionForm.due_date || !inspectionForm.due_time) {
      showToast('Choose a date and time');
      return;
    }
    const payload = {
      business_id: activeBusinessId,
      template_id: inspectionForm.template_id,
      property_id: inspectionForm.property_id,
      inspector_contact_id: inspectionForm.inspector_contact_id,
      due_date: inspectionForm.due_date,
      due_time: inspectionForm.due_time,
      repeat_rule: inspectionForm.repeat_rule,
    };
    const res = inspectionEdit && viewInspection
      ? await window.api.tasks.updateInspection(viewInspection.task_no, payload)
      : await window.api.tasks.saveInspection(payload);
    if (!res.ok) {
      showToast(res.error || 'Could not save inspection');
      return;
    }
    setInspectionOpen(false);
    setInspectionEdit(false);
    bumpRefresh();
    showToast(inspectionEdit ? 'Inspection saved' : 'Inspection scheduled');
    if (res.task) await openRow(res.task);
  };

  return (
    <>
      <div className="row">
        <h1 className="ti" style={{ margin: 0 }}>
          Tasks
        </h1>
        <StatBoxes
          items={[
            {
              value: taskStats.overdue,
              label: 'overdue',
              colour: 'r',
              onClick: () => {
                setTab('tk', 'Active');
                setTaskView('list');
              },
            },
            { value: taskStats.due_today, label: 'due today', colour: 'o' },
            {
              value: taskStats.in_progress,
              label: 'in progress',
              colour: 'b',
              onClick: () => {
                setTab('tk', 'In Progress');
                setTaskView('list');
              },
            },
            {
              value: taskStats.completed,
              label: 'completed',
              colour: 'g',
              onClick: () => {
                setTab('tk', 'Completed');
                setTaskView('list');
              },
            },
          ]}
        />
      </div>
      <div className="row">
        <button
          type="button"
          className="b pl"
          onClick={() => {
            setInspectionEdit(false);
            setInspectionForm(emptyInspectionForm(getTodayISO()));
            setInspectorLabel('');
            setInspectionOpen(true);
          }}
        >
          + New Inspection
        </button>
        <button type="button" className="b ol" onClick={() => setNewOpen(true)}>
          + New Task
        </button>
        <button type="button" className="b ol" onClick={() => setJobTemplatesOpen(true)}>
          Templates
        </button>
        <button type="button" className="b ol" onClick={() => setTemplatesOpen(true)}>
          Task templates
        </button>
      </div>
      <Tabs
        items={['Active', 'To Do', 'In Progress', 'Pending', 'Completed', 'Cancelled']}
        active={tab}
        onChange={(v) => setTab('tk', v)}
      />
      <div className="row">
        <div className="sg" style={{ width: 230, margin: 0 }}>
          {(
            [
              ['list', 'List'],
              ['board', 'Board'],
              ['cal', 'Calendar'],
            ] as const
          ).map(([k, l]) => (
            <button
              key={k}
              type="button"
              className={taskView === k ? 'on' : ''}
              onClick={() => setTaskView(k)}
            >
              {l}
            </button>
          ))}
        </div>
        <span className="sp" />
        <input
          className="in"
          style={{ width: 200 }}
          placeholder="Search tasks..."
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
      </div>

      {taskView === 'board' ? (
        <div className="tw">
          <div className="bd">
            {TASK_STATUSES.map((s, i) => (
              <div className="bc" key={s}>
                <b>
                  <Pill label={s} />
                </b>
                <br />
                <br />
                {tasks
                  .filter((t) => t.status === i)
                  .map((t) => (
                    <div
                      className="tk"
                      key={t.task_no}
                      onClick={() => {
                        void openRow(t);
                      }}
                    >
                      {t.summary}
                      <br />
                      <Pill label={t.priority} />{' '}
                      <span className="mu">
                        {t.assignee} · {formatDateAU(t.due_date)}
                      </span>
                    </div>
                  ))}
              </div>
            ))}
          </div>
        </div>
      ) : taskView === 'cal' ? (
        <>
          <div className="row">
            <button
              type="button"
              className="b ol"
              onClick={() => setWeekStart(addDaysISO(weekStart, -7))}
            >
              ‹
            </button>
            <button
              type="button"
              className="b ol"
              onClick={() => setWeekStart(getTodayISO())}
            >
              Today
            </button>
            <button
              type="button"
              className="b ol"
              onClick={() => setWeekStart(addDaysISO(weekStart, 7))}
            >
              ›
            </button>
            <b>
              {formatDateAU(weekStart)} – {formatDateAU(addDaysISO(weekStart, 6))}
            </b>
          </div>
          <div className="tw">
            <div className="cal">
              <div className="hd" />
              {days.map((d, i) => (
                <div key={d} className={`hd ${d === today ? 'td' : ''}`}>
                  {WEEKDAY_NAMES[new Date(d + 'T12:00:00').getDay()]}
                  <br />
                  {d.slice(8)}
                </div>
              ))}
              <div>all day</div>
              {days.map((d) => (
                <div key={`all-${d}`}>
                  {(leaveByDay.get(d) || []).map((lv) => (
                    <div className="ev" key={lv.key} title={lv.label}>
                      {lv.label}
                    </div>
                  ))}
                  {active
                    .filter((t) => t.due_date === d && !t.due_hour)
                    .map((t) => (
                      <div
                        className="ev"
                        key={t.task_no}
                        onClick={() => {
                          void openRow(t);
                        }}
                      >
                        {t.summary.slice(0, 22)}
                      </div>
                    ))}
                </div>
              ))}
              {hours.map((h) => (
                <React.Fragment key={h}>
                  <div className="mu">
                    {h > 12 ? h - 12 : h} {h < 12 ? 'AM' : 'PM'}
                  </div>
                  {days.map((d) => (
                    <div key={`${d}-${h}`}>
                      {active
                        .filter((t) => t.due_date === d && t.due_hour === h)
                        .map((t) => (
                          <div
                            className="ev"
                            key={t.task_no}
                            onClick={() => {
                              void openRow(t);
                            }}
                          >
                            {t.summary.slice(0, 22)}
                          </div>
                        ))}
                    </div>
                  ))}
                </React.Fragment>
              ))}
            </div>
          </div>
        </>
      ) : filtered.length ? (
        <DataTable
          headers={[
            'Task #',
            'Summary',
            'Property',
            'Contact',
            'Assigned',
            'Due',
            'Priority',
            'Status',
          ]}
          rows={filtered.map((t) => ({
            key: t.task_no,
            onClick: () => {
              void openRow(t);
            },
            cells: [
              t.task_no,
              t.kind === 'inspection' ? `Inspection: ${t.summary}` : t.summary,
              t.property_address?.split(',')[0] || '–',
              t.contact_name || '–',
              t.assignee,
              <>
                {formatDateAU(t.due_date)}
                {t.due_time ? ` ${t.due_time}` : t.due_hour ? ` ${t.due_hour}:00` : ''}
                {t.due_date &&
                t.due_date < today &&
                t.status < 3 &&
                t.job_status !== 6 &&
                t.job_status !== 7 ? (
                  <>
                    {' '}
                    <Pill label="Overdue" />
                  </>
                ) : null}
              </>,
              <Pill key="p" label={t.priority} />,
              <Pill key="s" label={taskStatusLabel(t.status)} />,
            ],
          }))}
        />
      ) : null}
      {taskView === 'list' ? (
        <TablePager
          page={page}
          pageSize={TABLE_PAGE_SIZE}
          total={total}
          disabled={loadingPage}
          onChange={setPage}
        />
      ) : null}
      {taskView === 'list' && !filtered.length ? (
        <div className="em">
          Select a different filter or reset
          <br />
          <small>Select filters to see your {tab.toLowerCase()} tasks</small>
        </div>
      ) : null}

      {newOpen ? (
        <Modal
          title="New Task"
          onClose={() => setNewOpen(false)}
          width={560}
          footer={
            <>
              <button type="button" className="b ol" onClick={() => setNewOpen(false)}>
                Don’t Save
              </button>
              <button type="button" className="b ol" onClick={() => void saveTask(true)}>
                Save & Open
              </button>
              <button type="button" className="b bl" onClick={() => void saveTask()}>
                Save
              </button>
            </>
          }
        >
          <FieldRow label="Template">
            <select
              className="in"
              value={selectedPreset || ''}
              onChange={(e) => applyPreset(Number(e.target.value))}
            >
              <option value="">None</option>
              {presets.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </FieldRow>
          <b>Relates to *</b>
          <FieldRow label="Property">
            <select
              className="in"
              value={form.property_id || ''}
              onChange={(e) =>
                setForm({
                  ...form,
                  property_id: e.target.value ? Number(e.target.value) : null,
                })
              }
            >
              <option value="">Select or search...</option>
              {properties.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.address}
                </option>
              ))}
            </select>
          </FieldRow>
          <FieldRow label="Contact">
            <AsyncSelect
              value={form.contact_id}
              selectedLabel={contactLabel}
              placeholder="Select or search…"
              loadPage={loadTaskContacts}
              onChange={(id, item) => {
                setForm({
                  ...form,
                  contact_id: id != null ? Number(id) : null,
                });
                setContactLabel(item?.label || '');
              }}
            />
          </FieldRow>
          <FieldRow label="Assign to *">
            <AsyncSelect
              value={assigneeContactId}
              label={form.assignee}
              placeholder="Admin"
              loadPage={loadTaskEmployees}
              onChange={(id, item) => {
                if (id == null) {
                  setAssigneeContactId(null);
                  setForm({ ...form, assignee: 'Admin' });
                  return;
                }
                setAssigneeContactId(Number(id));
                void window.api.contacts.get(Number(id)).then((c) => {
                  setForm((f) => ({ ...f, assignee: c?.name || item?.label || 'Admin' }));
                });
              }}
            />
          </FieldRow>
          <FieldRow label="Due">
            <input
              className="in"
              type="date"
              value={form.due_date}
              onChange={(e) => setForm({ ...form, due_date: e.target.value })}
            />
          </FieldRow>
          <b>Status *</b>
          <Segmented
            options={[...TASK_STATUSES]}
            value={form.status}
            onChange={(v) => setForm({ ...form, status: v })}
          />
          <b>Priority *</b>
          <Segmented
            options={['High', 'Medium', 'Low']}
            value={form.priority}
            onChange={(v) => setForm({ ...form, priority: v })}
          />
          <FieldRow label="Summary *">
            <input
              className="in"
              value={form.summary}
              onChange={(e) => setForm({ ...form, summary: e.target.value })}
            />
          </FieldRow>
          <div className="row">
            <input
              className="in"
              style={{ flex: 1 }}
              placeholder="Save current as template…"
              value={templateName}
              onChange={(e) => setTemplateName(e.target.value)}
            />
            <button type="button" className="b ol" onClick={() => void saveAsTemplate()}>
              Save template
            </button>
          </div>
        </Modal>
      ) : null}

      {templatesOpen ? (
        <Modal
          title="Task templates"
          onClose={() => setTemplatesOpen(false)}
          width={480}
          footer={
            <button type="button" className="b ol" onClick={() => setTemplatesOpen(false)}>
              Close
            </button>
          }
        >
          {presets.length ? (
            presets.map((p) => (
              <div className="row" key={p.id} style={{ marginBottom: 8 }}>
                <b>{p.name}</b>
                <span className="sp" />
                <button
                  type="button"
                  className="b ol"
                  onClick={async () => {
                    await window.api.tasks.deletePreset(p.id);
                    setPresets(
                      (await window.api.tasks.listPresets(activeBusinessId)) as Array<{
                        id: number;
                        name: string;
                        payload: Record<string, unknown>;
                      }>
                    );
                    showToast('Template deleted');
                  }}
                >
                  Delete
                </button>
              </div>
            ))
          ) : (
            <p className="mu">No saved templates yet. Use Save template in New Task.</p>
          )}
        </Modal>
      ) : null}

      {viewTask ? (
        <Modal
          title={`Task #${viewTask.task_no}`}
          onClose={() => setViewTask(null)}
          width={520}
          footer={
            <>
              <button type="button" className="b ol" onClick={() => setViewTask(null)}>
                Close
              </button>
              <button
                type="button"
                className="b bl"
                onClick={async () => {
                  await window.api.tasks.setStatus(
                    viewTask.task_no,
                    TASK_STATUSES.indexOf(statusEdit as (typeof TASK_STATUSES)[number])
                  );
                  setViewTask(null);
                  bumpRefresh();
                }}
              >
                Save
              </button>
            </>
          }
        >
          <p>
            <b>{viewTask.summary}</b>
          </p>
          <p className="mu">
            Assigned to {viewTask.assignee} · Due {formatDateAU(viewTask.due_date)} ·{' '}
            {viewTask.priority} priority
            {viewTask.job_no ? ` · Job #${viewTask.job_no}` : ''}
          </p>
          <b>Status</b>
          <Segmented
            options={[...TASK_STATUSES]}
            value={statusEdit}
            onChange={setStatusEdit}
          />
        </Modal>
      ) : null}

      {inspectionOpen ? (
        <InspectionFormModal
          title={inspectionEdit ? 'Edit inspection' : 'New Inspection'}
          businessId={activeBusinessId}
          properties={properties}
          templates={jobTemplates}
          form={inspectionForm}
          setForm={setInspectionForm}
          inspectorLabel={inspectorLabel}
          setInspectorLabel={setInspectorLabel}
          onClose={() => {
            setInspectionOpen(false);
            setInspectionEdit(false);
          }}
          onSave={() => void saveInspectionForm()}
        />
      ) : null}

      {jobTemplatesOpen ? (
        <JobTemplatesModal
          businessId={activeBusinessId}
          templates={jobTemplates}
          listTitle="Inspection templates"
          onClose={() => setJobTemplatesOpen(false)}
          onChanged={async () => {
            setJobTemplates((await window.api.jobs.listPresets(activeBusinessId)) as JobTemplateRow[]);
          }}
          showToast={showToast}
        />
      ) : null}

      {viewInspection && inspectionSnapshot ? (
        <InspectionViewModal
          inspection={viewInspection}
          snapshot={inspectionSnapshot}
          setSnapshot={setInspectionSnapshot}
          showToast={showToast}
          onClose={() => {
            setViewInspection(null);
            setInspectionSnapshot(null);
          }}
          onSave={async () => {
            const res = await window.api.tasks.saveInspectionChecklist(
              viewInspection.task_no,
              inspectionSnapshot as unknown as Record<string, unknown>
            );
            if (!res.ok) {
              showToast(res.error || 'Could not save checklist');
              return;
            }
            showToast('Checklist saved');
            bumpRefresh();
          }}
          onComplete={async () => {
            const res = await window.api.tasks.completeInspection(
              viewInspection.task_no,
              inspectionSnapshot as unknown as Record<string, unknown>
            );
            if (!res.ok) {
              showToast(res.error || 'Could not complete inspection');
              return;
            }
            setViewInspection(null);
            setInspectionSnapshot(null);
            bumpRefresh();
            showToast(
              res.next_task_no
                ? `Inspection complete. Next inspection #${res.next_task_no} scheduled`
                : 'Inspection complete'
            );
          }}
          onEdit={() => {
            setInspectionForm({
              template_id: viewInspection.template_id || 0,
              property_id: viewInspection.property_id || 0,
              inspector_contact_id: viewInspection.assignee_contact_id || null,
              due_date: viewInspection.due_date || getTodayISO(),
              due_time: viewInspection.due_time || '09:00',
              repeat_rule:
                viewInspection.repeat_rule === 'weekly' ||
                viewInspection.repeat_rule === 'fortnightly' ||
                viewInspection.repeat_rule === 'monthly' ||
                viewInspection.repeat_rule === 'quarterly' ||
                viewInspection.repeat_rule === 'yearly'
                  ? viewInspection.repeat_rule
                  : 'once',
            });
            setInspectorLabel(viewInspection.assignee || '');
            setInspectionEdit(true);
            setInspectionOpen(true);
          }}
          onReschedule={() => {
            setRescheduleDate(viewInspection.due_date || getTodayISO());
            setRescheduleTime(viewInspection.due_time || '09:00');
            setRescheduleOpen(true);
          }}
          onCancel={() => {
            setCancelReason('');
            setCancelOpen(true);
          }}
          onReport={async () => {
            const html = await window.api.tasks.inspectionReportHtml(viewInspection.task_no);
            const res = await window.api.documents.savePdf(
              html,
              `inspection-${viewInspection.task_no}.pdf`
            );
            if (!res.ok && !res.canceled) showToast(res.error || 'Could not save inspection PDF');
          }}
          onCreateJob={async (itemId) => {
            if (viewInspection.status < 3) {
              const saved = await window.api.tasks.saveInspectionChecklist(
                viewInspection.task_no,
                inspectionSnapshot as unknown as Record<string, unknown>
              );
              if (!saved.ok) {
                showToast(saved.error || 'Save the failed item first');
                return;
              }
            }
            const res = await window.api.tasks.createJobFromFail(viewInspection.task_no, itemId);
            if (!res.ok) {
              showToast(res.error || 'Could not create job');
              return;
            }
            showToast(`Job #${res.job_no} created`);
            const full = await window.api.tasks.getInspection(viewInspection.task_no);
            if (full) {
              setViewInspection(full);
              setInspectionSnapshot(snapshotFromInspection(full));
            }
            bumpRefresh();
          }}
          onPhoto={async (itemId, file) => {
            const bytes = new Uint8Array(await file.arrayBuffer());
            const res = await window.api.tasks.addInspectionPhoto(
              viewInspection.task_no,
              itemId,
              file.name,
              bytes
            );
            if (!res.ok) {
              showToast(res.error || 'Could not add photo');
              return;
            }
            const full = await window.api.tasks.getInspection(viewInspection.task_no);
            if (full) {
              setViewInspection(full);
              setInspectionSnapshot(snapshotFromInspection(full));
            }
          }}
          onOpenPhoto={async (photoId) => {
            const res = await window.api.tasks.openInspectionPhoto(photoId);
            if (!res.ok) showToast(res.error || 'Could not open photo');
          }}
        />
      ) : null}

      {rescheduleOpen && viewInspection ? (
        <Modal
          title="Reschedule inspection"
          onClose={() => setRescheduleOpen(false)}
          width={420}
          footer={
            <>
              <button type="button" className="b ol" onClick={() => setRescheduleOpen(false)}>
                Don’t Save
              </button>
              <button
                type="button"
                className="b bl"
                onClick={async () => {
                  const res = await window.api.tasks.rescheduleInspection(
                    viewInspection.task_no,
                    rescheduleDate,
                    rescheduleTime
                  );
                  if (!res.ok) {
                    showToast(res.error || 'Could not reschedule');
                    return;
                  }
                  setRescheduleOpen(false);
                  bumpRefresh();
                  if (res.task) await openRow(res.task);
                  showToast('Inspection rescheduled');
                }}
              >
                Save
              </button>
            </>
          }
        >
          <FieldRow label="Date *">
            <input
              className="in"
              type="date"
              value={rescheduleDate}
              onChange={(e) => setRescheduleDate(e.target.value)}
            />
          </FieldRow>
          <FieldRow label="Time *">
            <input
              className="in"
              type="time"
              value={rescheduleTime}
              onChange={(e) => setRescheduleTime(e.target.value)}
            />
          </FieldRow>
        </Modal>
      ) : null}

      {cancelOpen && viewInspection ? (
        <Modal
          title="Cancel inspection"
          onClose={() => setCancelOpen(false)}
          width={420}
          footer={
            <>
              <button type="button" className="b ol" onClick={() => setCancelOpen(false)}>
                Don’t Cancel
              </button>
              <button
                type="button"
                className="b bl"
                onClick={async () => {
                  const res = await window.api.tasks.cancelInspection(
                    viewInspection.task_no,
                    cancelReason
                  );
                  if (!res.ok) {
                    showToast(res.error || 'Could not cancel');
                    return;
                  }
                  setCancelOpen(false);
                  setViewInspection(null);
                  setInspectionSnapshot(null);
                  bumpRefresh();
                  showToast('Inspection cancelled');
                }}
              >
                Cancel inspection
              </button>
            </>
          }
        >
          <FieldRow label="Reason">
            <input
              className="in"
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
            />
          </FieldRow>
        </Modal>
      ) : null}
    </>
  );
}

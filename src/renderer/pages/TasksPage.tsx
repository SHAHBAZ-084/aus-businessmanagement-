import React, { useEffect, useMemo, useState } from 'react';
import { addDaysISO, formatDateAU, getTodayISO } from '../../shared/calc';
import {
  TASK_STATUSES,
  WEEKDAY_NAMES,
  inspectionStatusLabel,
  taskStatusCode,
  taskStatusLabel,
} from '../../shared/constants';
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
  type InspectionPhotoView,
} from '../components/InspectionModals';
import { InspectionSnapshot } from '../../shared/inspections';
import { useAppStore } from '../store/useAppStore';

function rowStatusLabel(task: Task): string {
  if (task.kind === 'inspection') return inspectionStatusLabel(task.status);
  return taskStatusLabel(task.status);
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
  const taskDueFilter = useAppStore((s) => s.taskDueFilter);
  const setTaskDueFilter = useAppStore((s) => s.setTaskDueFilter);
  const openInspectionNo = useAppStore((s) => s.openInspectionNo);
  const setOpenInspectionNo = useAppStore((s) => s.setOpenInspectionNo);
  const setOpenJobNo = useAppStore((s) => s.setOpenJobNo);
  const navigate = useAppStore((s) => s.navigate);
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
  const [editTaskNo, setEditTaskNo] = useState<number | null>(null);
  const [weekStart, setWeekStart] = useState(getTodayISO());
  const [contactLabel, setContactLabel] = useState('');
  const [assigneeContactId, setAssigneeContactId] = useState<number | null>(null);
  const [properties, setProperties] = useState<Property[]>([]);
  const [leaveEntries, setLeaveEntries] = useState<LeaveEntry[]>([]);
  const [holidayDates, setHolidayDates] = useState<Set<string>>(new Set());
  const [jobTemplatesOpen, setJobTemplatesOpen] = useState(false);
  const [jobTemplates, setJobTemplates] = useState<JobTemplateRow[]>([]);
  const [inspectionOpen, setInspectionOpen] = useState(false);
  const [inspectionEdit, setInspectionEdit] = useState(false);
  const [inspectionForm, setInspectionForm] = useState<InspectionFormState>(
    emptyInspectionForm(getTodayISO())
  );
  const [inspectorLabel, setInspectorLabel] = useState('');
  const [viewInspection, setViewInspection] = useState<
    (Task & { snapshot?: InspectionSnapshot; photos?: InspectionPhotoView[] }) | null
  >(null);
  const [inspectionSnapshot, setInspectionSnapshot] = useState<InspectionSnapshot | null>(null);
  const [rescheduleOpen, setRescheduleOpen] = useState(false);
  const [rescheduleDate, setRescheduleDate] = useState('');
  const [rescheduleTime, setRescheduleTime] = useState('');
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelStopSeries, setCancelStopSeries] = useState(false);
  const [failJobsOpen, setFailJobsOpen] = useState(false);
  const [failJobsItems, setFailJobsItems] = useState<Array<{ id: string; text: string; note: string }>>(
    []
  );
  const [skipJobsReason, setSkipJobsReason] = useState('');
  const [form, setForm] = useState({
    summary: '',
    property_id: null as number | null,
    contact_id: null as number | null,
    assignee: 'Admin',
    due_date: getTodayISO(),
    due_hour: 0,
    status: 'To Do',
    priority: settings?.default_task_priority || 'Medium',
    notes: '',
  });

  const tab = tabs.tk || 'Active';
  const today = getTodayISO();
  const firstHour = Number(settings?.calendar_first_hour ?? 8);
  const lastHour = Number(settings?.calendar_last_hour ?? 16);

  const tasksListQuery = (pageNo: number): Record<string, unknown> => {
    const pageQuery: Record<string, unknown> = { limit: TABLE_PAGE_SIZE, page: pageNo };
    if (tab === 'Active') pageQuery.activeOnly = true;
    else if (tab === 'Completed') pageQuery.status = 3;
    else if (tab === 'Cancelled') pageQuery.status = 4;
    else if (tab === 'To Do') pageQuery.status = 0;
    else if (tab === 'In Progress') pageQuery.status = 1;
    if (filter.trim()) pageQuery.q = filter.trim();
    if (taskDueFilter) {
      pageQuery.kind = 'inspection';
      pageQuery.due = taskDueFilter;
      pageQuery.activeOnly = true;
    }
    return pageQuery;
  };

  useEffect(() => {
    setPage(1);
  }, [activeBusinessId, tab, filter, taskDueFilter]);

  useEffect(() => {
    void (async () => {
      setLoadingPage(true);
      try {
        const [pg, dash, p, leave, hols, jobPresetList] = await Promise.all([
          window.api.tasks.listPage(activeBusinessId, tasksListQuery(page)),
          window.api.reports.dashboard(activeBusinessId),
          window.api.properties.list(activeBusinessId),
          window.api.leave.list(activeBusinessId),
          window.api.holidays.list(),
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
        setJobTemplates(jobPresetList as JobTemplateRow[]);
      } finally {
        setLoadingPage(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reload on tab/filter/tick/page
  }, [activeBusinessId, refreshTick, tab, filter, page, taskDueFilter]);

  useEffect(() => {
    if (!openInspectionNo) return;
    void (async () => {
      const full = await window.api.tasks.getInspection(openInspectionNo);
      setOpenInspectionNo(null);
      if (!full) {
        showToast('Inspection not found');
        return;
      }
      setViewInspection(full as Task & { snapshot?: InspectionSnapshot; photos?: InspectionPhotoView[] });
      setInspectionSnapshot(snapshotFromInspection(full as Task & { snapshot?: InspectionSnapshot }));
    })();
  }, [openInspectionNo, setOpenInspectionNo, showToast]);

  const applyInspectionReload = (
    full: Task & { snapshot?: InspectionSnapshot; photos?: InspectionPhotoView[] },
    keep?: InspectionSnapshot | null
  ) => {
    setViewInspection(full);
    const loaded = snapshotFromInspection(full);
    if (!keep) {
      setInspectionSnapshot(loaded);
      return;
    }
    setInspectionSnapshot({
      ...loaded,
      values: keep.values,
      checklist: loaded.checklist.map((item) => {
        const local = keep.checklist.find((row) => row.id === item.id);
        if (!local) return item;
        return { ...item, result: local.result, note: local.note };
      }),
    });
  };

  const persistOpenChecklist = async () => {
    if (!viewInspection || !inspectionSnapshot || viewInspection.status >= 3) return true;
    const saved = await window.api.tasks.saveInspectionChecklist(
      viewInspection.task_no,
      inspectionSnapshot as unknown as Record<string, unknown>
    );
    if (!saved.ok) {
      showToast(saved.error || 'Could not save checklist');
      return false;
    }
    return true;
  };

  const finishComplete = async (options?: { createJobs?: boolean; skipJobsReason?: string }) => {
    if (!viewInspection || !inspectionSnapshot) return;
    const res = await window.api.tasks.completeInspection(
      viewInspection.task_no,
      inspectionSnapshot as unknown as Record<string, unknown>,
      options
    );
    if (res.needs_job_decision) {
      setFailJobsItems(res.failed_without_jobs || []);
      setSkipJobsReason('');
      setFailJobsOpen(true);
      return;
    }
    if (!res.ok) {
      showToast(res.error || 'Could not complete inspection');
      return;
    }
    setFailJobsOpen(false);
    setViewInspection(null);
    setInspectionSnapshot(null);
    bumpRefresh();
    showToast(
      res.next_task_no
        ? `Inspection complete. Next inspection #${res.next_task_no} scheduled`
        : 'Inspection complete'
    );
  };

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

  const emptyTaskForm = () => ({
    summary: '',
    property_id: null as number | null,
    contact_id: null as number | null,
    assignee: 'Admin',
    due_date: getTodayISO(),
    due_hour: 0,
    status: 'To Do',
    priority: settings?.default_task_priority || 'Medium',
    notes: '',
  });

  const openNewTask = () => {
    setEditTaskNo(null);
    setContactLabel('');
    setAssigneeContactId(null);
    setForm(emptyTaskForm());
    setNewOpen(true);
  };

  const openEditTask = async (task: Task) => {
    setEditTaskNo(task.task_no);
    setContactLabel(task.contact_name || '');
    setAssigneeContactId(task.assignee_contact_id ?? null);
    setForm({
      summary: task.summary,
      property_id: task.property_id,
      contact_id: task.contact_id,
      assignee: task.assignee || 'Admin',
      due_date: task.due_date || getTodayISO(),
      due_hour: task.due_hour || 0,
      status: task.status === 4 ? 'Cancelled' : taskStatusLabel(task.status),
      priority: task.priority || 'Medium',
      notes: task.notes || '',
    });
    setViewTask(null);
    setNewOpen(true);
  };

  const saveTask = async (andOpen = false) => {
    if (!form.summary.trim()) {
      showToast('Type a summary');
      return;
    }
    const res = await window.api.tasks.save({
      task_no: editTaskNo || undefined,
      business_id: activeBusinessId,
      summary: form.summary,
      property_id: form.property_id,
      contact_id: form.contact_id,
      assignee: form.assignee,
      assignee_contact_id: assigneeContactId,
      due_date: form.due_date,
      due_hour: form.due_hour || null,
      status: taskStatusCode(form.status),
      priority: form.priority,
      notes: form.notes,
    });
    if (!res.ok) {
      showToast(res.error || 'Could not save');
      return;
    }
    setNewOpen(false);
    setEditTaskNo(null);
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
    }
  };

  const deleteTask = async (task: Task) => {
    if (task.job_no) {
      showToast('Job-linked tasks cannot be deleted');
      return;
    }
    if (!window.confirm(`Delete task #${task.task_no}?`)) return;
    const res = await window.api.tasks.delete(task.task_no);
    if (!res.ok) {
      showToast(res.error || 'Could not delete');
      return;
    }
    setViewTask(null);
    bumpRefresh();
    showToast('Task deleted');
  };

  const openRow = async (t: Task) => {
    if (t.kind === 'inspection') {
      const full = await window.api.tasks.getInspection(t.task_no);
      if (!full) {
        showToast('Inspection not found');
        return;
      }
      setViewInspection(full as Task & { snapshot?: InspectionSnapshot; photos?: InspectionPhotoView[] });
      setInspectionSnapshot(snapshotFromInspection(full as Task & { snapshot?: InspectionSnapshot }));
      return;
    }
    setViewTask(t);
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
        <button type="button" className="b ol" onClick={openNewTask}>
          + New Task
        </button>
        <button type="button" className="b ol" onClick={() => setJobTemplatesOpen(true)}>
          Inspection templates
        </button>
      </div>
      <Tabs
        items={['Active', 'To Do', 'In Progress', 'Completed', 'Cancelled']}
        active={tab}
        onChange={(v) => setTab('tk', v)}
      />
      <div className="row">
        <div className="sg" style={{ width: 230, margin: 0 }}>
          {(
            [
              ['list', 'List'],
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
        {taskDueFilter ? (
          <button type="button" className="b ol" onClick={() => setTaskDueFilter(null)}>
            Show all tasks
          </button>
        ) : null}
      </div>

      {taskView === 'cal' ? (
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
            'Related client',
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
              <Pill key="s" label={rowStatusLabel(t)} />,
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
          title={editTaskNo ? `Edit task #${editTaskNo}` : 'New Task'}
          onClose={() => {
            setNewOpen(false);
            setEditTaskNo(null);
          }}
          width={560}
          footer={
            <>
              <button
                type="button"
                className="b ol"
                onClick={() => {
                  setNewOpen(false);
                  setEditTaskNo(null);
                }}
              >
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
          <FieldRow label="Related client">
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
            options={form.status === 'Cancelled' ? [...TASK_STATUSES, 'Cancelled'] : [...TASK_STATUSES]}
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
          <FieldRow label="Notes">
            <textarea
              className="in"
              rows={3}
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
            />
          </FieldRow>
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
              {viewTask.job_no ? null : (
                <button type="button" className="b ol" onClick={() => void deleteTask(viewTask)}>
                  Delete
                </button>
              )}
              <button type="button" className="b bl" onClick={() => void openEditTask(viewTask)}>
                Edit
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
          <p className="mu">Related client: {viewTask.contact_name || '–'}</p>
          <p className="mu">Status: {taskStatusLabel(viewTask.status)}</p>
          {viewTask.notes ? <p>{viewTask.notes}</p> : null}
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
          photos={viewInspection.photos || []}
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
          onComplete={() => void finishComplete()}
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
            setCancelStopSeries(false);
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
          onPrintChecklist={async () => {
            const html = await window.api.tasks.inspectionChecklistHtml(viewInspection.task_no);
            const res = await window.api.documents.savePdf(
              html,
              `inspection-${viewInspection.task_no}-checklist.pdf`
            );
            if (!res.ok && !res.canceled) showToast(res.error || 'Could not save checklist PDF');
          }}
          onOpenJob={(jobNo) => {
            setOpenJobNo(jobNo);
            navigate('job');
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
              setViewInspection(full as Task & { snapshot?: InspectionSnapshot; photos?: InspectionPhotoView[] });
              setInspectionSnapshot(snapshotFromInspection(full as Task & { snapshot?: InspectionSnapshot }));
            }
            bumpRefresh();
          }}
          onPhoto={async (itemId, file) => {
            if (!(await persistOpenChecklist())) return;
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
              applyInspectionReload(
                full as Task & { snapshot?: InspectionSnapshot; photos?: InspectionPhotoView[] },
                inspectionSnapshot
              );
            }
          }}
          onOpenPhoto={async (photoId) => {
            const res = await window.api.tasks.openInspectionPhoto(photoId);
            if (!res.ok) showToast(res.error || 'Could not open photo');
          }}
          onRemovePhoto={async (photoId) => {
            if (!(await persistOpenChecklist())) return;
            const res = await window.api.tasks.removeInspectionPhoto(photoId);
            if (!res.ok) {
              showToast(res.error || 'Could not remove photo');
              return;
            }
            const full = await window.api.tasks.getInspection(viewInspection.task_no);
            if (full) {
              applyInspectionReload(
                full as Task & { snapshot?: InspectionSnapshot; photos?: InspectionPhotoView[] },
                inspectionSnapshot
              );
            }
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
                    cancelReason,
                    cancelStopSeries
                  );
                  if (!res.ok) {
                    showToast(res.error || 'Could not cancel');
                    return;
                  }
                  setCancelOpen(false);
                  setViewInspection(null);
                  setInspectionSnapshot(null);
                  bumpRefresh();
                  showToast(
                    res.next_task_no
                      ? `Inspection cancelled. Next inspection #${res.next_task_no} scheduled`
                      : 'Inspection cancelled'
                  );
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
          {viewInspection.repeat_rule && viewInspection.repeat_rule !== 'once' ? (
            <>
              <p>This inspection repeats.</p>
              <label className="row">
                <input
                  type="radio"
                  checked={!cancelStopSeries}
                  onChange={() => setCancelStopSeries(false)}
                />
                Cancel this one only
              </label>
              <label className="row">
                <input
                  type="radio"
                  checked={cancelStopSeries}
                  onChange={() => setCancelStopSeries(true)}
                />
                Stop the series
              </label>
            </>
          ) : null}
        </Modal>
      ) : null}

      {failJobsOpen && viewInspection ? (
        <Modal
          title="Failed items have no job"
          onClose={() => setFailJobsOpen(false)}
          width={480}
          footer={
            <>
              <button type="button" className="b ol" onClick={() => setFailJobsOpen(false)}>
                Don’t Complete
              </button>
              <button
                type="button"
                className="b ol"
                onClick={() => {
                  if (!skipJobsReason.trim()) {
                    showToast('Type a reason to complete without jobs');
                    return;
                  }
                  void finishComplete({ skipJobsReason: skipJobsReason.trim() });
                }}
              >
                Complete without jobs
              </button>
              <button
                type="button"
                className="b bl"
                onClick={() => void finishComplete({ createJobs: true })}
              >
                Create jobs
              </button>
            </>
          }
        >
          <p>These failed items have no job yet:</p>
          {failJobsItems.map((item) => (
            <p key={item.id}>
              <b>{item.text}</b>
              {item.note ? ` · ${item.note}` : ''}
            </p>
          ))}
          <FieldRow label="Reason if completing without jobs">
            <input
              className="in"
              value={skipJobsReason}
              onChange={(e) => setSkipJobsReason(e.target.value)}
            />
          </FieldRow>
        </Modal>
      ) : null}
    </>
  );
}

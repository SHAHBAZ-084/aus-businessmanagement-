import React, { useEffect, useMemo, useState } from 'react';
import { calcDocumentLine, formatDateAU, formatJobDue, formatMoney, getTodayISO } from '../../shared/calc';
import { JOB_STATUSES } from '../../shared/constants';
import { TABLE_PAGE_SIZE } from '../../shared/paging';
import { Job, Property } from '../../shared/types';
import { AsyncSelect } from '../components/AsyncSelect';
import { contactPickerLabel, makeContactLoadPage } from '../utils/asyncPickers';
import { DataTable } from '../components/DataTable';
import { TablePager } from '../components/TablePager';
import { FieldRow, Modal, Pill, StatBoxes, Tabs } from '../components/UI';
import { JobTemplateRow, JobTemplatesModal } from '../components/JobTemplatesModal';
import { JobFormFields, type JobFormState } from '../components/JobFormFields';
import { DateField } from '../components/DateField';
import { NonNegativeInput } from '../components/NonNegativeInput';
import {
  buildJobSnapshot,
  emptyFieldValues,
  normalizeChecklist,
  normalizeCustomFields,
  parseJobSnapshot,
  templateFieldsWereTyped,
  type JobChecklistItem,
  type JobCustomField,
} from '../../shared/jobTemplates';
import { useAppStore } from '../store/useAppStore';

export function JobsPage() {
  const activeBusinessId = useAppStore((s) => s.activeBusinessId);
  const refreshTick = useAppStore((s) => s.refreshTick);
  const tabs = useAppStore((s) => s.tabs);
  const setTab = useAppStore((s) => s.setTab);
  const settings = useAppStore((s) => s.settings);
  const showToast = useAppStore((s) => s.showToast);
  const bumpRefresh = useAppStore((s) => s.bumpRefresh);
  const businesses = useAppStore((s) => s.businesses);
  const setAccSub = useAppStore((s) => s.setAccSub);
  const setAccView = useAppStore((s) => s.setAccView);
  const openJobNo = useAppStore((s) => s.openJobNo);
  const setOpenJobNo = useAppStore((s) => s.setOpenJobNo);
  const setOpenInspectionNo = useAppStore((s) => s.setOpenInspectionNo);
  const navigate = useAppStore((s) => s.navigate);

  const [jobs, setJobs] = useState<Job[]>([]);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [loadingPage, setLoadingPage] = useState(false);
  const [statusCounts, setStatusCounts] = useState<number[]>([0, 0, 0, 0, 0, 0, 0, 0]);
  const [filter, setFilter] = useState('');
  const [newOpen, setNewOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [quoteEditOpen, setQuoteEditOpen] = useState(false);
  const [quoteEditAmount, setQuoteEditAmount] = useState('');
  const [quoteEditInc, setQuoteEditInc] = useState(true);
  const [activeJob, setActiveJob] = useState<Job | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [properties, setProperties] = useState<Property[]>([]);
  const [assignLabel, setAssignLabel] = useState('');
  const [formAssignLabel, setFormAssignLabel] = useState('');
  const [quote, setQuote] = useState('');
  const [taxInc, setTaxInc] = useState(true);
  const [assignId, setAssignId] = useState(0);
  const [jobDate, setJobDate] = useState(getTodayISO());
  const [jobTime, setJobTime] = useState('');
  const [report, setReport] = useState('');
  const [cost, setCost] = useState('');
  const [invoiceAmount, setInvoiceAmount] = useState('');
  const [noCharge, setNoCharge] = useState(false);
  const [presets, setPresets] = useState<JobTemplateRow[]>([]);
  const [customFields, setCustomFields] = useState<JobCustomField[]>([]);
  const [fieldValues, setFieldValues] = useState<Record<string, string>>({});
  const [checklist, setChecklist] = useState<JobChecklistItem[]>([]);
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [selectedPreset, setSelectedPreset] = useState(0);
  const [templateFilled, setTemplateFilled] = useState<Partial<JobFormState>>({});
  const emptyForm = (): JobFormState => ({
    property_id: 0,
    assigned_contact_id: null,
    start_date: '',
    due_date: '',
    due_time: '',
    priority: settings?.default_job_priority || 'Medium',
    summary: '',
    description: '',
    reported_by: '',
    access: '',
    work_order_notes: '',
    quote_needed: true,
    estimated_hours: '',
  });
  const [form, setForm] = useState<JobFormState>(emptyForm);
  const [editError, setEditError] = useState('');
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteJobNo, setDeleteJobNo] = useState(0);
  const [deleteJobSummary, setDeleteJobSummary] = useState('');
  const [deleteTyped, setDeleteTyped] = useState('');
  const [deleteError, setDeleteError] = useState('');
  const [deleteLinks, setDeleteLinks] = useState<string[]>([]);
  const [deleteBlocked, setDeleteBlocked] = useState(false);

  const tab = tabs.jb || 'Active';
  const biz = businesses.find((b) => b.id === activeBusinessId);

  const jobsListQuery = (pageNo: number): Record<string, unknown> => {
    const statusIdx = JOB_STATUSES.indexOf(tab as (typeof JOB_STATUSES)[number]);
    const pageQuery: Record<string, unknown> = { limit: TABLE_PAGE_SIZE, page: pageNo };
    if (tab === 'Active') pageQuery.activeOnly = true;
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
        const [pg, p, dash] = await Promise.all([
          window.api.jobs.listPage(activeBusinessId, jobsListQuery(page)),
          window.api.properties.list(activeBusinessId),
          window.api.reports.dashboard(activeBusinessId),
        ]);
        setJobs(pg.rows);
        setTotal(pg.total ?? pg.rows.length);
        setProperties(p);
        const breakdown = (dash.active_jobs_breakdown as number[]) || [];
        setStatusCounts([
          breakdown[0] || 0,
          breakdown[1] || 0,
          breakdown[2] || 0,
          breakdown[3] || 0,
          dash.jobs_finished ?? dash.jobs_to_move?.to_invoice ?? 0,
          dash.jobs_closed ?? 0,
          dash.jobs_on_hold ?? 0,
          dash.jobs_cancelled ?? 0,
        ]);
        setPresets((await window.api.jobs.listPresets(activeBusinessId)) as JobTemplateRow[]);
      } finally {
        setLoadingPage(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reload on tab/filter/tick/page
  }, [activeBusinessId, refreshTick, tab, filter, page]);

  const filtered = jobs;

  const count = (s: number) => statusCounts[s] ?? 0;

  const loadAssignees = useMemo(
    () =>
      makeContactLoadPage(activeBusinessId, { types: ['Employee', 'Contractor'] }),
    [activeBusinessId]
  );

  const openJob = async (no: number) => {
    const j = await window.api.jobs.get(no);
    setActiveJob(j);
    setQuote(j?.quote_total_cents ? String(j.quote_total_cents / 100) : '');
    setTaxInc(j?.quote_price_mode !== 'exclusive');
    const aid = j?.assigned_contact_id || 0;
    setAssignId(aid);
    if (aid) {
      const person = await window.api.contacts.get(aid);
      setAssignLabel(person ? contactPickerLabel(person) : j?.assigned_name || '');
    } else {
      setAssignLabel('');
    }
    setJobDate(j?.due_date || getTodayISO());
    setJobTime(j?.due_time || '');
    setReport(j?.completion_report || '');
    const billTotal = (j as { linked_bills_total_cents?: number })?.linked_bills_total_cents ?? 0;
    setCost(billTotal ? String(billTotal / 100) : '');
    const snap = parseJobSnapshot(j?.template_snapshot_json);
    setCustomFields(snap.custom_fields);
    setFieldValues(snap.values);
    setChecklist(snap.checklist);
    setCancelReason('');
    setInvoiceAmount('');
    setNoCharge(false);
  };

  useEffect(() => {
    if (!openJobNo) return;
    void openJob(openJobNo).then(() => setOpenJobNo(null));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- open once from inspection link
  }, [openJobNo]);

  const populateEditForm = (j: Job) => {
    setForm({
      property_id: j.property_id || 0,
      assigned_contact_id: j.assigned_contact_id,
      start_date: j.start_date || '',
      due_date: j.due_date || '',
      due_time: j.due_time || '',
      estimated_hours: j.estimated_hours ? String(j.estimated_hours) : '',
      priority: j.priority,
      summary: j.summary || '',
      description: j.description,
      reported_by: j.reported_by,
      access: j.access,
      work_order_notes: j.work_order_notes,
      quote_needed: Number(j.quote_needed ?? 1) === 1,
    });
    setFormAssignLabel(j.assigned_name || '');
    const snap = parseJobSnapshot(j.template_snapshot_json);
    setCustomFields(snap.custom_fields);
    setFieldValues(snap.values);
    setChecklist(snap.checklist);
  };

  const startEdit = async () => {
    if (!activeJob) return;
    setEditError('');
    const j = await window.api.jobs.get(activeJob.job_no);
    if (!j) {
      setEditError('Job not found');
      return;
    }
    if (j.status === 5 || j.status === 7) {
      setEditError('This job is closed');
      return;
    }
    setActiveJob(j);
    populateEditForm(j);
    setQuoteEditOpen(false);
    setEditOpen(true);
  };

  const startEditFromList = async (jobNo: number, e?: React.MouseEvent) => {
    e?.stopPropagation();
    setEditError('');
    try {
      const j = await window.api.jobs.get(jobNo);
      if (!j) {
        setEditError('Job not found');
        return;
      }
      if (j.status === 5 || j.status === 7) {
        setEditError('This job is closed');
        return;
      }
      setActiveJob(j);
      populateEditForm(j);
      setQuoteEditOpen(false);
      setEditOpen(true);
    } catch (err) {
      setEditError(err instanceof Error ? err.message : 'Could not open job');
    }
  };

  const openDeleteDialog = async (jobNo: number, summary: string, e?: React.MouseEvent) => {
    e?.stopPropagation();
    setDeleteError('');
    setDeleteLinks([]);
    setDeleteTyped('');
    setDeleteJobNo(jobNo);
    setDeleteJobSummary(summary);
    try {
      const assessment = await window.api.jobs.assessDelete(jobNo);
      setDeleteBlocked(!assessment.can_delete);
      setDeleteLinks(assessment.links);
      if (!assessment.can_delete && assessment.message) {
        setDeleteError(assessment.message);
      }
      setDeleteOpen(true);
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : 'Could not check job');
      setDeleteOpen(true);
    }
  };

  const confirmDeleteJob = async () => {
    if (!deleteJobNo) return;
    setDeleteError('');
    try {
      const res = await window.api.jobs.delete(deleteJobNo, deleteTyped.trim());
      if (!res.ok) {
        if (res.error?.includes('Admin sign in')) {
          const pwd = window.prompt('Admin password required to delete a job');
          if (!pwd) {
            setDeleteError('Admin sign in required');
            return;
          }
          const login = await window.api.auth.adminLogin(pwd);
          if (!login.ok) {
            setDeleteError('Wrong admin password');
            return;
          }
          const retry = await window.api.jobs.delete(deleteJobNo, deleteTyped.trim());
          if (!retry.ok) {
            setDeleteError(retry.error || 'Could not delete job');
            if (retry.links?.length) setDeleteLinks(retry.links);
            return;
          }
        } else {
          setDeleteError(res.error || 'Could not delete job');
          if (res.links?.length) setDeleteLinks(res.links);
          return;
        }
      }
      setDeleteOpen(false);
      setActiveJob(null);
      bumpRefresh();
      showToast(`Job #${deleteJobNo} deleted`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not delete job';
      if (/Admin sign in/i.test(msg)) {
        setDeleteError('Admin sign in required. Open Admin and sign in, then try again.');
      } else {
        setDeleteError(msg);
      }
    }
  };

  const closeEdit = () => {
    setEditOpen(false);
    setEditError('');
    if (activeJob) {
      const snap = parseJobSnapshot(activeJob.template_snapshot_json);
      setCustomFields(snap.custom_fields);
      setFieldValues(snap.values);
      setChecklist(snap.checklist);
    }
  };

  const openQuoteEdit = () => {
    if (!activeJob) return;
    const exclusive = activeJob.quote_price_mode === 'exclusive';
    const cents = exclusive ? activeJob.quote_net_cents : activeJob.quote_total_cents;
    setQuoteEditAmount(cents ? String(cents / 100) : '');
    setQuoteEditInc(!exclusive);
    setQuoteEditOpen(true);
  };

  const saveQuoteEdit = async () => {
    if (!activeJob) return;
    const cents = Math.round(Number(quoteEditAmount || 0) * 100);
    if (!(cents > 0)) {
      showToast('Type the quote amount');
      return;
    }
    if (activeJob.status >= 2) {
      const ok = window.confirm('The client approved the old amount. Change it?');
      if (!ok) return;
    }
    try {
      const res = await window.api.jobs.updateQuote(activeJob.job_no, {
        quote_amount_cents: cents,
        quote_price_mode: quoteEditInc ? 'inclusive' : 'exclusive',
      });
      if (!res.ok) {
        showToast(res.error || 'Could not save quote');
        return;
      }
      setQuoteEditOpen(false);
      bumpRefresh();
      await openJob(activeJob.job_no);
      showToast('Quote saved');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not save quote');
    }
  };

  const saveEdit = async () => {
    if (!activeJob) return;
    const snap = parseJobSnapshot(activeJob.template_snapshot_json);
    const res = await window.api.jobs.update(activeJob.job_no, {
      ...form,
      property_id: form.property_id || null,
      estimated_hours: Number(form.estimated_hours || 0),
      quote_needed: form.quote_needed ? 1 : 0,
      template_snapshot_json: JSON.stringify(
        buildJobSnapshot(
          {
            name: snap.name || activeJob.template_name,
            job_type: snap.job_type,
            custom_fields: customFields,
            checklist,
          },
          fieldValues,
          checklist
        )
      ),
    });
    if (!res.ok) {
      setEditError(res.error || 'Could not save job');
      return;
    }
    if (res.warnings?.length) showToast(res.warnings.join(' '));
    setEditOpen(false);
    bumpRefresh();
    await openJob(activeJob.job_no);
    showToast('Job saved');
  };

  const saveChecklist = async (next: JobChecklistItem[]) => {
    if (!activeJob) return;
    setChecklist(next);
    const snap = parseJobSnapshot(activeJob.template_snapshot_json);
    const res = await window.api.jobs.update(activeJob.job_no, {
      template_snapshot_json: JSON.stringify(
        buildJobSnapshot(
          {
            name: snap.name || activeJob.template_name,
            job_type: snap.job_type,
            custom_fields: customFields,
            checklist: next,
          },
          fieldValues,
          next
        )
      ),
    });
    if (!res.ok) showToast(res.error || 'Could not save checklist');
    else await openJob(activeJob.job_no);
  };

  const advance = async () => {
    if (!activeJob) return;
    const s = activeJob.status;
    const payload: Record<string, unknown> = {};
    if (s === 0) {
      const cents = Math.round(Number(quote || 0) * 100);
      if (!(cents > 0)) {
        showToast('Type the quote amount');
        return;
      }
      payload.quote_amount_cents = cents;
      payload.quote_price_mode = taxInc ? 'inclusive' : 'exclusive';
    }
    if (s === 2) {
      if (!assignId) {
        showToast('Choose who does the job');
        return;
      }
      payload.assigned_contact_id = assignId;
      payload.due_date = jobDate;
      payload.due_time = jobTime;
    }
    if (s === 3) {
      payload.completion_report = report;
      const cents = Math.round(Number(cost || 0) * 100);
      if (Number.isFinite(cents) && cents >= 0) {
        payload.cost_cents = cents;
      }
    }
    if (s === 4 && Number(activeJob.quote_needed ?? 1) === 0) {
      if (noCharge) payload.no_charge = true;
      else {
        const cents = Math.round(Number(invoiceAmount || 0) * 100);
        if (!(cents > 0)) {
          showToast('Type the invoice amount or choose No charge');
          return;
        }
        payload.invoice_amount_cents = cents;
        payload.quote_price_mode = taxInc ? 'inclusive' : 'exclusive';
      }
    }
    const res = await window.api.jobs.advance(activeJob.job_no, payload);
    if (!res.ok) {
      showToast(res.error || 'Could not advance');
      return;
    }
    if (res.warnings?.length) showToast(res.warnings.join(' '));
    setActiveJob(null);
    bumpRefresh();
    showToast(
      s === 4
        ? noCharge && Number(activeJob.quote_needed ?? 1) === 0
          ? 'Job closed with no charge'
          : 'Draft invoice created in Accounts'
        : 'Step updated'
    );
  };

  const createJob = async (andOpen = false) => {
    const selected = presets.find((p) => p.id === selectedPreset);
    const res = await window.api.jobs.create({
      ...form,
      business_id: activeBusinessId,
      property_id: form.property_id || null,
      estimated_hours: Number(form.estimated_hours || 0),
      quote_needed: form.quote_needed ? 1 : 0,
      template_id: selectedPreset || null,
      template_name: selected?.name || '',
      template_snapshot_json: selected
        ? JSON.stringify(
            buildJobSnapshot(
              {
                id: selected.id,
                name: selected.name,
                job_type: selected.job_type,
                custom_fields: customFields,
                checklist,
              },
              fieldValues,
              checklist
            )
          )
        : '',
    });
    if (!res.ok) {
      showToast(res.error || 'Could not create');
      return;
    }
    if (res.warnings?.length) showToast(res.warnings.join(' '));
    setNewOpen(false);
    setSelectedPreset(0);
    setCustomFields([]);
    setFieldValues({});
    setChecklist([]);
    bumpRefresh();
    showToast(
      res.job?.status === 3
        ? 'Job created as Assigned'
        : res.job?.status === 2
          ? 'Job created as Approved'
          : 'Job created as Reported'
    );
    if (andOpen && res.job) {
      await openJob(res.job.job_no);
    }
  };

  const applyPreset = (presetId: number) => {
    if (
      selectedPreset &&
      presetId !== selectedPreset &&
      templateFieldsWereTyped(fieldValues, checklist)
    ) {
      const ok = window.confirm(
        'Switching template replaces the custom fields and checklist. Continue?'
      );
      if (!ok) return;
    }
    const defaults = emptyForm();
    const resetKeys: Array<keyof JobFormState> = [
      'priority',
      'summary',
      'description',
      'access',
      'reported_by',
      'work_order_notes',
      'quote_needed',
      'estimated_hours',
    ];
    const next = { ...form };
    for (const key of resetKeys) {
      if (templateFilled[key] !== undefined && form[key] === templateFilled[key]) {
        (next[key] as JobFormState[typeof key]) = defaults[key];
      }
    }
    const filled: Partial<JobFormState> = {};
    if (presetId) {
      const p = presets.find((x) => x.id === presetId);
      if (p) {
        const pl = p.payload;
        const templateSummary = String(pl.summary || '').trim();
        if (!next.summary.trim() && templateSummary && templateSummary !== p.name) {
          next.summary = templateSummary;
          filled.summary = templateSummary;
        }
        const priority = String(p.default_priority || pl.priority || '');
        if (priority && next.priority === defaults.priority) {
          next.priority = priority;
          filled.priority = priority;
        }
        const description = String(pl.description || '');
        if (description && !next.description.trim()) {
          next.description = description;
          filled.description = description;
        }
        const access = String(pl.access || '');
        if (access && !next.access) {
          next.access = access;
          filled.access = access;
        }
        const reportedBy = String(pl.reported_by || '');
        if (reportedBy && !next.reported_by) {
          next.reported_by = reportedBy;
          filled.reported_by = reportedBy;
        }
        const notes = String(pl.work_order_notes || '');
        if (notes && !next.work_order_notes.trim()) {
          next.work_order_notes = notes;
          filled.work_order_notes = notes;
        }
        const quoteNeeded = p.quote_needed == null ? true : Number(p.quote_needed) === 1;
        if (next.quote_needed === defaults.quote_needed) {
          next.quote_needed = quoteNeeded;
          filled.quote_needed = quoteNeeded;
        }
        const hours = p.estimated_hours ? String(p.estimated_hours) : '';
        if (hours && !next.estimated_hours) {
          next.estimated_hours = hours;
          filled.estimated_hours = hours;
        }
      }
    }
    setForm(next);
    setTemplateFilled(filled);
    setSelectedPreset(presetId);
    if (!presetId) {
      setCustomFields([]);
      setFieldValues({});
      setChecklist([]);
      return;
    }
    const p = presets.find((x) => x.id === presetId);
    if (!p) return;
    const fields = normalizeCustomFields(p.custom_fields);
    const items = normalizeChecklist(p.checklist);
    setCustomFields(fields);
    setFieldValues(emptyFieldValues(fields));
    setChecklist(items.map((item) => ({ ...item, done: false })));
  };

  return (
    <>
      <div className="row">
        <h1 className="ti" style={{ margin: 0 }}>
          Jobs
        </h1>
        <StatBoxes
          items={[
            {
              value: count(0),
              label: 'reported',
              colour: 'o',
              onClick: () => setTab('jb', 'Reported'),
            },
            {
              value: count(1),
              label: 'quoted',
              colour: 'b',
              onClick: () => setTab('jb', 'Quoted'),
            },
            {
              value: count(2),
              label: 'approved',
              colour: 't',
              onClick: () => setTab('jb', 'Approved'),
            },
            {
              value: count(3),
              label: 'assigned',
              colour: 'p',
              onClick: () => setTab('jb', 'Assigned'),
            },
            {
              value: count(4),
              label: 'finished',
              colour: 'g',
              onClick: () => setTab('jb', 'Finished'),
            },
          ]}
        />
      </div>
      <div className="row">
        <button
          type="button"
          className="b pl"
          onClick={() => {
            setForm(emptyForm());
            setFormAssignLabel('');
            setSelectedPreset(0);
            setTemplateFilled({});
            setCustomFields([]);
            setFieldValues({});
            setChecklist([]);
            setNewOpen(true);
          }}
        >
          + New Job
        </button>
        <button type="button" className="b ol" onClick={() => setTemplatesOpen(true)}>
          Templates
        </button>
      </div>
      <Tabs
        items={['Active', 'Reported', 'Quoted', 'Approved', 'Assigned', 'Finished', 'Closed', 'On hold', 'Cancelled']}
        active={tab}
        onChange={(v) => setTab('jb', v)}
      />
      <div className="row">
        <span className="sp" />
        <input
          className="in"
          style={{ width: 200 }}
          placeholder="Search jobs..."
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
      </div>
      {filtered.length ? (
        <>
          <DataTable
            headers={[
              'Job #',
              'Summary',
              'Property',
              'Client',
              'Assigned',
              'Due',
              'Priority',
              'Status',
              '>Quote',
              '',
            ]}
            rows={filtered.map((j) => ({
              key: j.job_no,
              onClick: () => void openJob(j.job_no),
              cells: [
                j.job_no,
                j.summary || '–',
                j.property_address?.split(',')[0] || '–',
                j.client_name || '–',
                j.assigned_name || <span className="mu">Unassigned</span>,
                formatJobDue(j.due_date, j.due_time),
                <Pill key="p" label={j.priority} />,
                <Pill key="s" label={JOB_STATUSES[j.status] || 'Unknown'} />,
                j.quote_total_cents ? formatMoney(j.quote_total_cents) : '–',
                <span key="acts" style={{ display: 'flex', gap: 4 }} onClick={(e) => e.stopPropagation()}>
                  {j.status !== 5 && j.status !== 7 ? (
                    <>
                      <button
                        type="button"
                        className="b ol"
                        onClick={(e) => void startEditFromList(j.job_no, e)}
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        className="b ol"
                        onClick={(e) => void openDeleteDialog(j.job_no, j.summary || '', e)}
                      >
                        Delete
                      </button>
                    </>
                  ) : (
                    <span className="mu">–</span>
                  )}
                </span>,
              ],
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
      ) : (
        <div className="em">
          No {tab} jobs
          <br />
          <small>Select a different filter or reset your filters to see your {tab} jobs</small>
        </div>
      )}

      {newOpen ? (
        <Modal
          title="New Job"
          onClose={() => setNewOpen(false)}
          width={860}
          footer={
            <>
              <button type="button" className="b ol" onClick={() => setNewOpen(false)}>
                Don’t Save
              </button>
              <button type="button" className="b ol" onClick={() => void createJob(true)}>
                Save & Open
              </button>
              <button type="button" className="b bl" onClick={() => void createJob()}>
                Save
              </button>
            </>
          }
        >
          <JobFormFields
            form={form}
            setForm={setForm}
            properties={properties}
            formAssignLabel={formAssignLabel}
            setFormAssignLabel={setFormAssignLabel}
            loadAssignees={loadAssignees}
            customFields={customFields}
            fieldValues={fieldValues}
            setFieldValues={setFieldValues}
            checklist={checklist}
            setChecklist={setChecklist}
            templateSelect={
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
            }
          />
        </Modal>
      ) : null}

      {editOpen && activeJob ? (
        <Modal
          title={`Edit job #${activeJob.job_no}`}
          onClose={closeEdit}
          width={860}
          footer={
            <>
              <button type="button" className="b ol" onClick={closeEdit}>
                Don’t Save
              </button>
              <button type="button" className="b bl" onClick={() => void saveEdit()}>
                Save
              </button>
            </>
          }
        >
          {editError ? (
            <p className="or2" role="alert" style={{ marginTop: 0 }}>
              {editError}
            </p>
          ) : null}
          <JobFormFields
            form={form}
            setForm={setForm}
            properties={properties}
            formAssignLabel={formAssignLabel}
            setFormAssignLabel={setFormAssignLabel}
            loadAssignees={loadAssignees}
            customFields={customFields}
            fieldValues={fieldValues}
            setFieldValues={setFieldValues}
            checklist={checklist}
            setChecklist={setChecklist}
          />
        </Modal>
      ) : null}

      {editError && !editOpen ? (
        <p className="or2" role="alert" style={{ margin: '8px 0' }}>
          {editError}
        </p>
      ) : null}

      {deleteOpen ? (
        <Modal
          title={deleteBlocked ? `Cannot delete job #${deleteJobNo}` : `Delete job #${deleteJobNo}`}
          onClose={() => {
            setDeleteOpen(false);
            setDeleteError('');
            setDeleteLinks([]);
          }}
          width={520}
          footer={
            deleteBlocked ? (
              <button type="button" className="b ol" onClick={() => setDeleteOpen(false)}>
                Close
              </button>
            ) : (
              <>
                <button type="button" className="b ol" onClick={() => setDeleteOpen(false)}>
                  Cancel
                </button>
                <button type="button" className="b bl" onClick={() => void confirmDeleteJob()}>
                  Delete job
                </button>
              </>
            )
          }
        >
          {deleteBlocked ? (
            <>
              <p>{deleteError || 'This job cannot be deleted.'}</p>
              {deleteLinks.length ? (
                <ul style={{ margin: '8px 0', paddingLeft: 20 }}>
                  {deleteLinks.map((link) => (
                    <li key={link}>{link}</li>
                  ))}
                </ul>
              ) : null}
              <p className="mu">
                Use <b>Cancel job</b> on the job detail screen to close the job without removing
                linked records.
              </p>
            </>
          ) : (
            <>
              <p>
                Delete job #{deleteJobNo}
                {deleteJobSummary ? ` – ${deleteJobSummary}` : ''}? Job photos will be removed.
                This cannot be undone and the job number will not be reused.
              </p>
              <FieldRow label="Type job number to confirm">
                <input
                  className="in"
                  aria-label="Confirm job number"
                  value={deleteTyped}
                  onChange={(e) => setDeleteTyped(e.target.value)}
                  placeholder={String(deleteJobNo)}
                />
              </FieldRow>
              {deleteError ? (
                <p className="or2" role="alert">
                  {deleteError}
                </p>
              ) : null}
              {deleteLinks.length ? (
                <ul className="or2" style={{ paddingLeft: 20 }}>
                  {deleteLinks.map((link) => (
                    <li key={link}>{link}</li>
                  ))}
                </ul>
              ) : null}
            </>
          )}
        </Modal>
      ) : null}

      {templatesOpen ? (
        <JobTemplatesModal
          businessId={activeBusinessId}
          templates={presets}
          onClose={() => setTemplatesOpen(false)}
          onChanged={async () => {
            setPresets((await window.api.jobs.listPresets(activeBusinessId)) as JobTemplateRow[]);
          }}
          showToast={showToast}
        />
      ) : null}

      {activeJob && !editOpen ? (
        <Modal
          title={`Job #${activeJob.job_no} – ${activeJob.summary || '–'}`}
          onClose={() => setActiveJob(null)}
          width={640}
          footer={
            <button type="button" className="b ol" onClick={() => setActiveJob(null)}>
              Close
            </button>
          }
        >
          <p>
            {JOB_STATUSES.slice(0, 6).map((x, i) => (
              <span
                key={x}
                className={`b ${activeJob.status <= 5 && i <= activeJob.status ? 'bl' : 'ol'}`}
                style={{ cursor: 'default', marginRight: 4 }}
              >
                {x}
              </span>
            ))}
          </p>
          <table className="kv">
            <tbody>
              <tr>
                <td>Property</td>
                <td>{activeJob.property_address || '–'}</td>
              </tr>
              <tr>
                <td>Client</td>
                <td>{activeJob.client_name || '–'}</td>
              </tr>
              <tr>
                <td>Priority</td>
                <td>{activeJob.priority}</td>
              </tr>
              <tr>
                <td>Due</td>
                <td>{formatJobDue(activeJob.due_date, activeJob.due_time)}</td>
              </tr>
              <tr>
                <td>Branch</td>
                <td>{biz?.name}</td>
              </tr>
              <tr>
                <td>Quote</td>
                <td>
                  {activeJob.quote_total_cents
                    ? formatMoney(activeJob.quote_total_cents)
                    : '–'}
                  {activeJob.quote_total_cents > 0 &&
                  (activeJob.status === 1 ||
                    activeJob.status === 2 ||
                    activeJob.status === 3 ||
                    activeJob.status === 4) ? (
                    <button
                      type="button"
                      className="b ol"
                      style={{ marginLeft: 8 }}
                      onClick={openQuoteEdit}
                    >
                      Edit quote
                    </button>
                  ) : null}
                </td>
              </tr>
            </tbody>
          </table>
          {activeJob.work_order_notes?.trim() ? (
            <p>
              <b>Job notes:</b> {activeJob.work_order_notes}
            </p>
          ) : null}
          {activeJob.inspection_task_no ? (
            <p>
              <button
                type="button"
                className="lk"
                onClick={() => {
                  setOpenInspectionNo(activeJob.inspection_task_no || null);
                  navigate('tsk');
                }}
              >
                Inspection #{activeJob.inspection_task_no}
              </button>
            </p>
          ) : null}
          {customFields.length ? (
            <>
              <h2 className="sc">Template fields</h2>
              {customFields.map((field) => (
                <p key={field.id}>
                  <b>{field.label}:</b> {fieldValues[field.id] || '–'}
                </p>
              ))}
            </>
          ) : null}
          {checklist.length ? (
            <>
              <h2 className="sc">Checklist</h2>
              {checklist.map((item) => (
                <p key={item.id}>
                  <label>
                    <input
                      type="checkbox"
                      checked={Boolean(item.done)}
                      disabled={activeJob.status === 5 || activeJob.status === 7}
                      onChange={(e) =>
                        void saveChecklist(
                          checklist.map((row) =>
                            row.id === item.id ? { ...row, done: e.target.checked } : row
                          )
                        )
                      }
                    />{' '}
                    {item.text}
                  </label>
                </p>
              ))}
            </>
          ) : null}
          {(activeJob as Job & { photo_rows?: Array<{ id: number; file_path: string; kind: string }> })
            .photo_rows?.length ? (
            <>
              <h2 className="sc">Before photos</h2>
              {(
                activeJob as Job & {
                  photo_rows: Array<{ id: number; file_path: string; kind: string }>;
                }
              ).photo_rows
                .filter((photo) => photo.kind !== 'after')
                .map((photo) => (
                  <p key={photo.id}>
                    <button
                      type="button"
                      className="b ol"
                      onClick={async () => {
                        const res = await window.api.jobs.openPhoto(photo.id);
                        if (!res.ok) showToast(res.error || 'Could not open photo');
                      }}
                    >
                      Open {photo.file_path.split(/[/\\]/).pop()}
                    </button>
                  </p>
                ))}
              <h2 className="sc">After photos</h2>
              {(
                activeJob as Job & {
                  photo_rows: Array<{ id: number; file_path: string; kind: string }>;
                }
              ).photo_rows
                .filter((photo) => photo.kind === 'after')
                .map((photo) => (
                  <p key={photo.id}>
                    <button
                      type="button"
                      className="b ol"
                      onClick={async () => {
                        const res = await window.api.jobs.openPhoto(photo.id);
                        if (!res.ok) showToast(res.error || 'Could not open photo');
                      }}
                    >
                      Open {photo.file_path.split(/[/\\]/).pop()}
                    </button>
                  </p>
                ))}
            </>
          ) : null}
          {activeJob.status !== 5 && activeJob.status !== 7 ? (
            <div className="row" style={{ marginBottom: 8 }}>
              <button type="button" className="b ol" onClick={() => void startEdit()}>
                Edit
              </button>
              <button
                type="button"
                className="b ol"
                onClick={() =>
                  void openDeleteDialog(activeJob.job_no, activeJob.summary || '')
                }
              >
                Delete
              </button>
              {activeJob.status === 6 ? (
                <button
                  type="button"
                  className="b ol"
                  onClick={async () => {
                    const res = await window.api.jobs.resume(activeJob.job_no);
                    if (!res.ok) {
                      showToast(res.error || 'Could not resume');
                      return;
                    }
                    bumpRefresh();
                    await openJob(activeJob.job_no);
                  }}
                >
                  Resume
                </button>
              ) : (
                <button
                  type="button"
                  className="b ol"
                  onClick={async () => {
                    const res = await window.api.jobs.hold(activeJob.job_no);
                    if (!res.ok) {
                      showToast(res.error || 'Could not put on hold');
                      return;
                    }
                    bumpRefresh();
                    await openJob(activeJob.job_no);
                  }}
                >
                  On hold
                </button>
              )}
            </div>
          ) : null}
          {activeJob.status !== 5 && activeJob.status !== 7 ? (
            <FieldRow label="Cancel reason">
              <div className="row">
                <input
                  className="in"
                  style={{ flex: 1 }}
                  value={cancelReason}
                  onChange={(e) => setCancelReason(e.target.value)}
                />
                <button
                  type="button"
                  className="b ol"
                  onClick={async () => {
                    const linked = (
                      activeJob as Job & { linked_bills?: Array<{ bill_no: number }> }
                    ).linked_bills;
                    if (linked?.length) {
                      const ok = window.confirm(
                        'This job has linked bills. Cancelling keeps the bills. Continue?'
                      );
                      if (!ok) return;
                    }
                    const res = await window.api.jobs.cancel(activeJob.job_no, cancelReason);
                    if (!res.ok) {
                      showToast(res.error || 'Could not cancel');
                      return;
                    }
                    if (res.warning) showToast(res.warning);
                    bumpRefresh();
                    setActiveJob(null);
                  }}
                >
                  Cancel job
                </button>
              </div>
            </FieldRow>
          ) : null}
          <h2 className="sc">Next step</h2>
          {activeJob.status === 0 ? (
            <>
              <FieldRow label="Quote amount">
                <NonNegativeInput ariaLabel="Quote amount" value={quote} onValue={setQuote} />
              </FieldRow>
              <p>
                <label>
                  <input
                    type="checkbox"
                    checked={taxInc}
                    onChange={(e) => setTaxInc(e.target.checked)}
                  />{' '}
                  Tax inc
                </label>
              </p>
              <button type="button" className="b bl" onClick={() => void advance()}>
                Send quote
              </button>
            </>
          ) : null}
          {activeJob.status === 1 ? (
            <>
              <p className="mu">
                Waiting for the client to answer the quote of{' '}
                {formatMoney(activeJob.quote_total_cents)}.
              </p>
              <button type="button" className="b bl" onClick={() => void advance()}>
                Mark approved
              </button>
            </>
          ) : null}
          {activeJob.status === 2 ? (
            <>
              <FieldRow label="Assign to">
                <AsyncSelect
                  value={assignId || null}
                  selectedLabel={assignLabel}
                  placeholder="Choose who does the job"
                  loadPage={loadAssignees}
                  onChange={(id, item) => {
                    setAssignId(id != null ? Number(id) : 0);
                    setAssignLabel(item?.label || '');
                  }}
                />
              </FieldRow>
              <FieldRow label="Job date">
                <DateField
                  ariaLabel="Job date"
                  value={jobDate}
                  onChange={(next) => {
                    setJobDate(next);
                    if (!next) setJobTime('');
                  }}
                />
              </FieldRow>
              <FieldRow label="Due time">
                <input
                  className="in"
                  type="time"
                  aria-label="Due time"
                  disabled={!jobDate}
                  value={jobTime}
                  onChange={(e) => setJobTime(e.target.value)}
                />
              </FieldRow>
              <button type="button" className="b bl" onClick={() => void advance()}>
                Assign
              </button>
              <p className="mu">Assigning creates a task and puts the job on the calendar.</p>
            </>
          ) : null}
          {activeJob.status === 3 ? (
            <>
              <p>
                Assigned to <b>{activeJob.assigned_name}</b>, due{' '}
                {formatJobDue(activeJob.due_date, activeJob.due_time)}.
              </p>
              <textarea
                className="in"
                placeholder="Completion report (what was done)"
                value={report}
                onChange={(e) => setReport(e.target.value)}
              />
              <FieldRow label="Job cost ($)">
                <NonNegativeInput ariaLabel="Job cost" value={cost} onValue={setCost} />
              </FieldRow>
              <p className="mu">Defaults to the total of bills linked to this job.</p>
              <br />
              <button type="button" className="b bl" onClick={() => void advance()}>
                Mark finished
              </button>
            </>
          ) : null}
          {activeJob.status === 4 ? (
            Number(activeJob.quote_needed ?? 1) === 0 ? (
              <>
                <p>Finished. Ask for the invoice amount, or close with no charge.</p>
                <p>
                  <label>
                    <input
                      type="checkbox"
                      checked={noCharge}
                      onChange={(e) => setNoCharge(e.target.checked)}
                    />{' '}
                    No charge
                  </label>
                </p>
                {noCharge ? null : (
                  <>
                    <FieldRow label="Invoice amount">
                      <NonNegativeInput
                        ariaLabel="Invoice amount"
                        value={invoiceAmount}
                        onValue={setInvoiceAmount}
                      />
                    </FieldRow>
                    <p>
                      <label>
                        <input
                          type="checkbox"
                          checked={taxInc}
                          onChange={(e) => setTaxInc(e.target.checked)}
                        />{' '}
                        GST included
                      </label>
                    </p>
                  </>
                )}
                <button type="button" className="b bl" onClick={() => void advance()}>
                  {noCharge ? 'Close with no charge' : 'Close and create invoice'}
                </button>
              </>
            ) : (
              <>
                <p>Finished. Ready to invoice {formatMoney(activeJob.quote_total_cents)}.</p>
                <button type="button" className="b bl" onClick={() => void advance()}>
                  Close and create invoice
                </button>
              </>
            )
          ) : null}
          {(activeJob as Job & { warnings?: string[] }).warnings?.length ? (
            <p className="mu">{(activeJob as Job & { warnings: string[] }).warnings.join(' ')}</p>
          ) : null}
          {activeJob.status === 5 ? (
            <>
              <p className="mu">This job is closed.</p>
              {(activeJob as Job & { linked_invoice?: { number: string } | null }).linked_invoice ? (
                <p>
                  <button
                    type="button"
                    className="b ol"
                    onClick={() => {
                      const number = (
                        activeJob as Job & { linked_invoice: { number: string } }
                      ).linked_invoice.number;
                      setAccSub('inv');
                      setAccView({ kind: 'addInvoice', editInvoiceNumber: number });
                    }}
                  >
                    Invoice{' '}
                    {
                      (activeJob as Job & { linked_invoice: { number: string } }).linked_invoice
                        .number
                    }
                  </button>
                </p>
              ) : null}
              {(
                activeJob as Job & {
                  linked_bills?: Array<{ bill_no: number }>;
                }
              ).linked_bills?.map((bill) => (
                <p key={bill.bill_no}>
                  <button
                    type="button"
                    className="b ol"
                    onClick={() => {
                      setAccSub('bl');
                      setAccView({ kind: 'addBill', replaceBillNo: bill.bill_no });
                    }}
                  >
                    Bill #{bill.bill_no}
                  </button>
                </p>
              ))}
            </>
          ) : null}
          {activeJob.status === 6 ? <p className="mu">This job is on hold.</p> : null}
          {activeJob.status === 7 ? (
            <p className="mu">
              This job is cancelled
              {activeJob.cancel_reason ? `: ${activeJob.cancel_reason}` : '.'}
            </p>
          ) : null}
        </Modal>
      ) : null}

      {quoteEditOpen && activeJob ? (
        <Modal
          title={`Edit quote #${activeJob.job_no}`}
          onClose={() => setQuoteEditOpen(false)}
          width={420}
          footer={
            <>
              <button type="button" className="b ol" onClick={() => setQuoteEditOpen(false)}>
                Cancel
              </button>
              <button type="button" className="b bl" onClick={() => void saveQuoteEdit()}>
                Save
              </button>
            </>
          }
        >
          <FieldRow label="Quote amount">
            <NonNegativeInput
              ariaLabel="Quote amount"
              value={quoteEditAmount}
              onValue={setQuoteEditAmount}
            />
          </FieldRow>
          <p>
            <label>
              <input
                type="checkbox"
                checked={quoteEditInc}
                onChange={(e) => setQuoteEditInc(e.target.checked)}
              />{' '}
              GST inclusive
            </label>
          </p>
          {(() => {
            const cents = Math.round(Number(quoteEditAmount || 0) * 100);
            const calc = calcDocumentLine(
              1,
              cents > 0 ? cents : 0,
              Number(settings?.gst_pct ?? 10),
              quoteEditInc ? 'inclusive' : 'exclusive'
            );
            return (
              <table className="kv">
                <tbody>
                  <tr>
                    <td>Net</td>
                    <td>{formatMoney(calc.net_cents)}</td>
                  </tr>
                  <tr>
                    <td>GST</td>
                    <td>{formatMoney(calc.gst_cents)}</td>
                  </tr>
                  <tr>
                    <td>Total</td>
                    <td>{formatMoney(calc.total_cents)}</td>
                  </tr>
                </tbody>
              </table>
            );
          })()}
        </Modal>
      ) : null}
    </>
  );
}

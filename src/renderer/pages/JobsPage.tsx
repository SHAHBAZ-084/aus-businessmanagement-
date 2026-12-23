import React, { useEffect, useMemo, useState } from 'react';
import { formatDateAU, formatMoney, getTodayISO } from '../../shared/calc';
import { JOB_STATUSES, PRIORITIES_JOB } from '../../shared/constants';
import { TABLE_PAGE_SIZE } from '../../shared/paging';
import { Job, Property } from '../../shared/types';
import { AsyncSelect } from '../components/AsyncSelect';
import { contactPickerLabel, makeContactLoadPage } from '../utils/asyncPickers';
import { DataTable } from '../components/DataTable';
import { TablePager } from '../components/TablePager';
import { FieldRow, Modal, Pill, Segmented, StatBoxes, Tabs } from '../components/UI';
import { JobTemplateRow, JobTemplatesModal } from '../components/JobTemplatesModal';
import {
  buildJobSnapshot,
  emptyFieldValues,
  missingRequiredFields,
  normalizeChecklist,
  normalizeCustomFields,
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

  const [jobs, setJobs] = useState<Job[]>([]);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [loadingPage, setLoadingPage] = useState(false);
  const [statusCounts, setStatusCounts] = useState<number[]>([0, 0, 0, 0, 0, 0, 0, 0]);
  const [filter, setFilter] = useState('');
  const [newOpen, setNewOpen] = useState(false);
  const [activeJob, setActiveJob] = useState<Job | null>(null);
  const [properties, setProperties] = useState<Property[]>([]);
  const [assignLabel, setAssignLabel] = useState('');
  const [formAssignLabel, setFormAssignLabel] = useState('');
  const [quote, setQuote] = useState('');
  const [taxInc, setTaxInc] = useState(true);
  const [assignId, setAssignId] = useState(0);
  const [jobDate, setJobDate] = useState(getTodayISO());
  const [report, setReport] = useState('');
  const [cost, setCost] = useState('');
  const [presets, setPresets] = useState<JobTemplateRow[]>([]);
  const [customFields, setCustomFields] = useState<JobCustomField[]>([]);
  const [fieldValues, setFieldValues] = useState<Record<string, string>>({});
  const [checklist, setChecklist] = useState<JobChecklistItem[]>([]);
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [templateName, setTemplateName] = useState('');
  const [selectedPreset, setSelectedPreset] = useState(0);
  const [pendingPhotos, setPendingPhotos] = useState<
    Array<{ fileName: string; fileBytes: Uint8Array }>
  >([]);
  const [form, setForm] = useState({
    property_id: 0,
    assigned_contact_id: null as number | null,
    due_date: '',
    priority: settings?.default_job_priority || 'Medium',
    summary: '',
    description: '',
    reported_by: 'Client',
    access: 'Client',
    work_order_notes: '',
    quote_needed: true,
    estimated_hours: '',
  });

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
    setReport(j?.completion_report || '');
    const billTotal = (j as { linked_bills_total_cents?: number })?.linked_bills_total_cents ?? 0;
    setCost(billTotal ? String(billTotal / 100) : '');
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
    }
    if (s === 3) {
      payload.completion_report = report;
      const cents = Math.round(Number(cost || 0) * 100);
      if (Number.isFinite(cents) && cents >= 0) {
        payload.cost_cents = cents;
      }
    }
    const res = await window.api.jobs.advance(activeJob.job_no, payload);
    if (!res.ok) {
      showToast(res.error || 'Could not advance');
      return;
    }
    setActiveJob(null);
    bumpRefresh();
    showToast(s === 4 ? 'Draft invoice created in Accounts' : 'Step updated');
  };

  const createJob = async (andOpen = false) => {
    if (!form.summary.trim() || !form.property_id) {
      showToast('Choose a property and type a summary');
      return;
    }
    const requiredError = missingRequiredFields(customFields, fieldValues);
    if (requiredError) {
      showToast(requiredError);
      return;
    }
    const selected = presets.find((p) => p.id === selectedPreset);
    const res = await window.api.jobs.create({
      ...form,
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
      photos: pendingPhotos.length ? pendingPhotos : undefined,
    });
    if (!res.ok) {
      showToast(res.error || 'Could not create');
      return;
    }
    setNewOpen(false);
    setPendingPhotos([]);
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
    setSelectedPreset(presetId);
    if (!presetId) {
      setCustomFields([]);
      setFieldValues({});
      setChecklist([]);
      return;
    }
    const p = presets.find((x) => x.id === presetId);
    if (!p) return;
    const pl = p.payload;
    const fields = normalizeCustomFields(p.custom_fields);
    const items = normalizeChecklist(p.checklist);
    setCustomFields(fields);
    setFieldValues(emptyFieldValues(fields));
    setChecklist(items.map((item) => ({ ...item, done: false })));
    setForm((f) => ({
      ...f,
      priority: String(p.default_priority || pl.priority || f.priority),
      summary: String(pl.summary || p.name || f.summary),
      description: String(pl.description || f.description),
      reported_by: String(pl.reported_by || f.reported_by),
      access: String(pl.access || f.access),
      work_order_notes: String(pl.work_order_notes || f.work_order_notes),
      quote_needed: p.quote_needed == null ? true : Number(p.quote_needed) === 1,
      estimated_hours: p.estimated_hours ? String(p.estimated_hours) : f.estimated_hours,
    }));
  };

  const saveAsTemplate = async () => {
    if (!templateName.trim()) {
      showToast('Type a template name');
      return;
    }
    const res = await window.api.jobs.saveTemplate({
      business_id: activeBusinessId,
      name: templateName.trim(),
      default_priority: form.priority,
      estimated_hours: Number(form.estimated_hours || 0),
      quote_needed: form.quote_needed ? 1 : 0,
      custom_fields: customFields,
      checklist: checklist.map((item) => ({ id: item.id, text: item.text })),
      payload: {
        summary: form.summary,
        description: form.description,
        priority: form.priority,
        reported_by: form.reported_by,
        access: form.access,
        work_order_notes: form.work_order_notes,
      },
    });
    if (!res.ok) {
      showToast(res.error || 'Could not save template');
      return;
    }
    setTemplateName('');
    setPresets((await window.api.jobs.listPresets(activeBusinessId)) as JobTemplateRow[]);
    showToast('Template saved');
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
        <button type="button" className="b pl" onClick={() => setNewOpen(true)}>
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
            ]}
            rows={filtered.map((j) => ({
              key: j.job_no,
              onClick: () => void openJob(j.job_no),
              cells: [
                j.job_no,
                j.summary,
                j.property_address?.split(',')[0] || '–',
                j.client_name || '–',
                j.assigned_name || <span className="mu">Unassigned</span>,
                formatDateAU(j.due_date),
                <Pill key="p" label={j.priority} />,
                <Pill key="s" label={JOB_STATUSES[j.status] || 'Unknown'} />,
                j.quote_total_cents ? formatMoney(j.quote_total_cents) : '–',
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
          <div className="cl" style={{ gridTemplateColumns: '1fr 1fr' }}>
            <div>
              <FieldRow label="Property *">
                <select
                  className="in"
                  value={form.property_id || ''}
                  onChange={(e) =>
                    setForm({ ...form, property_id: Number(e.target.value) })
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
              <FieldRow label="Assign to">
                <AsyncSelect
                  value={form.assigned_contact_id}
                  label={formAssignLabel}
                  placeholder="Unassigned"
                  loadPage={loadAssignees}
                  onChange={(id, item) => {
                    setForm({
                      ...form,
                      assigned_contact_id: id != null ? Number(id) : null,
                    });
                    setFormAssignLabel(item?.label || '');
                  }}
                />
              </FieldRow>
              <FieldRow label="Due by">
                <input
                  className="in"
                  type="date"
                  value={form.due_date}
                  onChange={(e) => setForm({ ...form, due_date: e.target.value })}
                />
              </FieldRow>
              <b>Priority *</b>
              <Segmented
                options={[...PRIORITIES_JOB]}
                value={form.priority}
                onChange={(v) => setForm({ ...form, priority: v })}
              />
              <FieldRow label="Quote needed">
                <label>
                  <input
                    type="checkbox"
                    checked={form.quote_needed}
                    onChange={(e) => setForm({ ...form, quote_needed: e.target.checked })}
                  />{' '}
                  Ask for a quote before assigning
                </label>
              </FieldRow>
              <FieldRow label="Summary *">
                <input
                  className="in"
                  value={form.summary}
                  onChange={(e) => setForm({ ...form, summary: e.target.value })}
                />
              </FieldRow>
              <textarea
                className="in"
                placeholder="Description"
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
              />
            </div>
            <div>
              <FieldRow label="Reported by *">
                <select
                  className="in"
                  value={form.reported_by}
                  onChange={(e) => setForm({ ...form, reported_by: e.target.value })}
                >
                  <option>Client</option>
                  <option>Owner</option>
                  <option>Staff</option>
                </select>
              </FieldRow>
              <FieldRow label="Access *">
                <select
                  className="in"
                  value={form.access}
                  onChange={(e) => setForm({ ...form, access: e.target.value })}
                >
                  <option>Client</option>
                  <option>Key held</option>
                  <option>Tenant</option>
                </select>
              </FieldRow>
              <b>Work order notes</b>
              <textarea
                className="in"
                placeholder="Contractor instructions"
                value={form.work_order_notes}
                onChange={(e) => setForm({ ...form, work_order_notes: e.target.value })}
              />
            </div>
          </div>
          {customFields.length ? (
            <>
              <h2 className="sc">Template fields</h2>
              {customFields.map((field) => (
                <FieldRow key={field.id} label={`${field.label}${field.required ? ' *' : ''}`}>
                  {field.type === 'yesno' ? (
                    <select
                      className="in"
                      value={fieldValues[field.id] || ''}
                      onChange={(e) =>
                        setFieldValues({ ...fieldValues, [field.id]: e.target.value })
                      }
                    >
                      <option value="">Select</option>
                      <option value="Yes">Yes</option>
                      <option value="No">No</option>
                    </select>
                  ) : field.type === 'dropdown' ? (
                    <select
                      className="in"
                      value={fieldValues[field.id] || ''}
                      onChange={(e) =>
                        setFieldValues({ ...fieldValues, [field.id]: e.target.value })
                      }
                    >
                      <option value="">Select</option>
                      {(field.options || []).map((opt) => (
                        <option key={opt} value={opt}>
                          {opt}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      className="in"
                      type={field.type === 'number' ? 'number' : field.type === 'date' ? 'date' : 'text'}
                      value={fieldValues[field.id] || ''}
                      onChange={(e) =>
                        setFieldValues({ ...fieldValues, [field.id]: e.target.value })
                      }
                    />
                  )}
                </FieldRow>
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
                      onChange={(e) =>
                        setChecklist(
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
          <FieldRow label="Photos">
            <input
              type="file"
              accept="image/*"
              multiple
              onChange={async (e) => {
                const files = e.target.files;
                if (!files?.length) return;
                const next: Array<{ fileName: string; fileBytes: Uint8Array }> = [];
                for (const f of Array.from(files)) {
                  next.push({
                    fileName: f.name,
                    fileBytes: new Uint8Array(await f.arrayBuffer()),
                  });
                }
                setPendingPhotos((prev) => [...prev, ...next]);
                e.target.value = '';
              }}
            />
            {pendingPhotos.length ? (
              <p className="mu">{pendingPhotos.length} photo(s) attached</p>
            ) : null}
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

      {activeJob ? (
        <Modal
          title={`Job #${activeJob.job_no} – ${activeJob.summary}`}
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
                <td>{activeJob.property_address}</td>
              </tr>
              <tr>
                <td>Client</td>
                <td>{activeJob.client_name}</td>
              </tr>
              <tr>
                <td>Priority</td>
                <td>{activeJob.priority}</td>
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
                </td>
              </tr>
            </tbody>
          </table>
          {(activeJob as Job & { photos?: string[] }).photos?.length ? (
            <>
              <h2 className="sc">Photos</h2>
              <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
                {(activeJob as Job & { photos: string[] }).photos.map((p) => (
                  <span key={p} className="mu" style={{ fontSize: 12 }}>
                    {p.split(/[/\\]/).pop()}
                  </span>
                ))}
              </div>
            </>
          ) : null}
          <h2 className="sc">Next step</h2>
          {activeJob.status === 0 ? (
            <>
              <FieldRow label="Quote amount">
                <input
                  className="in"
                  type="number"
                  value={quote}
                  onChange={(e) => setQuote(e.target.value)}
                />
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
                <input
                  className="in"
                  type="date"
                  value={jobDate}
                  onChange={(e) => setJobDate(e.target.value)}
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
                {formatDateAU(activeJob.due_date)}.
              </p>
              <textarea
                className="in"
                placeholder="Completion report (what was done)"
                value={report}
                onChange={(e) => setReport(e.target.value)}
              />
              <FieldRow label="Job cost ($)">
                <input
                  className="in"
                  type="number"
                  value={cost}
                  onChange={(e) => setCost(e.target.value)}
                />
              </FieldRow>
              <p className="mu">Defaults to the total of bills linked to this job.</p>
              <br />
              <button type="button" className="b bl" onClick={() => void advance()}>
                Mark finished
              </button>
            </>
          ) : null}
          {activeJob.status === 4 ? (
            <>
              <p>Finished. Ready to invoice {formatMoney(activeJob.quote_total_cents)}.</p>
              <button type="button" className="b bl" onClick={() => void advance()}>
                Close and create invoice
              </button>
            </>
          ) : null}
          {activeJob.status === 5 ? <p className="mu">This job is closed.</p> : null}
          {activeJob.status === 6 ? <p className="mu">This job is on hold.</p> : null}
          {activeJob.status === 7 ? (
            <p className="mu">
              This job is cancelled
              {activeJob.cancel_reason ? `: ${activeJob.cancel_reason}` : '.'}
            </p>
          ) : null}
        </Modal>
      ) : null}
    </>
  );
}

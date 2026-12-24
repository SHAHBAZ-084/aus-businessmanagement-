import { ChartAccount, Contact, ContactType } from '../../shared/types';

export type ContactPickerMode = 'owner' | 'company';

export function contactPickerLabel(
  c: Pick<Contact, 'name' | 'folio_code' | 'company'> &
    Partial<Pick<Contact, 'first_name' | 'last_name'>>,
  mode?: ContactPickerMode
): string {
  if (mode === 'company') {
    const company = (c.company || '').trim() || c.name;
    return c.folio_code ? `${company} (${c.folio_code})` : company;
  }
  if (mode === 'owner') {
    const person = `${c.first_name || ''} ${c.last_name || ''}`.trim();
    const label = person || c.name;
    return c.folio_code ? `${label} (${c.folio_code})` : label;
  }
  return c.folio_code ? `${c.name} (${c.folio_code})` : c.name;
}

export function makeContactLoadPage(
  businessId: number,
  opts?: { type?: ContactType; types?: ContactType[]; pickerMode?: ContactPickerMode }
) {
  return async ({ q, cursor }: { q: string; cursor: string | null }) => {
    const mode = opts?.pickerMode;
    const query: Record<string, unknown> = {
      limit: 50,
      cursor,
    };
    if (mode) query.pickerMode = mode;
    if (q.trim()) query.q = q.trim();
    if (opts?.types?.length) query.types = opts.types;
    else if (opts?.type) query.type = opts.type;
    const page = await window.api.contacts.listPage(businessId, query);
    return {
      rows: page.rows.map((c) => ({ id: c.id, label: contactPickerLabel(c, mode) })),
      nextCursor: page.nextCursor,
    };
  };
}

export function makeChartAccountLoadPage(
  businessId: number,
  opts?: { type?: ChartAccount['type'] | ChartAccount['type'][] }
) {
  let cache: ChartAccount[] | null = null;
  let cacheBusinessId: number | null = null;

  return async ({ q, cursor }: { q: string; cursor: string | null }) => {
    if (!cache || cacheBusinessId !== businessId) {
      const all = await window.api.portfolio.listAccounts(businessId);
      const types = opts?.type
        ? Array.isArray(opts.type)
          ? opts.type
          : [opts.type]
        : null;
      cache = types?.length ? all.filter((a) => types.includes(a.type)) : all;
      cacheBusinessId = businessId;
    }
    const needle = q.trim().toLowerCase();
    const filtered = needle
      ? cache.filter((a) => {
          const code = String(a.number);
          const name = (a.name || '').toLowerCase();
          const mnemonic = (a.mnemonic || '').toLowerCase();
          return (
            code.includes(needle) ||
            name.includes(needle) ||
            mnemonic.includes(needle) ||
            `${code} ${name}`.includes(needle) ||
            `${code} — ${name}`.includes(needle)
          );
        })
      : cache;
    const offset = cursor ? Number(cursor) || 0 : 0;
    const limit = 50;
    const slice = filtered.slice(offset, offset + limit);
    return {
      rows: slice.map((a) => ({
        id: a.id,
        label: `${(a.mnemonic || '').trim() || a.number} — ${a.name}`,
      })),
      nextCursor: offset + limit < filtered.length ? String(offset + limit) : null,
    };
  };
}

export function makeJobLoadPage(
  businessId: number,
  opts?: { statusLt?: number; openOnly?: boolean }
) {
  return async ({ q, cursor }: { q: string; cursor: string | null }) => {
    const query: Record<string, unknown> = { limit: 50, cursor };
    if (q.trim()) query.q = q.trim();
    if (opts?.statusLt != null) query.statusLt = opts.statusLt;
    if (opts?.openOnly) query.openOnly = true;
    const page = await window.api.jobs.listPage(businessId, query);
    return {
      rows: page.rows.map((j) => ({
        id: j.job_no,
        label: `#${j.job_no} ${j.summary || '–'}`,
      })),
      nextCursor: page.nextCursor,
    };
  };
}

import { Contact, ContactType } from '../../shared/types';

export function contactPickerLabel(c: Pick<Contact, 'name' | 'folio_code'>): string {
  return c.folio_code ? `${c.name} (${c.folio_code})` : c.name;
}

export function makeContactLoadPage(
  businessId: number,
  opts?: { type?: ContactType; types?: ContactType[] }
) {
  return async ({ q, cursor }: { q: string; cursor: string | null }) => {
    const query: Record<string, unknown> = {
      limit: 50,
      cursor,
    };
    if (q.trim()) query.q = q.trim();
    if (opts?.types?.length) query.types = opts.types;
    else if (opts?.type) query.type = opts.type;
    const page = await window.api.contacts.listPage(businessId, query);
    return {
      rows: page.rows.map((c) => ({ id: c.id, label: contactPickerLabel(c) })),
      nextCursor: page.nextCursor,
    };
  };
}

export function makeJobLoadPage(businessId: number, opts?: { statusLt?: number }) {
  return async ({ q, cursor }: { q: string; cursor: string | null }) => {
    const query: Record<string, unknown> = { limit: 50, cursor };
    if (q.trim()) query.q = q.trim();
    if (opts?.statusLt != null) query.statusLt = opts.statusLt;
    const page = await window.api.jobs.listPage(businessId, query);
    return {
      rows: page.rows.map((j) => ({
        id: j.job_no,
        label: `#${j.job_no} ${j.summary}`,
      })),
      nextCursor: page.nextCursor,
    };
  };
}
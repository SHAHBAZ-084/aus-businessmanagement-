export type FolioDocStatus = 'Pending' | 'Paid';

export type FolioTab =
  | 'Current Transactions'
  | 'All Transactions'
  | 'Pending Bills'
  | 'Paid Bills'
  | 'Pending Invoice';

export interface FolioTabRow {
  type: string;
  status?: FolioDocStatus | null;
}

/** Folio tabs. Current Transactions keeps only rows that still affect the open balance. */
export function folioRowsForTab<T extends FolioTabRow>(rows: T[], tab: string): T[] {
  if (tab === 'Pending Bills') {
    return rows.filter((r) => r.type === 'Bill' && r.status === 'Pending');
  }
  if (tab === 'Paid Bills') {
    return rows.filter((r) => r.type === 'Bill' && r.status === 'Paid');
  }
  if (tab === 'Pending Invoice') {
    return rows.filter((r) => r.type === 'Invoice' && r.status === 'Pending');
  }
  if (tab === 'Current Transactions') {
    return rows.filter(
      (r) => (r.type === 'Bill' || r.type === 'Invoice') && r.status === 'Pending'
    );
  }
  return rows;
}

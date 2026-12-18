export const DEFAULT_PAGE_SIZE = 50;
export const TABLE_PAGE_SIZE = 25;
export const MAX_PAGE_SIZE = 200;

export interface PageQuery {
  limit?: number;
  cursor?: string | null;
  /** 1-based page index for numbered table paging (uses OFFSET). */
  page?: number;
  sort?: string;
  filters?: Record<string, unknown>;
}

export interface PageResult<T> {
  rows: T[];
  nextCursor: string | null;
  /** Total matching rows when using numbered `page` mode */
  total?: number;
  /** Current 1-based page when using numbered `page` mode */
  page?: number;
  pageSize?: number;
}

export function clampLimit(limit?: number): number {
  const n = Number(limit);
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_PAGE_SIZE;
  return Math.min(MAX_PAGE_SIZE, Math.floor(n));
}

export function resolveTablePage(query: PageQuery, defaultSize = TABLE_PAGE_SIZE): {
  useOffset: boolean;
  page: number;
  limit: number;
  offset: number;
} {
  const useOffset = query.page != null && Number(query.page) > 0;
  const limit = clampLimit(query.limit ?? (useOffset ? defaultSize : DEFAULT_PAGE_SIZE));
  const page = useOffset ? Math.max(1, Math.floor(Number(query.page) || 1)) : 1;
  return { useOffset, page, limit, offset: (page - 1) * limit };
}

export function offsetPageResult<T>(
  rows: T[],
  total: number,
  page: number,
  limit: number
): PageResult<T> {
  const safeTotal = Math.max(0, Number(total) || 0);
  const pageCount = Math.max(1, Math.ceil(safeTotal / limit) || 1);
  const safePage = Math.min(Math.max(1, page), pageCount);
  return {
    rows,
    nextCursor: safePage < pageCount ? String(safePage + 1) : null,
    total: safeTotal,
    page: safePage,
    pageSize: limit,
  };
}

export function encodeCursor(parts: Array<string | number | null | undefined>): string {
  return Buffer.from(JSON.stringify(parts), 'utf-8').toString('base64url');
}

export function decodeCursor(cursor: string | null | undefined): unknown[] | null {
  if (!cursor) return null;
  try {
    const raw = Buffer.from(cursor, 'base64url').toString('utf-8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

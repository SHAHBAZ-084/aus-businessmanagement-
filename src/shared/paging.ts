export const DEFAULT_PAGE_SIZE = 50;
export const MAX_PAGE_SIZE = 200;

export interface PageQuery {
  limit?: number;
  cursor?: string | null;
  sort?: string;
  filters?: Record<string, unknown>;
}

export interface PageResult<T> {
  rows: T[];
  nextCursor: string | null;
  /** Optional; only set when caller asked for it */
  total?: number;
}

export function clampLimit(limit?: number): number {
  const n = Number(limit);
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_PAGE_SIZE;
  return Math.min(MAX_PAGE_SIZE, Math.floor(n));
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

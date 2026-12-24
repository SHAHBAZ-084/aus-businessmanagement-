import { describe, expect, it } from 'vitest';
import { formatDateAU, formatDateTimeAU, parseDisplayDate } from '../src/shared/calc';

describe('DD/MM/YY dates', () => {
  it('shows stored ISO dates as DD/MM/YY', () => {
    expect(formatDateAU('2026-12-24')).toBe('24/12/26');
    expect(formatDateAU('2026-01-05')).toBe('05/01/26');
    expect(formatDateTimeAU('2026-12-24 05:35')).toBe('24/12/26 05:35');
  });

  it('parses typed DD/MM/YY and DD/MM/YYYY back to YYYY-MM-DD', () => {
    expect(parseDisplayDate('24/12/26')).toEqual({ ok: true, iso: '2026-12-24' });
    expect(parseDisplayDate('5/1/2026')).toEqual({ ok: true, iso: '2026-01-05' });
    expect(parseDisplayDate('')).toEqual({ ok: true, iso: '' });
  });

  it('rejects invalid dates with a clear error', () => {
    expect(parseDisplayDate('32/01/26')).toEqual({ ok: false, error: 'That date is not valid' });
    expect(parseDisplayDate('29/02/25')).toEqual({ ok: false, error: 'That date is not valid' });
    expect(parseDisplayDate('24-12-26')).toEqual({ ok: false, error: 'Enter the date as DD/MM/YY' });
    expect(parseDisplayDate('2026-12-24')).toEqual({ ok: false, error: 'Enter the date as DD/MM/YY' });
  });
});

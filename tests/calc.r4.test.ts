import { describe, expect, it } from 'vitest';
import {
  calcDocumentLine,
  countWorkingDays,
  formatMoney,
  splitLeaveHoursInPeriod,
} from '../src/shared/calc';

describe('R.4 / R-6–R-8 GST document lines', () => {
  it('R-6 — tax inclusive 4 × $132.00 @ 10% GST', () => {
    const line = calcDocumentLine(4, 13_200, 10, 'inclusive');
    expect(line.net_cents).toBe(48_000);
    expect(line.gst_cents).toBe(4_800);
    expect(line.total_cents).toBe(52_800);
    expect(formatMoney(line.total_cents)).toBe('$528.00');
  });

  it('R-7 — tax exclusive 4 × $120.00 @ 10% GST', () => {
    const line = calcDocumentLine(4, 12_000, 10, 'exclusive');
    expect(line.net_cents).toBe(48_000);
    expect(line.gst_cents).toBe(4_800);
    expect(line.total_cents).toBe(52_800);
  });

  it('R-8 — $100.00 inclusive + $50.00 GST free', () => {
    const a = calcDocumentLine(1, 10_000, 10, 'inclusive');
    const b = calcDocumentLine(1, 5_000, 0, 'exclusive');
    const totals = {
      net_cents: a.net_cents + b.net_cents,
      gst_cents: a.gst_cents + b.gst_cents,
      total_cents: a.total_cents + b.total_cents,
    };
    expect(totals.net_cents).toBe(14_091);
    expect(totals.gst_cents).toBe(909);
    expect(totals.total_cents).toBe(15_000);
    expect(formatMoney(totals.net_cents)).toBe('$140.91');
    expect(formatMoney(totals.gst_cents)).toBe('$9.09');
    expect(formatMoney(totals.total_cents)).toBe('$150.00');
  });
});

describe('R-14 leave working days (demo holidays)', () => {
  const working = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'];
  const holidays = new Set(['2026-12-25', '2026-12-28']);

  it('Mia annual leave 21/12/2026–31/12/2026 → 7 days, 53.20 hours', () => {
    const days = countWorkingDays('2026-12-21', '2026-12-31', working, true, holidays);
    expect(days).toBe(7);
    const hours = days * 7.6;
    expect(hours).toBeCloseTo(53.2, 4);
  });

  it('splitLeaveHoursInPeriod respects pay-period window', () => {
    const h = splitLeaveHoursInPeriod(
      '2026-12-21',
      '2026-12-31',
      '2026-11-24',
      '2026-12-07',
      7.6,
      working,
      true,
      holidays
    );
    expect(h).toBe(0);
  });
});
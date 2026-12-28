import { describe, expect, it } from 'vitest';
import {
  explainZeroPrefillHours,
  periodFarInFutureWarning,
  prefillFatalError,
} from '../src/shared/payrollPrefillFormHints';
import type { WorkPatternRow } from '../src/shared/workPattern';

const emptyPat = (): WorkPatternRow => ({
  id: 1,
  contact_id: 1,
  effective_from: '2026-01-01',
  cycle_weeks: 1,
  is_casual: false,
  pattern: { week1: {}, week2: {} },
});

describe('payroll prefill form hints', () => {
  it('surfaces fatal prefill configuration errors', () => {
    expect(prefillFatalError(['Configure payroll settings first.', 'other'])).toBe(
      'Configure payroll settings first.'
    );
    expect(prefillFatalError(['Saturday note'])).toBeNull();
  });

  it('explains zero hours for casual and default hours', () => {
    expect(
      explainZeroPrefillHours(0, {
        period_start: '2026-12-01',
        period_end: '2026-12-14',
        default_hours: 76,
        start_date: '2026-01-01',
        end_date: '',
        pay_basis: 'Casual',
        active_pattern: { ...emptyPat(), is_casual: true },
      })
    ).toEqual(['Employee is casual — payslip hours are not prefilled.']);

    expect(
      explainZeroPrefillHours(0, {
        period_start: '2026-12-01',
        period_end: '2026-12-14',
        default_hours: 0,
        start_date: '2026-01-01',
        end_date: '',
        pay_basis: 'Hourly',
        active_pattern: null,
      })
    ).toContain('Default hours per pay cycle is 0.');
  });

  it('warns when the period start is far in the future', () => {
    expect(periodFarInFutureWarning('2026-04-01', '2026-01-01', 60)).toMatch(/days in the future/);
    expect(periodFarInFutureWarning('2026-02-01', '2026-01-01', 60)).toBeNull();
  });
});
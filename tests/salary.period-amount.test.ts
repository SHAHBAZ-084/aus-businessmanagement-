import { describe, expect, it } from 'vitest';
import { addDaysISO } from '../src/shared/calc';
import {
  isOneMonthSalaryPeriod,
  periodEndOneMonthFromStart,
  sameDateNextMonthClamped,
} from '../src/shared/salaryPeriod';
import { salaryGrossBreakdown } from '../src/shared/payrollHourlyAmounts';
import { countSalaryWorkingDays } from '../src/shared/salaryWorkingDays';

const ANNUAL_60K = 6_000_000;
const wd = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'];
const emptyHolidays = new Set<string>();

function breakdown(start: string, end: string) {
  return salaryGrossBreakdown({
    period_start: start,
    period_end: end,
    start_date: '2020-01-01',
    end_date: '',
    working_days: wd,
    holiday_dates: emptyHolidays,
    active_pattern: null,
    rateCentsForDate: () => ANNUAL_60K,
  });
}

describe('salary period end default (one month)', () => {
  it('ends day before the same date next month', () => {
    expect(periodEndOneMonthFromStart('2027-01-02')).toBe('2027-02-01');
    expect(isOneMonthSalaryPeriod('2027-01-02', '2027-02-01')).toBe(true);
  });

  it('clamps month-ends (31 Jan → 27 Feb end)', () => {
    expect(sameDateNextMonthClamped('2027-01-31')).toBe('2027-02-28');
    expect(periodEndOneMonthFromStart('2027-01-31')).toBe('2027-02-27');
    expect(isOneMonthSalaryPeriod('2027-01-31', '2027-02-27')).toBe(true);
  });
});

describe('salary gross from annual rate', () => {
  it('$60,000 for 02/01/27–01/02/27 = $5,000.00', () => {
    const b = breakdown('2027-01-02', '2027-02-01');
    expect(b.grossCents).toBe(500_000);
    expect(b.amountLabel).toBe('$5,000.00');
  });

  it('7 days = annual ÷ 52', () => {
    const start = '2027-01-02';
    const end = addDaysISO(start, 6);
    const b = breakdown(start, end);
    expect(b.grossCents).toBe(Math.round(ANNUAL_60K / 52));
  });

  it('14 days = annual ÷ 26', () => {
    const start = '2027-01-02';
    const end = addDaysISO(start, 13);
    const b = breakdown(start, end);
    expect(b.grossCents).toBe(Math.round(ANNUAL_60K / 26));
  });

  it('45-day period = one month plus working days at annual ÷ 260', () => {
    const start = '2027-01-02';
    const end = addDaysISO(start, 44);
    expect(end).toBe('2027-02-15');
    const b = breakdown(start, end);
    const month = Math.round(ANNUAL_60K / 12);
    const daily = ANNUAL_60K / 260;
    const tailStart = addDaysISO(periodEndOneMonthFromStart(start), 1);
    const tailDays = countSalaryWorkingDays({
      period_start: tailStart,
      period_end: end,
      start_date: '2020-01-01',
      end_date: '',
      working_days: wd,
      holiday_dates: emptyHolidays,
      active_pattern: null,
    });
    expect(tailDays).toBe(10);
    const expected = Math.round(month + tailDays * daily);
    expect(b.grossCents).toBe(expected);
  });
});
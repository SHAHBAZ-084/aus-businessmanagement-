import { describe, expect, it } from 'vitest';
import { emptyStoredPayrollSettings } from '../src/shared/payrollSettings';
import { validatePayrollConfig, validateStoredPayrollSettings } from '../src/shared/payrollValidation';
import { ListItem } from '../src/shared/types';

describe('payroll validation', () => {
  it('lists missing global settings', () => {
    const errors = validateStoredPayrollSettings(emptyStoredPayrollSettings());
    expect(errors.some((e) => e.includes('Hours per day'))).toBe(true);
    expect(errors.some((e) => e.includes('Pay cycle'))).toBe(false);
  });

  it('blocks payslip when pay item leave accrual is unset', () => {
    const stored = emptyStoredPayrollSettings();
    Object.assign(stored, {
      hours_per_day: 7.6,
      working_days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
      financial_year_start: '07-01',
      super_pct: 12,
      payg_method: 'manual',
    });
    const payItems: ListItem[] = [
      {
        id: 1,
        list_key: 'pay_items',
        name: 'Ordinary',
        active: 1,
        sort: 1,
        meta_json: JSON.stringify({ multiplier: 1, ote: true }),
      },
    ];
    const res = validatePayrollConfig({
      stored,
      holidayCount: 0,
      payTypes: [
        {
          id: 2,
          list_key: 'pay_types',
          name: 'Hourly',
          active: 1,
          sort: 1,
          meta_json: JSON.stringify({ basis: 'Hourly', loading_pct: 0 }),
        },
      ],
      payItems,
      leaveTypes: [],
    });
    expect(res.warnings.some((w) => w.includes('No public holidays'))).toBe(true);
    expect(res.errors.some((e) => e.includes('leave accrual'))).toBe(true);
  });
});
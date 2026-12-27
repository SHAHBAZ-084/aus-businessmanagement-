import { describe, expect, it } from 'vitest';
import { calcPayg, calcPayslipEngine } from '../src/shared/calc';
import { ListItem, TaxScaleRow } from '../src/shared/types';

const payItems: ListItem[] = [
  {
    id: 1,
    list_key: 'pay_items',
    name: 'Ordinary',
    active: 1,
    sort: 1,
    meta_json: JSON.stringify({
      multiplier: 1,
      ote: true,
      leave_accrual: true,
      show_when_zero: true,
    }),
  },
  {
    id: 2,
    list_key: 'pay_items',
    name: 'Overtime',
    active: 1,
    sort: 2,
    meta_json: JSON.stringify({
      multiplier: 1.5,
      ote: false,
      leave_accrual: false,
      show_when_zero: false,
    }),
  },
];

const leaveTypes: ListItem[] = [
  {
    id: 10,
    list_key: 'leave_types',
    name: 'Annual leave',
    active: 1,
    sort: 1,
    meta_json: JSON.stringify({
      paid: true,
      accrual_amount: 4,
      accrual_unit: 'weeks per year',
      has_balance: true,
      show_on_payslip: true,
      accrual_pay_type_ids: [1],
    }),
  },
  {
    id: 11,
    list_key: 'leave_types',
    name: 'Sick leave',
    active: 1,
    sort: 2,
    meta_json: JSON.stringify({
      paid: true,
      accrual_amount: 10,
      accrual_unit: 'days per year',
      has_balance: true,
      show_on_payslip: false,
      accrual_pay_type_ids: [1],
    }),
  },
];

const settings = {
  hours_per_day: 7.6,
  standard_hours_per_week: 38,
  weeks_per_year: 52,
  super_pct: 12,
  payg_fallback_pct: 20,
};

function slip(overrides: Record<string, unknown> = {}) {
  return calcPayslipEngine({
    payTypeBasis: 'Hourly',
    payTypeLoadingPct: 0,
    employeePayTypeId: 1,
    rateCents: 3000,
    defaultOrdinaryHours: 76,
    hoursByPayItemId: { 1: 76, 2: 4 },
    payItems,
    leaveTypes,
    unpaidLeaveHours: 0,
    paidLeaveHoursForAccrual: 0,
    takenLeaveHoursByTypeId: {},
    openingYtd: { inSameFy: true, grossCents: 0, taxCents: 0, superCents: 0 },
    savedFyYtd: { grossCents: 0, taxCents: 0, superCents: 0, byPayItemId: {} },
    leaveBalanceBeforeByTypeId: {},
    periodDays: 14,
    scaleRows: null,
    extraWithholdingCents: 0,
    paygMethod: 'fallback',
    settings,
    ...overrides,
  });
}

describe('leave accrual hours', () => {
  it('excludes overtime from accrual base', () => {
    const s = slip();
    const annual = s.leave.find((l) => l.leave_type_item_id === 10)!;
    const perHour = 4 / 52;
    expect(annual.accrued).toBeCloseTo(76 * perHour, 3);
  });

  it('adds paid leave: typed 76 with 8h paid leave stays 76', () => {
    const s = slip({ paidLeaveHoursForAccrual: 8, hoursByPayItemId: { 1: 76 } });
    const annual = s.leave.find((l) => l.leave_type_item_id === 10)!;
    const perHour = 4 / 52;
    expect(annual.accrued).toBeCloseTo(76 * perHour, 3);
  });

  it('adds paid leave: typed 68 with 8h paid leave becomes 76', () => {
    const s = slip({ paidLeaveHoursForAccrual: 8, hoursByPayItemId: { 1: 68 } });
    const annual = s.leave.find((l) => l.leave_type_item_id === 10)!;
    const perHour = 4 / 52;
    expect(annual.accrued).toBeCloseTo(76 * perHour, 3);
  });

  it('stores sick leave with show_on_payslip false', () => {
    const s = slip();
    const sick = s.leave.find((l) => l.leave_type_item_id === 11)!;
    expect(sick.show_on_payslip).toBe(false);
    expect(sick.accrued).toBeGreaterThan(0);
  });

  it('casual pay type id does not earn annual leave', () => {
    const s = slip({ employeePayTypeId: 3 });
    const annual = s.leave.find((l) => l.leave_type_item_id === 10)!;
    expect(annual.accrued).toBe(0);
  });
});

describe('hourly unpaid leave', () => {
  it('does not double-deduct when hours already reduced', () => {
    const s = slip({
      unpaidLeaveHours: 8,
      hoursByPayItemId: { 1: 68 },
      paidLeaveHoursForAccrual: 0,
    });
    expect(s.unpaidHoursRemoved).toBe(0);
    expect(s.lines[0].hours).toBe(68);
  });

  it('deducts unpaid from ordinary line when fully typed', () => {
    const s = slip({
      unpaidLeaveHours: 8,
      hoursByPayItemId: { 1: 76 },
    });
    expect(s.unpaidHoursRemoved).toBe(8);
    expect(s.lines[0].hours).toBe(68);
  });
});

describe('PAYG tax scale method', () => {
  const scale: TaxScaleRow[] = [
    { less_than: 500, a: 0, b: 0 },
    { less_than: 2000, a: 0.2, b: 100 },
    { less_than: null, a: 0.3, b: 300 },
  ];

  it('uses scale rows when method is tax_scale', () => {
    const payg = calcPayg({
      grossCents: 266_500,
      periodDays: 14,
      scaleRows: scale,
      extraWithholdingCents: 0,
      fallbackPct: 5,
      paygMethod: 'tax_scale',
    });
    expect(payg.method).toBe('table');
    expect(payg.taxCents).toBeGreaterThan(0);
    expect(payg.taxCents).not.toBe(13_325);
  });

  it('uses fallback % when method is fallback even if scales provided', () => {
    const payg = calcPayg({
      grossCents: 266_500,
      periodDays: 14,
      scaleRows: scale,
      extraWithholdingCents: 0,
      fallbackPct: 20,
      paygMethod: 'fallback',
    });
    expect(payg.method).toBe('fallback');
    expect(payg.taxCents).toBe(53_300);
  });
});
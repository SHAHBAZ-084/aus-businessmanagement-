import { describe, expect, it } from 'vitest';
import { calcPayg, calcPayslipEngine, formatMoney } from '../src/shared/calc';
import { ListItem, TaxScaleRow } from '../src/shared/types';

const payItems: ListItem[] = [
  {
    id: 1,
    list_key: 'pay_items',
    name: 'Permanent Ordinary Hours',
    active: true,
    sort: 1,
    meta_json: JSON.stringify({ multiplier: 1, ote: true, show_when_zero: true }),
  },
  {
    id: 2,
    list_key: 'pay_items',
    name: 'Overtime',
    active: true,
    sort: 2,
    meta_json: JSON.stringify({ multiplier: 1.5, ote: false, show_when_zero: false }),
  },
];

const baseSettings = {
  hours_per_day: 7.6,
  standard_hours_per_week: 38,
  weeks_per_year: 52,
  super_pct: 12,
  payg_fallback_pct: 20,
};

function avaPayslip(scaleRows: TaxScaleRow[] | null) {
  return calcPayslipEngine({
    payTypeBasis: 'Hourly',
    payTypeLoadingPct: 0,
    payTypeLeaveEntitled: true,
    rateCents: 3250,
    defaultHours: 0,
    hoursByPayItemId: { 1: 76, 2: 4 },
    payItems,
    leaveTypes: [],
    unpaidLeaveHours: 0,
    takenLeaveHoursByTypeId: {},
    openingYtd: { inSameFy: true, grossCents: 0, taxCents: 0, superCents: 0 },
    savedFyYtd: {
      grossCents: 0,
      taxCents: 0,
      superCents: 0,
      byPayItemId: {},
    },
    leaveBalanceBeforeByTypeId: {},
    periodDays: 14,
    scaleRows,
    extraWithholdingCents: 0,
    settings: baseSettings,
  });
}

describe('R-11 payslip (Ava, 76h + 4h OT, no PAYG table)', () => {
  it('matches spec gross, PAYG fallback, OTE super, net', () => {
    const slip = avaPayslip(null);
    expect(slip.taxMethod).toBe('fallback');
    expect(slip.grossCents).toBe(266_500);
    expect(slip.oteCents).toBe(247_000);
    expect(slip.taxCents).toBe(53_300);
    expect(slip.superCents).toBe(29_640);
    expect(slip.netCents).toBe(213_200);
    expect(formatMoney(slip.grossCents)).toBe('$2,665.00');
    expect(formatMoney(slip.netCents)).toBe('$2,132.00');
  });
});

describe('R-12 PAYG table (Test scale on Ava)', () => {
  const testScale: TaxScaleRow[] = [
    { less_than: 500, a: 0, b: 0 },
    { less_than: 2000, a: 0.2, b: 100 },
    { less_than: null, a: 0.3, b: 300 },
  ];

  it('x = 1,332.99 → weekly tax $167, fortnight PAYG $334, net $2,331', () => {
    const payg = calcPayg({
      grossCents: 266_500,
      periodDays: 14,
      scaleRows: testScale,
      extraWithholdingCents: 0,
      fallbackPct: 20,
    });
    expect(payg.method).toBe('table');
    expect(payg.taxCents).toBe(33_400);

    const slip = avaPayslip(testScale);
    expect(slip.taxMethod).toBe('table');
    expect(slip.taxCents).toBe(33_400);
    expect(slip.netCents).toBe(233_100);
    expect(formatMoney(slip.netCents)).toBe('$2,331.00');
  });
});

describe('R-13 casual loading', () => {
  it('Casual 25% loading, $30/h, 10 hours → $37.50 rate, $375 gross', () => {
    const slip = calcPayslipEngine({
      payTypeBasis: 'Hourly',
      payTypeLoadingPct: 25,
      payTypeLeaveEntitled: false,
      rateCents: 3000,
      defaultHours: 0,
      hoursByPayItemId: { 1: 10 },
      payItems: [payItems[0]],
      leaveTypes: [],
      unpaidLeaveHours: 0,
      takenLeaveHoursByTypeId: {},
      openingYtd: { inSameFy: true, grossCents: 0, taxCents: 0, superCents: 0 },
      savedFyYtd: { grossCents: 0, taxCents: 0, superCents: 0, byPayItemId: {} },
      leaveBalanceBeforeByTypeId: {},
      periodDays: 7,
      scaleRows: null,
      extraWithholdingCents: 0,
      settings: baseSettings,
    });
    expect(slip.baseRateCents).toBe(3750);
    expect(slip.grossCents).toBe(37_500);
    expect(formatMoney(slip.baseRateCents)).toBe('$37.50');
    expect(formatMoney(slip.grossCents)).toBe('$375.00');
  });
});
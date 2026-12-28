import { describe, expect, it } from 'vitest';
import { createTestDb } from './helpers/testDb';
import {
  DEFAULT_PAYROLL_SCALAR_SETTINGS,
  ensurePayrollDefaults,
  PAY_ITEM_PH_NOT_WORKED,
  PAY_ITEM_SATURDAY,
  PAY_ITEM_SUNDAY_PH,
} from '../src/seed/payrollDefaults';
import { loadStoredPayrollSettings } from '../src/main/services/payrollConfig';
import { resolvePayrollSettings, validateStoredPayrollSettings } from '../src/shared/payrollValidation';
import { payItemMeta } from '../src/shared/payrollSettings';

describe('payroll defaults', () => {
  it('seeds payroll settings and day-type pay items on a fresh database', () => {
    const ctx = createTestDb('payroll-defaults');
    try {
      ensurePayrollDefaults(ctx.db);
      const stored = loadStoredPayrollSettings(ctx.db);
      expect(validateStoredPayrollSettings(stored)).toEqual([]);
      expect(resolvePayrollSettings(stored)).not.toBeNull();
      expect(stored.hours_per_day).toBe(DEFAULT_PAYROLL_SCALAR_SETTINGS.hours_per_day);
      expect(stored.working_days).toEqual(DEFAULT_PAYROLL_SCALAR_SETTINGS.working_days);
      expect(stored.financial_year_start).toBe(DEFAULT_PAYROLL_SCALAR_SETTINGS.financial_year_start);
      expect(stored.super_pct).toBe(DEFAULT_PAYROLL_SCALAR_SETTINGS.super_pct);
      expect(stored.payg_method).toBe(DEFAULT_PAYROLL_SCALAR_SETTINGS.payg_method);
      expect(stored.payg_fallback_pct).toBe(DEFAULT_PAYROLL_SCALAR_SETTINGS.payg_fallback_pct);
      expect(stored.pay_item_saturday_id).toBeTruthy();
      expect(stored.pay_item_sunday_id).toBe(stored.pay_item_public_holiday_id);

      const sat = ctx.db
        .prepare('SELECT name, meta_json FROM list_items WHERE id = ?')
        .get(stored.pay_item_saturday_id!) as { name: string; meta_json: string };
      expect(sat.name).toBe(PAY_ITEM_SATURDAY);
      expect(payItemMeta(JSON.parse(sat.meta_json)).multiplier).toBe(1.25);

      const phNw = ctx.db
        .prepare('SELECT name, meta_json FROM list_items WHERE id = ?')
        .get(stored.pay_item_public_holiday_not_worked_id!) as { name: string; meta_json: string };
      expect(phNw.name).toBe(PAY_ITEM_PH_NOT_WORKED);
      const phMeta = payItemMeta(JSON.parse(phNw.meta_json));
      expect(phMeta.multiplier).toBe(1);
      expect(phMeta.ote).toBe(true);
      expect(phMeta.leave_accrual).toBe(true);

      const sun = ctx.db
        .prepare('SELECT name FROM list_items WHERE id = ?')
        .get(stored.pay_item_sunday_id!) as { name: string };
      expect(sun.name).toBe(PAY_ITEM_SUNDAY_PH);
    } finally {
      ctx.close();
    }
  });

  it('does not overwrite payroll settings already saved by Admin', () => {
    const ctx = createTestDb('payroll-defaults-keep');
    try {
      ensurePayrollDefaults(ctx.db);
      const first = loadStoredPayrollSettings(ctx.db);
      ctx.db
        .prepare(
          `INSERT INTO settings (key, value) VALUES ('super_pct', ?)
           ON CONFLICT(key) DO UPDATE SET value = excluded.value`
        )
        .run(JSON.stringify(11.5));
      ensurePayrollDefaults(ctx.db);
      const second = loadStoredPayrollSettings(ctx.db);
      expect(second.super_pct).toBe(11.5);
      expect(second.pay_item_saturday_id).toBe(first.pay_item_saturday_id);
    } finally {
      ctx.close();
    }
  });
});
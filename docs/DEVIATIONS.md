# Spec deviations

## Invoice numbering (migration 005 / `invoiceNumber.ts`)

**Spec:** one per-business counter `businesses.next_invoice_no` (seed examples like `0003031`).

**Current behaviour:** per chart-of-accounts category counter in `invoice_category_counters`, using `invoices.chart_account_id`. Numbers look like category-prefixed sequences (e.g. account `100` → `00001001`).

**Safety still enforced:**

- `UNIQUE(business_id, number)` on `invoices`
- Counter increments inside the same write transaction as the insert
- Numbers are never reused

**Spec tests affected:** 10, 12, 13, R-6..R-10 (and any assertion that expects a single global `next_invoice_no` sequence).

### One-line switch to restore spec behaviour

In `src/main/services/invoiceNumber.ts` (or callers), set:

```ts
process.env.PBM_INVOICE_NUMBERING = 'business'; // default/current: 'category'
```

When `PBM_INVOICE_NUMBERING=business`, allocate from `businesses.next_invoice_no` only (ignore category counters).

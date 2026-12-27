import Database from 'better-sqlite3';
import { calcDocumentLine, sumDocumentLines } from '../shared/calc';
import { previewPayslip } from '../main/services/payroll';
import { receiveInvoicePayment } from '../main/services/accounts';
import { recordLeave as recordLeaveEntry } from '../main/services/leave';
import { nextCounter, saveSettings } from '../main/services/settings';

const DEMO_MARKER_FOLIO = 'CLI0001';
const DEMO_MARKER_NAME = 'Harbour Realty';

const DEMO_FOLIOS = [
  'CLI0001',
  'CLI0002',
  'CLI0003',
  'CLI0004',
  'CLI0005',
  'CON0001',
  'CON0002',
  'CON0003',
  'CON0004',
  'EMP0001',
  'EMP0002',
  'EMP0003',
  'EMP0004',
  'EMP0005',
];

export interface SeedDemoOptions {
  force?: boolean;
}

function aud(amount: number): number {
  return Math.round(amount * 100);
}

function listItemId(db: Database.Database, listKey: string, name: string): number {
  const row = db
    .prepare('SELECT id FROM list_items WHERE list_key = ? AND name = ?')
    .get(listKey, name) as { id: number } | undefined;
  if (!row) throw new Error(`List item not found: ${listKey} / ${name}`);
  return row.id;
}

function businessIds(db: Database.Database): { cns: number; rhs: number } {
  const cns = db
    .prepare(`SELECT id FROM businesses WHERE name LIKE 'City Nest%' ORDER BY id LIMIT 1`)
    .get() as { id: number } | undefined;
  const rhs = db
    .prepare(`SELECT id FROM businesses WHERE name = 'RHS' ORDER BY id LIMIT 1`)
    .get() as { id: number } | undefined;
  if (!cns || !rhs) {
    throw new Error('Expected businesses City Nest Services and RHS (run first-run defaults first)');
  }
  return { cns: cns.id, rhs: rhs.id };
}

function gstTaxId(db: Database.Database): number {
  const row = db
    .prepare(`SELECT id FROM tax_codes WHERE name = 'GST' LIMIT 1`)
    .get() as { id: number };
  return row.id;
}

function quoteParts(totalInclusiveCents: number): {
  net: number;
  gst: number;
  total: number;
} {
  if (!totalInclusiveCents) return { net: 0, gst: 0, total: 0 };
  const c = calcDocumentLine(1, totalInclusiveCents, 10, 'inclusive');
  return { net: c.net_cents, gst: c.gst_cents, total: c.total_cents };
}

export function isDemoSeeded(db: Database.Database): boolean {
  const row = db
    .prepare(
      `SELECT 1 AS ok FROM contacts WHERE folio_code = ? AND name = ? LIMIT 1`
    )
    .get(DEMO_MARKER_FOLIO, DEMO_MARKER_NAME) as { ok: number } | undefined;
  return Boolean(row);
}

export function clearDemoData(db: Database.Database): void {
  const folioPlaceholders = DEMO_FOLIOS.map(() => '?').join(',');
  const contactRows = db
    .prepare(`SELECT id FROM contacts WHERE folio_code IN (${folioPlaceholders})`)
    .all(...DEMO_FOLIOS) as Array<{ id: number }>;
  const contactIds = contactRows.map((r) => r.id);
  if (!contactIds.length) return;

  const idList = contactIds.join(',');
  const invNumbers = [
    '0003032',
    '0003031',
    '0003029',
    '0003024',
    '0003022',
    '0001003',
    '0001000',
    '0001002',
    '0001001',
  ];

  const tx = db.transaction(() => {
    db.prepare('DELETE FROM tasks WHERE job_no BETWEEN 1001 AND 1009 OR task_no BETWEEN 201 AND 210').run();
    db.prepare('DELETE FROM job_photos WHERE job_no BETWEEN 1001 AND 1009').run();
    db.prepare('DELETE FROM jobs WHERE job_no BETWEEN 1001 AND 1009').run();

    const invPh = invNumbers.map(() => '?').join(',');
    const invIds = db
      .prepare(`SELECT id FROM invoices WHERE number IN (${invPh})`)
      .all(...invNumbers) as Array<{ id: number }>;
    for (const { id } of invIds) {
      db.prepare('DELETE FROM transactions WHERE invoice_id = ?').run(id);
      db.prepare('DELETE FROM invoice_lines WHERE invoice_id = ?').run(id);
      db.prepare('DELETE FROM invoices WHERE id = ?').run(id);
    }

    for (const no of [1008, 1009, 1010, 1011, 1012, 1013]) {
      db.prepare('DELETE FROM transactions WHERE bill_no = ?').run(no);
      db.prepare('DELETE FROM bill_lines WHERE bill_no = ?').run(no);
      db.prepare('DELETE FROM bills WHERE bill_no = ?').run(no);
    }

    db.prepare(`DELETE FROM leave_entries WHERE contact_id IN (${idList})`).run();
    db.prepare(`DELETE FROM contact_documents WHERE contact_id IN (${idList})`).run();
    db.prepare(`DELETE FROM leave_openings WHERE employee_id IN (${idList})`).run();
    db.prepare(`DELETE FROM employee_profiles WHERE contact_id IN (${idList})`).run();
    db.prepare(`DELETE FROM properties WHERE owner_contact_id IN (${idList})`).run();
    db.prepare(`DELETE FROM contacts WHERE id IN (${idList})`).run();

    db.prepare(`DELETE FROM backups WHERE at IN (?, ?, ?)`).run(
      '2026-12-09 18:00',
      '2026-12-08 18:00',
      '2026-12-07 18:00'
    );
  });
  tx();
}

function insertContactRow(
  db: Database.Database,
  row: {
    folio: string;
    businessId: number;
    type: 'Client' | 'Contractor' | 'Employee';
    name: string;
    company?: string;
    first?: string;
    last?: string;
    mobile?: string;
    workPhone?: string;
    email?: string;
    abn?: string;
    billing?: string;
    website?: string;
    tradeItemId?: number | null;
    billAccount?: string;
    payee?: string;
    bsb?: string;
    account?: string;
  }
): number {
  const company = row.company ?? row.name;
  const res = db
    .prepare(
      `INSERT INTO contacts
       (folio_code, business_id, type, name, first_name, last_name, salutation, company,
        mobile, work_phone, home_phone, email, additional_email, abn, billing_address,
        payment_terms_days, price_mode_default, gst_registered, website, trade_item_id,
        bill_account, bill_priority, label_item_ids, notes, payee, pay_bsb, pay_account)
       VALUES (?, ?, ?, ?, ?, ?, 'Mr', ?, ?, ?, ?, ?, ?, ?, ?, 14, 'inclusive', 1, ?, ?, ?, 'Normal', '[]', '', ?, ?, ?)`
    )
    .run(
      row.folio,
      row.businessId,
      row.type,
      row.name,
      row.first ?? '',
      row.last ?? '',
      company,
      row.mobile ?? '0400 000 000',
      row.workPhone ?? row.mobile ?? '07 3000 0000',
      row.mobile ?? '07 3000 0000',
      row.email ?? 'contact@example.com',
      'alt@example.com',
      row.abn ?? '11000000000',
      row.billing ?? 'South Brisbane QLD 4101',
      row.website ?? 'https://example.com',
      row.tradeItemId ?? null,
      row.billAccount ?? '',
      row.payee ?? company,
      row.bsb ?? '000000',
      row.account ?? '12345678'
    );
  return Number(res.lastInsertRowid);
}

function insertInvoice(
  db: Database.Database,
  opts: {
    businessId: number;
    number: string;
    clientId: number;
    propertyId: number | null;
    reference: string;
    issueDate: string;
    dueDate: string;
    isDraft: boolean;
    lines: Array<{ description: string; quantity: number; unitPriceCents: number }>;
  }
): number {
  const taxId = gstTaxId(db);
  const computed = opts.lines.map((l) => {
    const c = calcDocumentLine(l.quantity, l.unitPriceCents, 10, 'inclusive');
    return {
      description: l.description,
      quantity: l.quantity,
      unit_price_cents: l.unitPriceCents,
      tax_code_id: taxId,
      rate_used: 10,
      net_cents: c.net_cents,
      gst_cents: c.gst_cents,
      total_cents: c.total_cents,
    };
  });
  const totals = sumDocumentLines(computed);
  const res = db
    .prepare(
      `INSERT INTO invoices
       (business_id, number, client_id, property_id, reference, issue_date, due_date,
        is_draft, paid_date, job_no, price_mode, net_cents, gst_cents, total_cents)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, 'inclusive', ?, ?, ?)`
    )
    .run(
      opts.businessId,
      opts.number,
      opts.clientId,
      opts.propertyId,
      opts.reference,
      opts.issueDate,
      opts.dueDate,
      opts.isDraft ? 1 : 0,
      totals.net_cents,
      totals.gst_cents,
      totals.total_cents
    );
  const invId = Number(res.lastInsertRowid);
  const insLine = db.prepare(
    `INSERT INTO invoice_lines
     (invoice_id, description, quantity, unit_price_cents, tax_code_id, rate_used, net_cents, gst_cents, total_cents)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  for (const l of computed) {
    insLine.run(
      invId,
      l.description,
      l.quantity,
      l.unit_price_cents,
      l.tax_code_id,
      l.rate_used,
      l.net_cents,
      l.gst_cents,
      l.total_cents
    );
  }
  return invId;
}

function insertBill(
  db: Database.Database,
  opts: {
    billNo: number;
    businessId: number;
    supplierId: number;
    propertyId: number | null;
    reference: string;
    created: string;
    due: string;
    details: string;
    amountCents: number;
    priority: string;
    account: string;
    paidDate?: string | null;
  }
): void {
  const taxId = gstTaxId(db);
  const line = calcDocumentLine(1, opts.amountCents, 10, 'inclusive');
  db.prepare(
    `INSERT INTO bills
     (bill_no, business_id, supplier_id, property_id, reference, created_date, due_date, details,
      price_mode, net_cents, gst_cents, total_cents, priority, chart_account, job_no, paid_date, processed_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'inclusive', ?, ?, ?, ?, ?, NULL, ?, 'Admin')`
  ).run(
    opts.billNo,
    opts.businessId,
    opts.supplierId,
    opts.propertyId,
    opts.reference,
    opts.created,
    opts.due,
    opts.details,
    line.net_cents,
    line.gst_cents,
    line.total_cents,
    opts.priority,
    opts.account,
    opts.paidDate ?? null
  );
  db.prepare(
    `INSERT INTO bill_lines
     (bill_no, description, quantity, unit_price_cents, tax_code_id, rate_used, net_cents, gst_cents, total_cents)
     VALUES (?, ?, 1, ?, ?, 10, ?, ?, ?)`
  ).run(
    opts.billNo,
    opts.details,
    opts.amountCents,
    taxId,
    line.net_cents,
    line.gst_cents,
    line.total_cents
  );
}

function recordBillPayment(
  db: Database.Database,
  billNo: number,
  paidDate: string,
  businessId: number,
  supplierId: number,
  propertyId: number | null,
  totalCents: number
): void {
  const auditNo = nextCounter('next_audit_no', db);
  db.prepare(
    `INSERT INTO transactions
     (audit_no, business_id, date, ref, type, contact_id, property_id, summary, amount_cents, invoice_id, bill_no)
     VALUES (?, ?, ?, ?, 'Payment', ?, ?, ?, ?, NULL, ?)`
  ).run(
    auditNo,
    businessId,
    paidDate,
    String(billNo),
    supplierId,
    propertyId,
    `Bill #${billNo} paid`,
    totalCents,
    billNo
  );
}

function applyOpeningYtdTenPeriods(db: Database.Database, employeeContactIds: number[]): void {
  const openingDate = '2026-07-01';
  for (const contactId of employeeContactIds) {
    const slipRes = previewPayslip(contactId, {}, db);
    if (!slipRes.ok) continue;
    const slip = slipRes.payslip;
    db.prepare(
      `UPDATE employee_profiles
       SET opening_date = ?, opening_ytd_gross_cents = ?, opening_ytd_tax_cents = ?, opening_ytd_super_cents = ?
       WHERE contact_id = ?`
    ).run(
      openingDate,
      slip.gross_cents * 10,
      slip.tax_cents * 10,
      slip.super_cents * 10,
      contactId
    );
  }
}

export function seedDemoData(
  db: Database.Database,
  options: SeedDemoOptions = {}
): { ok: boolean; skipped?: boolean } {
  if (isDemoSeeded(db) && !options.force) {
    return { ok: true, skipped: true };
  }
  if (isDemoSeeded(db) && options.force) {
    clearDemoData(db);
  }

  const { cns, rhs } = businessIds(db);

  db.prepare(`INSERT OR IGNORE INTO public_holidays (date, name) VALUES (?, ?)`).run(
    '2026-12-25',
    'Christmas Day'
  );
  db.prepare(`INSERT OR IGNORE INTO public_holidays (date, name) VALUES (?, ?)`).run(
    '2026-12-28',
    'Boxing Day (observed)'
  );

  const role = (name: string) => listItemId(db, 'roles', name);
  const payType = (name: string) => listItemId(db, 'pay_types', name);
  const leaveType = (name: string) => listItemId(db, 'leave_types', name);
  const trade = (name: string) => listItemId(db, 'trades', name);
  const docDriver = listItemId(db, 'document_types', 'Driver licence');

  const tx = db.transaction(() => {
    const clients: Record<string, number> = {};
    const contractors: Record<string, number> = {};
    const employees: Record<string, number> = {};
    const properties: Record<string, number> = {};

    clients.CLI0001 = insertContactRow(db, {
      folio: 'CLI0001',
      businessId: cns,
      type: 'Client',
      name: 'Harbour Realty',
      company: 'Harbour Realty',
      mobile: '07 3000 0001',
      email: 'accounts@harbour.example',
      abn: '11000000001',
      billing: 'South Brisbane QLD 4101',
    });
    clients.CLI0002 = insertContactRow(db, {
      folio: 'CLI0002',
      businessId: rhs,
      type: 'Client',
      name: 'Marsh Investments',
      company: 'Marsh Investments',
      mobile: '07 5500 0002',
      email: 'office@marsh.example',
      abn: '11000000002',
      billing: 'Brisbane QLD',
    });
    clients.CLI0003 = insertContactRow(db, {
      folio: 'CLI0003',
      businessId: cns,
      type: 'Client',
      name: 'R. Dalton',
      first: 'R',
      last: 'Dalton',
      company: 'R. Dalton',
      mobile: '0400 000 003',
      email: 'rdalton@mail.example',
      abn: '11000000003',
      billing: 'Brisbane City QLD 4000',
    });
    clients.CLI0004 = insertContactRow(db, {
      folio: 'CLI0004',
      businessId: rhs,
      type: 'Client',
      name: 'Bay View Rentals',
      company: 'Bay View Rentals',
      mobile: '07 5500 0004',
      email: 'hello@bayview.example',
      abn: '11000000004',
      billing: 'Surfers Paradise QLD 4217',
    });
    clients.CLI0005 = insertContactRow(db, {
      folio: 'CLI0005',
      businessId: rhs,
      type: 'Client',
      name: 'Skyline Body Corporate',
      company: 'Skyline Body Corporate',
      mobile: '07 5500 0005',
      email: 'manager@skyline.example',
      abn: '11000000005',
      billing: 'Broadbeach QLD 4218',
    });

    contractors.CON0001 = insertContactRow(db, {
      folio: 'CON0001',
      businessId: cns,
      type: 'Contractor',
      name: 'Spark Electrical',
      company: 'Spark Electrical',
      mobile: '0411 000 011',
      tradeItemId: trade('Electrician'),
      billAccount: 'Repairs',
    });
    contractors.CON0002 = insertContactRow(db, {
      folio: 'CON0002',
      businessId: rhs,
      type: 'Contractor',
      name: 'Green Thumb Gardens',
      company: 'Green Thumb Gardens',
      mobile: '0411 000 012',
      tradeItemId: trade('Landscaping'),
      billAccount: 'Garden',
    });
    contractors.CON0003 = insertContactRow(db, {
      folio: 'CON0003',
      businessId: cns,
      type: 'Contractor',
      name: 'AllClean Supplies',
      company: 'AllClean Supplies',
      mobile: '07 3000 0013',
      tradeItemId: trade('Supplier'),
      billAccount: 'Supplies',
    });
    contractors.CON0004 = insertContactRow(db, {
      folio: 'CON0004',
      businessId: rhs,
      type: 'Contractor',
      name: 'Reef Plumbing',
      company: 'Reef Plumbing',
      mobile: '0411 000 014',
      tradeItemId: trade('Plumber'),
      billAccount: 'Repairs',
    });

    const insEmp = (
      folio: string,
      businessId: number,
      name: string,
      first: string,
      last: string,
      profile: {
        employeeNo: string;
        roleName: string;
        payTypeName: string;
        rateCents: number;
        defaultHours: number;
        address1: string;
        address2: string;
        bsb: string;
        account: string;
        superFund: string;
        superMember: string;
        annualHours: number;
        lslHours: number;
        taxScaleId?: number | null;
      }
    ) => {
      const id = insertContactRow(db, {
        folio,
        businessId,
        type: 'Employee',
        name,
        first,
        last,
        mobile: '0400 000 100',
        email: `${first.toLowerCase()}.${last.toLowerCase()}@example.com`,
        abn: '123456789',
        payee: name,
        bsb: profile.bsb.replace(/-/g, ''),
        account: profile.account,
      });
      db.prepare(
        `INSERT INTO employee_profiles
         (contact_id, employee_no, role_item_id, pay_type_item_id, rate_cents, default_hours,
          start_date, address1, address2, tax_free_threshold, tax_scale_id, extra_withholding_cents,
          super_fund, super_member_no, opening_date, opening_ytd_gross_cents, opening_ytd_tax_cents, opening_ytd_super_cents)
         VALUES (?, ?, ?, ?, ?, ?, '2026-01-15', ?, ?, 1, ?, 0, ?, ?, '', 0, 0, 0)`
      ).run(
        id,
        profile.employeeNo,
        role(profile.roleName),
        payType(profile.payTypeName),
        profile.rateCents,
        profile.defaultHours,
        profile.address1,
        profile.address2,
        profile.taxScaleId ?? null,
        profile.superFund,
        profile.superMember
      );
      const upLo = db.prepare(
        `INSERT INTO leave_openings (employee_id, leave_type_item_id, hours)
         VALUES (?, ?, ?)
         ON CONFLICT(employee_id, leave_type_item_id) DO UPDATE SET hours = excluded.hours`
      );
      upLo.run(id, leaveType('Annual leave'), profile.annualHours);
      upLo.run(id, leaveType('Long Service Leave'), profile.lslHours);
      return id;
    };

    employees.EMP0001 = insEmp('EMP0001', cns, 'Ava Collins', 'Ava', 'Collins', {
      employeeNo: '14849201',
      roleName: 'Cleaner',
      payTypeName: 'Hourly',
      rateCents: aud(32.5),
      defaultHours: 76,
      address1: '12 Example Street',
      address2: 'South Brisbane QLD 4101',
      bsb: '084-000',
      account: '10001930',
      superFund: 'AustralianSuper',
      superMember: '7001001',
      annualHours: 114,
      lslHours: 24.7,
    });
    employees.EMP0002 = insEmp('EMP0002', cns, 'Noah Patel', 'Noah', 'Patel', {
      employeeNo: '14849202',
      roleName: 'Handyman',
      payTypeName: 'Hourly',
      rateCents: aud(42),
      defaultHours: 64,
      address1: '5 Sample Road',
      address2: 'Woolloongabba QLD 4102',
      bsb: '062-000',
      account: '10002250',
      superFund: 'Hostplus',
      superMember: '7001002',
      annualHours: 62.4,
      lslHours: 9.1,
    });
    employees.EMP0003 = insEmp('EMP0003', cns, 'Liam Nguyen', 'Liam', 'Nguyen', {
      employeeNo: '14849203',
      roleName: 'Supervisor',
      payTypeName: 'Salary',
      rateCents: aud(78000),
      defaultHours: 76,
      address1: '88 Demo Avenue',
      address2: 'West End QLD 4101',
      bsb: '034-000',
      account: '10003344',
      superFund: 'none',
      superMember: 'none',
      annualHours: 140.5,
      lslHours: 31.2,
      taxScaleId: null,
    });
    employees.EMP0004 = insEmp('EMP0004', rhs, 'Sofia Marin', 'Sofia', 'Marin', {
      employeeNo: '14849204',
      roleName: 'Gardener',
      payTypeName: 'Hourly',
      rateCents: aud(35),
      defaultHours: 72,
      address1: '3 Test Place',
      address2: 'Surfers Paradise QLD 4217',
      bsb: '064-000',
      account: '10004477',
      superFund: 'REST Super',
      superMember: '7001004',
      annualHours: 48,
      lslHours: 6.5,
    });
    employees.EMP0005 = insEmp('EMP0005', rhs, 'Mia Thompson', 'Mia', 'Thompson', {
      employeeNo: '14849205',
      roleName: 'Office admin',
      payTypeName: 'Salary',
      rateCents: aud(62000),
      defaultHours: 76,
      address1: '9 Mock Court',
      address2: 'Broadbeach QLD 4218',
      bsb: '082-000',
      account: '10005581',
      superFund: 'Hostplus',
      superMember: '7001005',
      annualHours: 96,
      lslHours: 15.3,
    });

    applyOpeningYtdTenPeriods(db, Object.values(employees));

    db.prepare(
      `INSERT INTO contact_documents (contact_id, doc_type_item_id, reference, issued, expires)
       VALUES (?, ?, 'QLD', '2020-01-01', '2026-12-28')`
    ).run(employees.EMP0002, docDriver);

    const insProp = (key: string, businessId: number, ownerKey: string, address: string, building: string) => {
      const res = db
        .prepare(
          `INSERT INTO properties (business_id, owner_contact_id, address, building_name)
           VALUES (?, ?, ?, ?)`
        )
        .run(businessId, clients[ownerKey], address, building);
      properties[key] = Number(res.lastInsertRowid);
    };
    insProp(
      'Palm',
      cns,
      'CLI0001',
      'Unit 4, 12 Palm St, South Brisbane QLD 4101',
      'Palm Court CTS 12001'
    );
    insProp(
      'Viva',
      cns,
      'CLI0001',
      'Unit 20, Viva Apartments, South Brisbane QLD 4101',
      'Viva Apartments CTS 33172'
    );
    insProp(
      'Kent',
      cns,
      'CLI0003',
      '5/21 Kent St, Brisbane City QLD 4000',
      'Kent Court CTS 20455'
    );
    insProp(
      'Reef',
      rhs,
      'CLI0002',
      '88 Reef Rd, Surfers Paradise QLD 4217',
      'Reef Residences CTS 40012'
    );
    insProp(
      'BayView',
      rhs,
      'CLI0004',
      'Unit 9, Bay View Tower, Surfers Paradise QLD 4217',
      'Bay View Tower CTS 40890'
    );
    insProp(
      'Skyline',
      rhs,
      'CLI0005',
      'Level 3, Skyline Tower, Broadbeach QLD 4218',
      'Skyline Tower CTS 50111'
    );

    insertInvoice(db, {
      businessId: cns,
      number: '0003032',
      clientId: clients.CLI0001,
      propertyId: properties.Viva,
      reference: 'General',
      issueDate: '2026-12-09',
      dueDate: '2026-12-23',
      isDraft: true,
      lines: [{ description: 'Bin washing and cleaning', quantity: 1, unitPriceCents: aud(245) }],
    });
    insertInvoice(db, {
      businessId: cns,
      number: '0003031',
      clientId: clients.CLI0001,
      propertyId: properties.Palm,
      reference: 'General',
      issueDate: '2026-12-03',
      dueDate: '2026-12-17',
      isDraft: false,
      lines: [{ description: 'Weekly clean x4', quantity: 4, unitPriceCents: aud(132) }],
    });
    insertInvoice(db, {
      businessId: cns,
      number: '0003029',
      clientId: clients.CLI0003,
      propertyId: properties.Kent,
      reference: 'Inspection',
      issueDate: '2026-12-02',
      dueDate: '2026-12-09',
      isDraft: false,
      lines: [{ description: 'Inspection report', quantity: 1, unitPriceCents: aud(352) }],
    });
    insertInvoice(db, {
      businessId: cns,
      number: '0003024',
      clientId: clients.CLI0001,
      propertyId: properties.Palm,
      reference: 'Contract',
      issueDate: '2026-11-12',
      dueDate: '2026-11-26',
      isDraft: false,
      lines: [{ description: 'Weekly cleaning contract', quantity: 1, unitPriceCents: aud(12800) }],
    });
    insertInvoice(db, {
      businessId: cns,
      number: '0003022',
      clientId: clients.CLI0003,
      propertyId: properties.Kent,
      reference: 'General',
      issueDate: '2026-11-15',
      dueDate: '2026-11-29',
      isDraft: false,
      lines: [{ description: 'Property maintenance', quantity: 1, unitPriceCents: aud(6400) }],
    });

    insertInvoice(db, {
      businessId: rhs,
      number: '0001003',
      clientId: clients.CLI0002,
      propertyId: properties.Reef,
      reference: 'General',
      issueDate: '2026-12-01',
      dueDate: '2026-12-08',
      isDraft: false,
      lines: [{ description: 'Lawn and garden - 2 visits', quantity: 2, unitPriceCents: aud(275) }],
    });
    insertInvoice(db, {
      businessId: rhs,
      number: '0001000',
      clientId: clients.CLI0005,
      propertyId: properties.Skyline,
      reference: 'General',
      issueDate: '2026-12-06',
      dueDate: '2026-12-20',
      isDraft: false,
      lines: [{ description: 'Common area cleaning', quantity: 1, unitPriceCents: aud(880) }],
    });
    insertInvoice(db, {
      businessId: rhs,
      number: '0001002',
      clientId: clients.CLI0002,
      propertyId: properties.Reef,
      reference: 'General',
      issueDate: '2026-11-15',
      dueDate: '2026-11-29',
      isDraft: false,
      lines: [{ description: 'Garden and grounds', quantity: 1, unitPriceCents: aud(8600) }],
    });
    insertInvoice(db, {
      businessId: rhs,
      number: '0001001',
      clientId: clients.CLI0004,
      propertyId: properties.BayView,
      reference: 'Monthly',
      issueDate: '2026-11-12',
      dueDate: '2026-11-26',
      isDraft: false,
      lines: [{ description: 'Monthly management fees', quantity: 1, unitPriceCents: aud(9200) }],
    });

    insertBill(db, {
      billNo: 1012,
      businessId: cns,
      supplierId: contractors.CON0001,
      propertyId: properties.Kent,
      reference: 'INV-0412',
      created: '2026-12-08',
      due: '2026-12-22',
      details: 'Gate wiring and test',
      amountCents: aud(440),
      priority: 'High',
      account: 'Repairs',
    });
    insertBill(db, {
      billNo: 1011,
      businessId: rhs,
      supplierId: contractors.CON0002,
      propertyId: properties.Reef,
      reference: 'GT-0991',
      created: '2026-12-05',
      due: '2026-12-12',
      details: 'Subcontract lawn work',
      amountCents: aud(650),
      priority: 'Normal',
      account: 'Garden',
    });
    insertBill(db, {
      billNo: 1010,
      businessId: cns,
      supplierId: contractors.CON0003,
      propertyId: null,
      reference: 'AC-5531',
      created: '2026-12-02',
      due: '2026-12-09',
      details: 'Cleaning supplies',
      amountCents: aud(187.5),
      priority: 'Normal',
      account: 'Supplies',
    });
    insertBill(db, {
      billNo: 1013,
      businessId: rhs,
      supplierId: contractors.CON0004,
      propertyId: properties.Skyline,
      reference: 'RP-2210',
      created: '2026-12-07',
      due: '2026-12-15',
      details: 'Pool pump repair',
      amountCents: aud(495),
      priority: 'High',
      account: 'Repairs',
    });
    insertBill(db, {
      billNo: 1009,
      businessId: cns,
      supplierId: contractors.CON0003,
      propertyId: null,
      reference: 'AC-5400',
      created: '2026-11-12',
      due: '2026-11-26',
      details: 'Mop heads and chemicals',
      amountCents: aud(263.4),
      priority: 'Normal',
      account: 'Supplies',
      paidDate: '2026-11-27',
    });
    insertBill(db, {
      billNo: 1008,
      businessId: rhs,
      supplierId: contractors.CON0002,
      propertyId: properties.BayView,
      reference: 'GT-0950',
      created: '2026-11-10',
      due: '2026-11-24',
      details: 'Hedge trimming',
      amountCents: aud(286),
      priority: 'Normal',
      account: 'Garden',
      paidDate: '2026-11-25',
    });

    recordBillPayment(db, 1009, '2026-11-27', cns, contractors.CON0003, null, aud(263.4));
    recordBillPayment(db, 1008, '2026-11-25', rhs, contractors.CON0002, properties.BayView, aud(286));

    const insJob = (
      jobNo: number,
      businessId: number,
      summary: string,
      propKey: string,
      status: number,
      assigneeKey: string | null,
      due: string | null,
      priority: string,
      quoteTotal: number | null,
      costDollars: number
    ) => {
      const quote = quoteTotal != null ? quoteParts(aud(quoteTotal)) : { net: 0, gst: 0, total: 0 };
      const costCents = aud(costDollars);
      const propId = properties[propKey];
      const clientId = (
        db.prepare('SELECT owner_contact_id FROM properties WHERE id = ?').get(propId) as {
          owner_contact_id: number;
        }
      ).owner_contact_id;
      db.prepare(
        `INSERT INTO jobs
         (job_no, business_id, summary, description, property_id, client_id, assigned_contact_id,
          due_date, priority, status, quote_price_mode, quote_net_cents, quote_gst_cents, quote_total_cents,
          cost_cents, reported_by, access, work_order_notes, completion_report, template_name)
         VALUES (?, ?, ?, '', ?, ?, ?, ?, ?, ?, 'inclusive', ?, ?, ?, ?, 'Client', 'Client', '', '', '')`
      ).run(
        jobNo,
        businessId,
        summary,
        propId,
        clientId,
        assigneeKey ? employees[assigneeKey] : null,
        due,
        priority,
        status,
        quote.net,
        quote.gst,
        quote.total,
        costCents
      );
    };

    insJob(1001, cns, 'Weekly clean - Unit 4', 'Palm', 3, 'EMP0001', '2026-12-10', 'Medium', 528, 150);
    insJob(1002, rhs, 'Lawn and garden - 88 Reef Rd', 'Reef', 3, 'EMP0004', '2026-12-11', 'High', 550, 310);
    insJob(1003, cns, 'Gate latch repair', 'Kent', 2, null, '2026-12-12', 'Medium', 352, 0);
    insJob(1004, cns, 'Deep clean + carpet', 'Viva', 1, null, '2026-12-14', 'Low', 704, 0);
    insJob(1005, rhs, 'Gutter repair', 'Reef', 0, null, null, 'Medium', null, 0);
    insJob(1006, cns, 'Inspection report', 'Kent', 4, 'EMP0003', '2026-12-09', 'Medium', 352, 95);
    insJob(1007, rhs, 'Pool fence check', 'BayView', 5, 'EMP0004', '2026-12-04', 'Low', 330, 80);
    insJob(1008, rhs, 'Hedge trim - Surfers', 'BayView', 3, 'EMP0004', '2026-12-10', 'Medium', 286, 90);
    insJob(1009, rhs, 'Pool pump service', 'Skyline', 1, null, '2026-12-13', 'High', 660, 0);

    const insTask = (
      taskNo: number,
      businessId: number,
      summary: string,
      opts: {
        propertyId?: number | null;
        contactId?: number | null;
        assignee?: string;
        due?: string | null;
        dueHour?: number | null;
        status?: number;
        priority?: string;
        jobNo?: number | null;
      }
    ) => {
      db.prepare(
        `INSERT INTO tasks
         (task_no, business_id, summary, property_id, contact_id, assignee, due_date, due_hour, status, priority, job_no)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        taskNo,
        businessId,
        summary,
        opts.propertyId ?? null,
        opts.contactId ?? null,
        opts.assignee ?? 'Admin',
        opts.due ?? null,
        opts.dueHour ?? null,
        opts.status ?? 0,
        opts.priority ?? 'Medium',
        opts.jobNo ?? null
      );
    };

    insTask(204, cns, 'Job #1001: Weekly clean - Unit 4', {
      propertyId: properties.Palm,
      contactId: clients.CLI0001,
      assignee: 'Ava Collins',
      due: '2026-12-10',
      dueHour: 9,
      status: 0,
      priority: 'Medium',
      jobNo: 1001,
    });
    insTask(205, rhs, 'Job #1002: Lawn and garden - 88 Reef Rd', {
      propertyId: properties.Reef,
      contactId: clients.CLI0002,
      assignee: 'Sofia Marin',
      due: '2026-12-11',
      dueHour: 9,
      status: 0,
      priority: 'High',
      jobNo: 1002,
    });
    insTask(206, rhs, 'Job #1008: Hedge trim - Surfers', {
      propertyId: properties.BayView,
      contactId: clients.CLI0004,
      assignee: 'Sofia Marin',
      due: '2026-12-10',
      dueHour: 9,
      status: 0,
      priority: 'Medium',
      jobNo: 1008,
    });
    insTask(207, cns, 'Job #1006: Inspection report', {
      propertyId: properties.Kent,
      contactId: clients.CLI0003,
      assignee: 'Liam Nguyen',
      due: '2026-12-09',
      dueHour: 9,
      status: 3,
      priority: 'Medium',
      jobNo: 1006,
    });
    insTask(208, rhs, 'Job #1007: Pool fence check', {
      propertyId: properties.BayView,
      contactId: clients.CLI0004,
      assignee: 'Sofia Marin',
      due: '2026-12-04',
      dueHour: 9,
      status: 3,
      priority: 'Low',
      jobNo: 1007,
    });

    insTask(201, cns, "Renew Noah Patel's licence", {
      assignee: 'Admin',
      due: '2026-12-15',
      status: 0,
      priority: 'High',
    });
    insTask(202, rhs, 'Order cleaning supplies', {
      assignee: 'Admin',
      due: '2026-12-11',
      dueHour: 9,
      status: 0,
      priority: 'Medium',
    });
    insTask(203, rhs, 'Call Marsh Investments about overdue invoice', {
      contactId: clients.CLI0002,
      assignee: 'Admin',
      due: '2026-12-10',
      dueHour: 11,
      status: 1,
      priority: 'High',
    });

    const addLeave = (
      employeeKey: string,
      leaveName: string,
      firstDay: string,
      lastDay: string
    ) => {
      const res = recordLeaveEntry(
        {
          contact_id: employees[employeeKey],
          leave_type_item_id: leaveType(leaveName),
          first_day: firstDay,
          last_day: lastDay,
        },
        db
      );
      if (!res.ok) {
        throw new Error(res.error || `Leave seed failed for ${employeeKey}`);
      }
    };

    addLeave('EMP0001', 'Annual leave', '2027-01-12', '2027-01-18');
    addLeave('EMP0002', 'Sick leave', '2026-12-08', '2026-12-08');
    addLeave('EMP0003', 'Unpaid leave', '2026-12-04', '2026-12-04');
    addLeave('EMP0005', 'Annual leave', '2026-12-23', '2027-01-08');

    saveSettings(
      {
        backup_drive_link: 'https://drive.google.com/drive/folders/your-backup-folder',
        backup_folder: 'D:\\CityNest Backups',
        backup_auto: true,
        backup_freq: 'Daily',
        backup_time: '18:00',
        backup_keep: 7,
        next_job_no: 1010,
        next_bill_no: 1014,
        next_task_no: 209,
      },
      db
    );

    db.prepare(
      `UPDATE businesses SET next_invoice_no = ? WHERE id = ?`
    ).run(3033, cns);
    db.prepare(
      `UPDATE businesses SET next_invoice_no = ? WHERE id = ?`
    ).run(1004, rhs);

    const backupIns = db.prepare(
      `INSERT INTO backups (at, size_bytes, result, file_path) VALUES (?, ?, 'Success', '')`
    );
    const twoMb = Math.round(2.1 * 1024 * 1024);
    backupIns.run('2026-12-09 18:00', twoMb);
    backupIns.run('2026-12-08 18:00', twoMb);
    backupIns.run('2026-12-07 18:00', twoMb);
  });

  tx();

  receiveInvoicePayment('0003024', cns, '2026-11-24', db);
  receiveInvoicePayment('0003022', cns, '2026-12-05', db);
  receiveInvoicePayment('0001002', rhs, '2026-11-27', db);
  receiveInvoicePayment('0001001', rhs, '2026-11-20', db);

  return { ok: true };
}
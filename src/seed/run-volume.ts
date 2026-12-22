/**
 * Seed ~1000 invoices (paid / due / overdue / draft), bills, transactions,
 * jobs and tasks into the live app database.
 *
 * Usage:
 *   npm run seed:volume
 *   npm run seed:volume -- --force
 *
 * Close the desktop app first if the DB is locked.
 */
import { addDaysISO, calcDocumentLine, getTodayISO } from '../shared/calc';
import { closeDb, initDatabase } from '../main/db';
import { nextCounter } from '../main/services/settings';

const MARKER = 'VOLUME_SEED_1K_V1';
const force = process.argv.includes('--force');
const TODAY = process.env.CN_TODAY || getTodayISO();

function argValue(flag: string): string | undefined {
  const i = process.argv.indexOf(flag);
  if (i >= 0 && process.argv[i + 1]) return process.argv[i + 1];
  return undefined;
}

const COUNTS = {
  invoices: 1000,
  bills: 1000,
  jobs: 200,
  tasks: 200,
  extraClients: 40,
  extraContractors: 20,
  properties: 30,
};

function pad(n: number, w = 6): string {
  return String(n).padStart(w, '0');
}

function main(): void {
  const db = initDatabase();
  const bizIdArg = argValue('--business-id');
  const bizNameArg = argValue('--business');
  let biz: { id: number; name: string; next_invoice_no: number } | undefined;
  if (bizIdArg) {
    biz = db
      .prepare(`SELECT id, name, next_invoice_no FROM businesses WHERE id = ?`)
      .get(Number(bizIdArg)) as typeof biz;
  } else if (bizNameArg) {
    biz = db
      .prepare(
        `SELECT id, name, next_invoice_no FROM businesses WHERE lower(name) LIKE lower(?) ORDER BY id LIMIT 1`
      )
      .get(`%${bizNameArg}%`) as typeof biz;
  } else {
    // Prefer a non-placeholder business (e.g. city nest services) when several exist.
    biz = db
      .prepare(
        `SELECT id, name, next_invoice_no FROM businesses
         WHERE lower(name) NOT IN ('my business', 'stress biz')
         ORDER BY sort ASC, id ASC LIMIT 1`
      )
      .get() as typeof biz;
    if (!biz) {
      biz = db
        .prepare(
          `SELECT id, name, next_invoice_no FROM businesses ORDER BY sort ASC, id ASC LIMIT 1`
        )
        .get() as typeof biz;
    }
  }
  if (!biz) {
    console.error('No business found. Start the app once, then re-run.');
    closeDb();
    process.exit(1);
  }
  const businessId = biz.id;
  console.log(`Target business: #${businessId} “${biz.name}”`);

  const already = db
    .prepare(
      `SELECT 1 AS ok FROM audit_log WHERE text = ? AND business_id = ? LIMIT 1`
    )
    .get(MARKER, businessId) as { ok: number } | undefined;
  if (already && !force) {
    console.log(
      `Volume seed already present for this business (${MARKER}). Use --force to add another batch.`
    );
    closeDb();
    process.exit(0);
  }

  const gst = db
    .prepare(`SELECT id, rate_pct FROM tax_codes WHERE name = 'GST' LIMIT 1`)
    .get() as { id: number; rate_pct: number } | undefined;
  const taxCodeId = gst?.id ?? null;
  const rate = Number(gst?.rate_pct ?? 10);

  const clientIds: number[] = (
    db
      .prepare(
        `SELECT id FROM contacts WHERE business_id = ? AND type = 'Client' AND archived = 0 ORDER BY id`
      )
      .all(businessId) as Array<{ id: number }>
  ).map((r) => r.id);

  const contractorIds: number[] = (
    db
      .prepare(
        `SELECT id FROM contacts WHERE business_id = ? AND type = 'Contractor' AND archived = 0 ORDER BY id`
      )
      .all(businessId) as Array<{ id: number }>
  ).map((r) => r.id);

  let propertyIds: number[] = (
    db
      .prepare(`SELECT id FROM properties WHERE business_id = ? ORDER BY id`)
      .all(businessId) as Array<{ id: number }>
  ).map((r) => r.id);

  const t0 = performance.now();
  console.log(`Seeding volume data into business #${businessId} (today=${TODAY})…`);

  db.transaction(() => {
    // Extra clients / contractors so lists feel populated
    const insContact = db.prepare(
      `INSERT INTO contacts
       (folio_code, business_id, type, name, first_name, last_name, company, archived)
       VALUES (?, ?, ?, ?, ?, ?, ?, 0)`
    );
    let folioSeq = Date.now() % 100000;
    const bumpFolio = (prefix: string) => {
      folioSeq += 1;
      return `${prefix}${pad(folioSeq, 6)}`;
    };

    for (let i = 1; i <= COUNTS.extraClients; i++) {
      const first = 'Vol';
      const last = `Client${i}`;
      const r = insContact.run(
        bumpFolio('VLC'),
        businessId,
        'Client',
        `${first} ${last}`,
        first,
        last,
        i % 3 === 0 ? `Vol Co ${i}` : ''
      );
      clientIds.push(Number(r.lastInsertRowid));
    }
    for (let i = 1; i <= COUNTS.extraContractors; i++) {
      const r = insContact.run(
        bumpFolio('VTR'),
        businessId,
        'Contractor',
        `Vol Contractor ${i}`,
        'Vol',
        `Contractor${i}`,
        `Trade Co ${i}`
      );
      contractorIds.push(Number(r.lastInsertRowid));
    }

    if (!clientIds.length) {
      throw new Error('Need at least one client');
    }
    const ownerId = clientIds[0];
    const insProp = db.prepare(
      `INSERT INTO properties (business_id, owner_contact_id, address, building_name, notes)
       VALUES (?, ?, ?, ?, ?)`
    );
    for (let i = 1; i <= COUNTS.properties; i++) {
      const r = insProp.run(
        businessId,
        clientIds[i % clientIds.length],
        `${100 + i} Volume Test St`,
        `Building ${i}`,
        'volume seed'
      );
      propertyIds.push(Number(r.lastInsertRowid));
    }
    if (!propertyIds.length) {
      const r = insProp.run(businessId, ownerId, '1 Volume St', 'HQ', 'volume seed');
      propertyIds = [Number(r.lastInsertRowid)];
    }

    const suppliers =
      contractorIds.length > 0 ? contractorIds : clientIds;

    const insInv = db.prepare(
      `INSERT INTO invoices
       (business_id, number, client_id, property_id, reference, issue_date, due_date,
        is_draft, paid_date, amount_paid_cents, price_mode, net_cents, gst_cents, total_cents)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'exclusive', ?, ?, ?)`
    );
    const insInvLine = db.prepare(
      `INSERT INTO invoice_lines
       (invoice_id, description, quantity, unit_price_cents, tax_code_id, rate_used,
        net_cents, gst_cents, total_cents)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const insTxn = db.prepare(
      `INSERT INTO transactions
       (audit_no, business_id, date, ref, type, contact_id, property_id, summary,
        amount_cents, invoice_id, bill_no)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    const batchTag = force ? Date.now().toString(36).slice(-4).toUpperCase() : 'A';
    let paidInv = 0;
    let dueInv = 0;
    let overdueInv = 0;
    let draftInv = 0;

    for (let i = 1; i <= COUNTS.invoices; i++) {
      const bucket = i % 4; // 0 paid, 1 overdue, 2 due, 3 draft
      const clientId = clientIds[i % clientIds.length];
      const propertyId = propertyIds[i % propertyIds.length];
      const qty = 1 + (i % 5);
      const unit = 2500 + (i % 40) * 100; // $25–$64
      const calc = calcDocumentLine(qty, unit, rate, 'exclusive');
      const number = `VOL${batchTag}${pad(i, 5)}`;

      let issue = addDaysISO(TODAY, -((i % 60) + 1));
      let due = addDaysISO(issue, 14);
      let isDraft = 0;
      let paidDate: string | null = null;
      let reference = 'Volume test';

      if (bucket === 0) {
        // Paid
        paidDate = addDaysISO(due, -2);
        if (paidDate > TODAY) paidDate = TODAY;
        reference = 'Volume paid';
        paidInv++;
      } else if (bucket === 1) {
        // Overdue unpaid
        due = addDaysISO(TODAY, -((i % 20) + 1));
        issue = addDaysISO(due, -14);
        reference = 'Volume overdue';
        overdueInv++;
      } else if (bucket === 2) {
        // Due (not overdue)
        due = addDaysISO(TODAY, (i % 21) + 1);
        issue = addDaysISO(due, -14);
        reference = 'Volume due';
        dueInv++;
      } else {
        isDraft = 1;
        reference = 'Volume draft';
        draftInv++;
      }

      const r = insInv.run(
        businessId,
        number,
        clientId,
        propertyId,
        reference,
        issue,
        due,
        isDraft,
        paidDate,
        paidDate ? calc.total_cents : 0,
        calc.net_cents,
        calc.gst_cents,
        calc.total_cents
      );
      const invId = Number(r.lastInsertRowid);
      insInvLine.run(
        invId,
        `Volume invoice line ${i}`,
        qty,
        unit,
        taxCodeId,
        rate,
        calc.net_cents,
        calc.gst_cents,
        calc.total_cents
      );

      if (paidDate) {
        const auditNo = nextCounter('next_audit_no', db);
        insTxn.run(
          auditNo,
          businessId,
          paidDate,
          number,
          'Receipt',
          clientId,
          propertyId,
          `Invoice ${number} paid`,
          calc.total_cents,
          invId,
          null
        );
      }
    }

    const insBill = db.prepare(
      `INSERT INTO bills
       (bill_no, business_id, supplier_id, property_id, reference, created_date, due_date,
        details, price_mode, net_cents, gst_cents, total_cents, priority, chart_account,
        paid_date, processed_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'exclusive', ?, ?, ?, 'Normal', 'Repairs', ?, 'VolumeSeed')`
    );
    const insBillLine = db.prepare(
      `INSERT INTO bill_lines
       (bill_no, description, quantity, unit_price_cents, tax_code_id, rate_used,
        net_cents, gst_cents, total_cents)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    let paidBill = 0;
    let dueBill = 0;
    let overdueBill = 0;
    let futureBill = 0;

    for (let i = 1; i <= COUNTS.bills; i++) {
      const bucket = i % 4;
      const supplierId = suppliers[i % suppliers.length];
      const propertyId = propertyIds[i % propertyIds.length];
      const qty = 1 + (i % 3);
      const unit = 4000 + (i % 30) * 150;
      const calc = calcDocumentLine(qty, unit, rate, 'exclusive');
      const billNo = nextCounter('next_bill_no', db);

      let created = addDaysISO(TODAY, -((i % 45) + 1));
      let due = addDaysISO(created, 14);
      let paidDate: string | null = null;
      let details = 'Volume bill';

      if (bucket === 0) {
        paidDate = addDaysISO(due, -1);
        if (paidDate > TODAY) paidDate = TODAY;
        details = 'Volume bill paid';
        paidBill++;
      } else if (bucket === 1) {
        due = addDaysISO(TODAY, -((i % 15) + 1));
        created = addDaysISO(due, -10);
        details = 'Volume bill overdue';
        overdueBill++;
      } else if (bucket === 2) {
        due = addDaysISO(TODAY, (i % 10) + 1);
        created = addDaysISO(due, -7);
        details = 'Volume bill due';
        dueBill++;
      } else {
        due = addDaysISO(TODAY, 30 + (i % 40));
        created = addDaysISO(TODAY, -((i % 5) + 1));
        details = 'Volume bill future';
        futureBill++;
      }

      insBill.run(
        billNo,
        businessId,
        supplierId,
        propertyId,
        `VB-${batchTag}-${pad(i, 4)}`,
        created,
        due,
        details,
        calc.net_cents,
        calc.gst_cents,
        calc.total_cents,
        paidDate
      );
      insBillLine.run(
        billNo,
        `Volume bill line ${i}`,
        qty,
        unit,
        taxCodeId,
        rate,
        calc.net_cents,
        calc.gst_cents,
        calc.total_cents
      );

      if (paidDate) {
        const auditNo = nextCounter('next_audit_no', db);
        insTxn.run(
          auditNo,
          businessId,
          paidDate,
          String(billNo),
          'Payment',
          supplierId,
          propertyId,
          `Bill #${billNo} paid`,
          calc.total_cents,
          null,
          billNo
        );
      }
    }

    const staffIds = (
      db
        .prepare(
          `SELECT id FROM contacts WHERE business_id = ? AND type IN ('Employee','Contractor') AND archived = 0`
        )
        .all(businessId) as Array<{ id: number }>
    ).map((r) => r.id);
    const assigneePool = staffIds.length ? staffIds : clientIds;

    const insJob = db.prepare(
      `INSERT INTO jobs
       (job_no, business_id, summary, description, property_id, client_id, assigned_contact_id,
        due_date, priority, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Medium', ?)`
    );
    for (let i = 1; i <= COUNTS.jobs; i++) {
      const jobNo = nextCounter('next_job_no', db);
      insJob.run(
        jobNo,
        businessId,
        `Volume job ${i}`,
        'Seeded volume job',
        propertyIds[i % propertyIds.length],
        clientIds[i % clientIds.length],
        assigneePool[i % assigneePool.length],
        addDaysISO(TODAY, (i % 30) - 10),
        i % 6
      );
    }

    const insTask = db.prepare(
      `INSERT INTO tasks
       (task_no, business_id, summary, property_id, contact_id, assignee, due_date, status, priority)
       VALUES (?, ?, ?, ?, ?, 'Admin', ?, ?, 'Medium')`
    );
    for (let i = 1; i <= COUNTS.tasks; i++) {
      const taskNo = nextCounter('next_task_no', db);
      insTask.run(
        taskNo,
        businessId,
        `Volume task ${i}`,
        propertyIds[i % propertyIds.length],
        clientIds[i % clientIds.length],
        addDaysISO(TODAY, (i % 20) - 5),
        i % 4
      );
    }

    const auditNo = nextCounter('next_audit_no', db);
    db.prepare(
      `INSERT INTO audit_log (audit_no, at, business_id, text, contact_id)
       VALUES (?, datetime('now'), ?, ?, NULL)`
    ).run(auditNo, businessId, MARKER);

    console.log('Invoices:', { paid: paidInv, due: dueInv, overdue: overdueInv, draft: draftInv });
    console.log('Bills:', { paid: paidBill, due: dueBill, overdue: overdueBill, future: futureBill });
    console.log(
      `Jobs ${COUNTS.jobs}, tasks ${COUNTS.tasks}, properties +${COUNTS.properties}, clients +${COUNTS.extraClients}`
    );
  })();

  const ms = performance.now() - t0;
  const invCount = (
    db.prepare(`SELECT COUNT(*) AS n FROM invoices WHERE business_id = ?`).get(businessId) as {
      n: number;
    }
  ).n;
  const billCount = (
    db.prepare(`SELECT COUNT(*) AS n FROM bills WHERE business_id = ?`).get(businessId) as {
      n: number;
    }
  ).n;
  const txnCount = (
    db
      .prepare(`SELECT COUNT(*) AS n FROM transactions WHERE business_id = ?`)
      .get(businessId) as { n: number }
  ).n;

  console.log(
    `Done in ${(ms / 1000).toFixed(1)}s — invoices=${invCount}, bills=${billCount}, transactions=${txnCount}`
  );
  console.log('Restart or refresh the app to see the new records.');
  closeDb();
}

try {
  main();
} catch (err) {
  console.error(err);
  try {
    closeDb();
  } catch {
    /* ignore */
  }
  process.exit(1);
}

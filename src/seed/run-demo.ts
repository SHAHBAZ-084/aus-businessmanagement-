/**
 * CLI demo seed (spec §17.2). Usage:
 *   npm run seed:demo
 *   npm run seed:demo -- --force
 * Environment: PBM_DATA_DIR (optional), CN_TODAY (defaults to 2026-12-10).
 */
import fs from 'fs';
import os from 'os';
import path from 'path';

process.env.CN_TODAY = process.env.CN_TODAY || '2026-12-10';

if (!process.env.PBM_DATA_DIR) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pbm-demo-seed-'));
  process.env.PBM_DATA_DIR = tmp;
  console.log('PBM_DATA_DIR (temp):', tmp);
}

import { closeDb, initDatabase } from '../main/db';
import { isDemoSeeded, seedDemoData } from './demo-data';

const force = process.argv.includes('--force');

function main(): void {
  const db = initDatabase();
  if (isDemoSeeded(db) && !force) {
    console.log('Demo data already loaded (Harbour Realty present). Use --force to replace.');
    closeDb();
    process.exit(0);
  }

  const result = seedDemoData(db, { force });
  closeDb();

  if (result.skipped) {
    console.log('Demo seed skipped (already present).');
    process.exit(0);
  }

  console.log(`Demo seed complete (CN_TODAY=${process.env.CN_TODAY}).`);
}

main();
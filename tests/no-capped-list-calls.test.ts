import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

const GROWING = [
  'contacts.list(',
  'jobs.list(',
  'tasks.list(',
  'invoices.list(',
  'bills.list(',
  'transactions.list(',
  'payroll.listPayslips(',
  'audit.list(',
] as const;

/** IPC/channel strings that must not appear in renderer (use listPage instead). */
const GROWING_CHANNELS = [
  "'contacts:list'",
  '"contacts:list"',
  "'jobs:list'",
  '"jobs:list"',
  "'tasks:list'",
  '"tasks:list"',
  "'invoices:list'",
  '"invoices:list"',
  "'bills:list'",
  '"bills:list"',
  "'transactions:list'",
  '"transactions:list"',
  "'payroll:listPayslips'",
  '"payroll:listPayslips"',
  "'audit:list'",
  '"audit:list"',
] as const;

function walkTsx(dir: string, out: string[] = []): string[] {
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name);
    const st = fs.statSync(p);
    if (st.isDirectory()) walkTsx(p, out);
    else if (/\.(tsx?|jsx?)$/.test(name)) out.push(p);
  }
  return out;
}

describe('renderer must not call capped growing-table list endpoints', () => {
  it('fails if any src/renderer file calls window.api.*.list for growing tables', () => {
    const root = path.join(process.cwd(), 'src', 'renderer');
    const hits: string[] = [];
    for (const file of walkTsx(root)) {
      const text = fs.readFileSync(file, 'utf-8');
      for (const pat of GROWING) {
        if (text.includes(`api.${pat}`) || text.includes(`.${pat}`)) {
          // Allow comments mentioning the ban
          const lines = text.split(/\r?\n/);
          lines.forEach((line, i) => {
            if (line.includes(pat) && !line.trim().startsWith('//') && !line.includes('listPage')) {
              hits.push(`${path.relative(process.cwd(), file)}:${i + 1}: ${line.trim()}`);
            }
          });
        }
      }
    }
    expect(hits).toEqual([]);
  });

  it('fails if any src/renderer file references capped IPC channel names', () => {
    const root = path.join(process.cwd(), 'src', 'renderer');
    const hits: string[] = [];
    for (const file of walkTsx(root)) {
      const text = fs.readFileSync(file, 'utf-8');
      for (const pat of GROWING_CHANNELS) {
        if (!text.includes(pat)) continue;
        const bare = pat.slice(1, -1); // contacts:list
        if (text.includes(`${bare}Page`)) continue;
        const lines = text.split(/\r?\n/);
        lines.forEach((line, i) => {
          if (line.includes(pat) && !line.trim().startsWith('//')) {
            hits.push(`${path.relative(process.cwd(), file)}:${i + 1}: ${line.trim()}`);
          }
        });
      }
    }
    expect(hits).toEqual([]);
  });
});

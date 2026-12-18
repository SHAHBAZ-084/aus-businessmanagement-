import { afterAll, describe, expect, it } from 'vitest';
import { createTestDb } from './helpers/testDb';

/**
 * Every foreign-key column must have an index whose leftmost column is that FK
 * (SQLite does not auto-index FK children).
 */
describe('foreign key columns have leading indexes', () => {
  const ctx = createTestDb('fk-idx');

  afterAll(() => ctx.close());

  it('no unindexed foreign keys', () => {
    const tables = ctx.db
      .prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE 'search_fts%'`)
      .all() as Array<{ name: string }>;

    const missing: string[] = [];
    for (const { name: table } of tables) {
      const fks = ctx.db.prepare(`PRAGMA foreign_key_list(${table})`).all() as Array<{
        table: string;
        from: string;
      }>;
      if (!fks.length) continue;

      const indexes = ctx.db.prepare(`PRAGMA index_list(${table})`).all() as Array<{
        name: string;
        origin: string;
      }>;
      const leading = new Set<string>();
      // Primary key covers PK columns
      const tableInfo = ctx.db.prepare(`PRAGMA table_info(${table})`).all() as Array<{
        name: string;
        pk: number;
      }>;
      for (const col of tableInfo) {
        if (col.pk > 0) leading.add(col.name);
      }
      for (const idx of indexes) {
        const cols = ctx.db.prepare(`PRAGMA index_info(${idx.name})`).all() as Array<{
          seqno: number;
          name: string;
        }>;
        const first = cols.find((c) => c.seqno === 0);
        if (first?.name) leading.add(first.name);
      }

      for (const fk of fks) {
        if (!leading.has(fk.from)) {
          missing.push(`${table}.${fk.from} -> ${fk.table}`);
        }
      }
    }

    expect(missing, `Unindexed FK columns:\n${missing.join('\n')}`).toEqual([]);
  });
});

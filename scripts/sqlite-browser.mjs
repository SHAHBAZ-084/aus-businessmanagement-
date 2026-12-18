/**
 * Tiny read-only SQLite browser UI for the live app DB.
 * Usage: node scripts/sqlite-browser.mjs
 */
import http from 'http';
import path from 'path';
import Database from 'better-sqlite3';

const PORT = Number(process.env.PBM_DB_UI_PORT || 8080);
const dbPath =
  process.env.PBM_DB_PATH ||
  path.join(process.env.APPDATA || '', 'CityNestBusinessManager', 'data.db');

const db = new Database(dbPath, { readonly: true, fileMustExist: true });

function html(body, title = 'City Nest DB') {
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${title}</title>
<style>
body{font-family:Segoe UI,Arial,sans-serif;margin:20px;background:#f6f7f9;color:#222}
a{color:#0b5fff;text-decoration:none}a:hover{text-decoration:underline}
.card{background:#fff;border:1px solid #ddd;border-radius:8px;padding:16px;margin-bottom:16px}
table{border-collapse:collapse;width:100%;font-size:13px;background:#fff}
th,td{border:1px solid #ddd;padding:6px 8px;text-align:left;vertical-align:top}
th{background:#eef2f7;position:sticky;top:0}
.mu{color:#666;font-size:13px}
code{background:#eef2f7;padding:1px 4px;border-radius:3px}
</style></head><body>${body}</body></html>`;
}

function listTables() {
  return db
    .prepare(
      `SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name`
    )
    .all()
    .map((r) => r.name);
}

function esc(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url || '/', `http://127.0.0.1:${PORT}`);
  try {
    if (url.pathname === '/') {
      const tables = listTables();
      const rows = tables
        .map((t) => {
          const n = db.prepare(`SELECT COUNT(*) AS n FROM "${t}"`).get().n;
          return `<tr><td><a href="/table?name=${encodeURIComponent(t)}">${esc(t)}</a></td><td>${n}</td></tr>`;
        })
        .join('');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(
        html(`
        <div class="card">
          <h1>Live database</h1>
          <p class="mu"><code>${esc(dbPath)}</code></p>
          <p><b>${tables.length}</b> tables</p>
        </div>
        <div class="card">
          <table><thead><tr><th>Table</th><th>Rows</th></tr></thead><tbody>${rows}</tbody></table>
        </div>`)
      );
      return;
    }

    if (url.pathname === '/table') {
      const name = url.searchParams.get('name') || '';
      if (!/^[A-Za-z0-9_]+$/.test(name)) {
        res.writeHead(400, { 'Content-Type': 'text/plain' });
        res.end('Invalid table');
        return;
      }
      const page = Math.max(1, Number(url.searchParams.get('page') || 1));
      const limit = 50;
      const offset = (page - 1) * limit;
      const total = db.prepare(`SELECT COUNT(*) AS n FROM "${name}"`).get().n;
      const cols = db.prepare(`PRAGMA table_info("${name}")`).all().map((c) => c.name);
      const data = db
        .prepare(`SELECT * FROM "${name}" LIMIT ? OFFSET ?`)
        .all(limit, offset);
      const head = cols.map((c) => `<th>${esc(c)}</th>`).join('');
      const body = data
        .map(
          (row) =>
            `<tr>${cols.map((c) => `<td>${esc(row[c])}</td>`).join('')}</tr>`
        )
        .join('');
      const pages = Math.max(1, Math.ceil(total / limit));
      const nav = `
        <p>
          <a href="/">← All tables</a> ·
          ${page > 1 ? `<a href="/table?name=${encodeURIComponent(name)}&page=${page - 1}">Previous</a> ·` : ''}
          Page ${page} / ${pages}
          ${page < pages ? `· <a href="/table?name=${encodeURIComponent(name)}&page=${page + 1}">Next</a>` : ''}
        </p>`;
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(
        html(
          `<div class="card"><h1>${esc(name)}</h1><p class="mu">${total} rows</p>${nav}
           <table><thead><tr>${head}</tr></thead><tbody>${body || '<tr><td colspan="99">Empty</td></tr>'}</tbody></table>
           ${nav}</div>`,
          name
        )
      );
      return;
    }

    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Not found');
  } catch (err) {
    res.writeHead(500, { 'Content-Type': 'text/plain' });
    res.end(String(err && err.message ? err.message : err));
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`SQLite browser: http://127.0.0.1:${PORT}/`);
  console.log(`DB: ${dbPath}`);
});

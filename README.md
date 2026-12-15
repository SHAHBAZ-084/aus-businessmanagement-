# Property Business Management

Offline Windows desktop app for Australian property care and maintenance businesses (City Nest Services, RHS, and more). Built to the **City Nest Business Manager – Complete Build Specification (Revision 2)**.

**Stack:** Electron · React · TypeScript · SQLite (`better-sqlite3`) · Vite

## Features

- **Multi-business** — switch working business from the top bar; each contact, job, invoice, bill, and payslip belongs to one business
- **Contacts** — clients, contractors, employees; folio, documents, leave, properties
- **Accounts** — invoices, bills, transactions, bank CSV import, GST inclusive/exclusive lines
- **Jobs & tasks** — status workflow, quotes → invoice, templates, calendar with leave
- **Payroll** — pay run, PAYG table or fallback %, payslips, YTD and leave balances
- **Reports & dashboard** — standard reports, custom builder, live dashboard tiles
- **Admin** — settings, lists, tax/PAYG, holidays, backup/restore, audit log
- **Offline-first** — local SQLite (WAL); no network calls except opening a saved Google Drive backup link

## Requirements

- Windows 10/11
- Node.js **22.12+** (Electron 45)
- npm

## Quick start

```bash
npm install
npm run dev
```

This starts Vite and Electron together. Sign in with:

| Field    | Value  |
|----------|--------|
| Username | `admin` |
| Password | `1234`  |

First run seeds **City Nest Services** and **RHS**, default lists, chart of accounts, fees, and public holidays.

> If you already have an old database under `%APPDATA%\CityNestBusinessManager\`, delete `data.db` (and `-wal`/`-shm`) to re-seed first-run defaults.

## Scripts

| Command | Description |
|---------|-------------|
| `npm run dev` | Dev: Vite + Electron |
| `npm run build` | Production renderer + main compile |
| `npm run package` | Windows NSIS installer (`release/`) |
| `npm test` | Vitest (DB, indexes, paging, counters) |
| `npm run test:e2e` | Playwright (when configured) |
| `npm run seed:demo` | Load demo dataset |
| `npm run seed:stress` | Performance seed + benches |

## Project layout

```
src/main/          Electron main process, SQLite, IPC, services
src/preload/       contextBridge API
src/renderer/      React UI
src/shared/        Types, money/GST/payroll calc, paging
src/seed/          First-run and demo seeds
migrations/        SQL migrations (001 schema, 002 performance/FTS)
tests/             Vitest DB hardening tests
assets/            Icons / logos
```

## Data location

Runtime data (not in the repo):

`%APPDATA%\CityNestBusinessManager\`

- `data.db` — SQLite database  
- `files/` — logos, templates, attachments, photos  
- `logs/` — DB / error logs  
- `migration-backups/` — pre-migration copies  

## Spec notes

- Money is stored as **integer cents**; dates as **ISO `yyyy-mm-dd`**; display **dd/mm/yyyy** and **AUD**
- Issued invoices and saved payslips are not rewritten when settings change
- Backup uses SQLite online backup + zip of `files/`

## License

Private / proprietary unless otherwise stated by the repository owner.

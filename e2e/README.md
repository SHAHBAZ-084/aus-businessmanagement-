# E2E tests (Playwright + HTTP bridge)

These tests exercise the **Vite renderer** at `http://localhost:5173` and call the desktop API through the **HTTP bridge** on `http://127.0.0.1:17865` (started automatically when Electron runs).

## Automatic stack (`npm run test:e2e`)

`e2e/global-setup.ts` will:

1. Create a temp `PBM_DATA_DIR` (first-run seed: `admin` / `1234`, City Nest Services + RHS).
2. Compile Electron (`tsc -p tsconfig.electron.json`).
3. Start Vite and Electron with `CN_TODAY=2026-12-10`.

By default setup **does not** attach to an existing `npm run dev` session (so tests get a clean `PBM_DATA_DIR`). To smoke-test against your running app instead, set `PBM_E2E_REUSE_DEV=1` (assertions then skip demo-specific business names).

## Manual / debugging

```bash
# Terminal 1
set CN_TODAY=2026-12-10
npm run dev

# Terminal 2
set CN_TODAY=2026-12-10
npx playwright test
```

Install the browser once: `npx playwright install chromium`

## Demo data

`npm run seed:demo` points at `src/seed/run-demo.ts`, which is not in this tree yet. UI tests that need section 17.2 demo contacts/invoices will require that seed (or an existing user data dir). Current smoke tests only need first-run seed.

## Electron-native Playwright

`@playwright/test` can launch Electron via `_electron`, but this project loads the UI from Vite in dev. The Chromium + bridge approach matches how `browserApi.ts` works in a normal browser and is what we run in CI.
/** Production CSP — connect-src must be exactly 'none' (spec). */
export const PRODUCTION_CSP =
  "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'none'";

export const DEV_CSP =
  "default-src 'self' http://localhost:5173 ws://localhost:5173 ws://127.0.0.1:5173; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline' http://localhost:5173; connect-src 'self' http://localhost:5173 ws://localhost:5173 ws://127.0.0.1:5173 http://127.0.0.1:17865";

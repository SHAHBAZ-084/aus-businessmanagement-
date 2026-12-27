import { PRINT_LAYOUT_CSS } from './printLayout';

/** A4 portrait width at 96 CSS px per inch. Preview scales this page to fit. */
export const PAYSLIP_PAGE_WIDTH_PX = 794;
export const PAYSLIP_PAGE_HEIGHT_PX = 1123;

/** Built-in Standard payslip HTML. Custom uploaded templates do not use this class. */
export function isBuiltInPayslipHtml(html: string): boolean {
  return /class=["']pp ps["']/.test(html);
}

/**
 * Same document Print and Save as PDF load.
 * Built-in payslip preview uses this too, then only scales it to fit.
 */
export function wrapPrintHtml(innerHtml: string, landscape = false): string {
  const payslip = isBuiltInPayslipHtml(innerHtml);
  const payslipPageCss = payslip
    ? `
  @page { size: A4 portrait; margin: 0; }
  html, body { margin: 0; background: #fff; font-family: Arial, Helvetica, sans-serif; }
  body { width: 210mm; min-height: 297mm; padding: 14mm 12mm 16mm; box-sizing: border-box; }
`
    : '';
  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<style>
  ${PRINT_LAYOUT_CSS}
  @page { size: A4 ${landscape ? 'landscape' : 'portrait'}; margin: 14mm 12mm 16mm; }
  body { margin: 0; font-family: "Nunito Sans", "Segoe UI", Arial, sans-serif; color: #111; background: #fff; }
  .pp { background: #fff; color: #111; font-size: 13.5px; }
  .pp .inv-head { display: grid; grid-template-columns: minmax(0, 1fr) max-content; column-gap: 16px; align-items: start; margin: 6px 0 16px; }
  .pp .inv-head .tt { text-align: center; font-size: 24px; font-weight: 800; margin: 0; padding-top: 6px; }
  .pp .tt { text-align: center; font-size: 24px; font-weight: 800; margin: 0; }
  .pp .sb { text-align: center; font-weight: 700; font-size: 12px; margin-top: 4px; }
  .pp .inv-head .ri { width: max-content; max-width: 48vw; text-align: left; }
  .pp .ri { flex: 0 0 auto; align-self: flex-start; width: max-content; max-width: 48%; margin: 0 0 0 auto; text-align: left; }
  .pp .inv-logo { margin: 0 0 8px; display: block; }
  .pp .inv-logo img { display: block; height: 96px; max-width: 220px; width: auto; object-fit: contain; object-position: left top; }
  .pp .ri .ri-meta { text-align: left; margin-top: 20px; }
  .pp .ri .ri-meta > div { text-align: left; white-space: nowrap; }
  .pp .ri .inv-gap { height: 8px; }
  .pp .inv-head .inv-to { margin: 0; min-width: 0; text-align: left; line-height: 1.45; overflow-wrap: break-word; }
  .pp table { width: 100%; border-collapse: collapse; margin: 16px 0; }
  .pp th { text-align: left; border-bottom: 2px solid #888; padding: 6px 4px; }
  .pp td { padding: 8px 4px; }
  .pp .r { text-align: right; }
  .pp .tot { text-align: right; border-top: 1px solid #888; padding-top: 8px; }
  .pp .tot-table { width: 100%; border-collapse: collapse; margin: 0 0 8px; }
  .pp .tot-table td { padding: 6px 4px; border-top: 1px solid #888; vertical-align: baseline; }
  .pp .tot-table tr:first-child td { border-top: 1px solid #888; }
  .pp .tot-table td.tot-gap { width: 50%; padding-left: 0; padding-right: 0; }
  .pp .tot-table tr + tr td.tot-gap { border-top-color: transparent; }
  .pp .r2 { display: flex; justify-content: space-between; gap: 10px; padding: 2px 0; }
  .pp .pt3 { width: 100%; border-collapse: collapse; margin: 14px 0 0; font-size: 12px; }
  .pp .pt3 th { text-align: right; font-size: 12.5px; padding: 3px 6px; border: 0; font-weight: 700; }
  .pp .pt3 th.h { text-align: left; font-size: 16px; font-weight: 700; }
  .pp .pt3 td { padding: 3px 6px; text-align: right; }
  .pp .pt3 td:first-child { text-align: left; }
  .pp .pt3 tr.bar td { background: #f4f4f4; padding: 5px 6px; font-weight: 700; }
  .pp .pt3 tr.hh td { font-weight: 700; padding-top: 12px; font-size: 13px; }
  .pp .pt3 tr.nn td { white-space: nowrap; font-size: 10.5px; padding-left: 20px; font-weight: 700; }
  ${payslipPageCss}
</style>
</head>
<body>${innerHtml}</body>
</html>`;
}

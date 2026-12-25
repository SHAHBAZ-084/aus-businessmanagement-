export type InvoiceContactMode = 'Owner' | 'Company';

export function invoiceContactMode(value: unknown): InvoiceContactMode {
  return value === 'Company' ? 'Company' : 'Owner';
}

export function invoiceRecipientName(input: {
  contactMode: unknown;
  firstName?: string | null;
  lastName?: string | null;
  company?: string | null;
}): string {
  if (invoiceContactMode(input.contactMode) === 'Company') {
    return String(input.company || '').trim();
  }
  return [input.firstName, input.lastName]
    .map((part) => String(part || '').trim())
    .filter(Boolean)
    .join(' ');
}

/** One display line. Saved line breaks are joined with ", " and extra spaces or commas are tidied. */
export function invoiceAddressLines(address: string | null | undefined): string[] {
  const raw = String(address || '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .trim();
  if (!raw) return [];
  const joined = raw
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join(', ');
  const tidy = joined
    .replace(/\s+,/g, ',')
    .replace(/,+/g, ',')
    .replace(/,(?=\S)/g, ', ')
    .replace(/^,+\s*/, '')
    .replace(/,+\s*$/, '')
    .replace(/\s+/g, ' ')
    .trim();
  return tidy ? [tidy] : [];
}

/** Missing flags stay on, matching invoices saved before the To-block choices. */
export function invoiceShowOn(value: unknown): boolean {
  if (value == null || value === '') return true;
  return value !== false && value !== 0 && value !== '0';
}

export function invoiceShowFlag(value: unknown, fallback = 1): number {
  if (value == null || value === '') return fallback ? 1 : 0;
  return value === false || value === 0 || value === '0' ? 0 : 1;
}

export function invoiceMobileLine(mobile: string | null | undefined, show: unknown): string {
  if (!invoiceShowOn(show)) return '';
  return String(mobile || '').trim();
}

export function invoicePropertyLines(input: {
  propertyId?: number | null;
  buildingName?: string | null;
  address?: string | null;
  showBuilding?: unknown;
  showAddress?: unknown;
}): string[] {
  if (!input.propertyId) return [];
  const building = String(input.buildingName || '').trim();
  const addressLines = invoiceAddressLines(input.address);
  const lines: string[] = [];
  if (building && invoiceShowOn(input.showBuilding)) lines.push(building);
  if (addressLines.length && invoiceShowOn(input.showAddress)) lines.push(...addressLines);
  return lines;
}

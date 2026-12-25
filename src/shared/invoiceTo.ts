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

export function invoicePropertyLines(input: {
  propertyId?: number | null;
  buildingName?: string | null;
  address?: string | null;
}): string[] {
  if (!input.propertyId) return [];
  const building = String(input.buildingName || '').trim();
  const addressLines = invoiceAddressLines(input.address);
  if (!building && addressLines.length === 0) return [];
  return [...(building ? [building] : []), ...addressLines];
}

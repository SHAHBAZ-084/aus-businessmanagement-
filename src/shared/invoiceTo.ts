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

/** Keep typed line breaks. A single line splits street or PO Box from suburb, state and postcode. */
export function invoiceAddressLines(address: string | null | undefined): string[] {
  const raw = String(address || '')
    .replace(/\r\n/g, '\n')
    .trim();
  if (!raw) return [];
  if (raw.includes('\n')) {
    return raw
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);
  }
  const comma = raw.indexOf(',');
  if (comma > 0 && comma < raw.length - 1) {
    const first = raw.slice(0, comma + 1).trim();
    const rest = raw.slice(comma + 1).trim();
    return rest ? [first, rest] : [first];
  }
  const match = raw.match(
    /^(.*\S)\s+([A-Za-z][A-Za-z .'-]*\s+(?:NSW|VIC|QLD|SA|WA|TAS|NT|ACT)\s+\d{4})$/i
  );
  if (match) return [match[1], match[2]];
  return [raw];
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
  return ['Property:', ...(building ? [building] : []), ...addressLines];
}

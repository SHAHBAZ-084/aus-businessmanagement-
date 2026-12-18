import { describe, expect, it } from 'vitest';
import { formatCategoryInvoiceNumber } from '../src/shared/invoiceNumber';

describe('formatCategoryInvoiceNumber', () => {
  it('pads four reserved zeros then code then sequence', () => {
    expect(formatCategoryInvoiceNumber(100, 1)).toBe('00001001');
  });

  it('shifts code left when sequence becomes two digits', () => {
    expect(formatCategoryInvoiceNumber(100, 10)).toBe('00010010');
  });

  it('continues shrinking leading zeros for longer sequences', () => {
    expect(formatCategoryInvoiceNumber(100, 100)).toBe('00100100');
    expect(formatCategoryInvoiceNumber(100, 1000)).toBe('01001000');
  });
});

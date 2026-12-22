import { describe, expect, it } from 'vitest';
import { escapeCsvCell } from '../src/shared/csv';

describe('CSV formula neutralization', () => {
  it('prefixes text that starts with = + - @ and leaves real numbers unchanged', () => {
    expect(escapeCsvCell('=CMD()')).toBe(`"'=CMD()"`);
    expect(escapeCsvCell('+SUM(A1)')).toBe(`"'+SUM(A1)"`);
    expect(escapeCsvCell('-1+1')).toBe(`"'-1+1"`);
    expect(escapeCsvCell('@SUM(A1)')).toBe(`"'@SUM(A1)"`);
    expect(escapeCsvCell(-12.5)).toBe('"-12.5"');
    expect(escapeCsvCell('-12.50')).toBe('"-12.50"');
    expect(escapeCsvCell('-$1,234.56')).toBe('"-$1,234.56"');
    expect(escapeCsvCell(42)).toBe('"42"');
    expect(escapeCsvCell('Harbour Realty')).toBe('"Harbour Realty"');
  });
});

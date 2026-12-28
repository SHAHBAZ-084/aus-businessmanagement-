import { describe, expect, it } from 'vitest';
import {
  jobDeleteConfirmationMatches,
  normalizeJobDeleteConfirmation,
} from '../src/shared/jobDeleteConfirm';

describe('job delete confirmation', () => {
  it('normalizes hash and spaces', () => {
    expect(normalizeJobDeleteConfirmation('  #1001  ')).toBe('1001');
  });

  it('matches numeric job numbers', () => {
    expect(jobDeleteConfirmationMatches('1001', 1001)).toBe(true);
    expect(jobDeleteConfirmationMatches('#1001', 1001)).toBe(true);
    expect(jobDeleteConfirmationMatches('1002', 1001)).toBe(false);
    expect(jobDeleteConfirmationMatches('', 1001)).toBe(false);
  });
});
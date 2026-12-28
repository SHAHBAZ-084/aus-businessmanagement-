import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

describe('crash recovery page', () => {
  it('reload button uses app.reloadMain via preload, not location.reload', () => {
    const src = fs.readFileSync(
      path.join(process.cwd(), 'src', 'main', 'crashRecovery.ts'),
      'utf-8'
    );
    expect(src).toContain('window.api.app.reloadMain');
    expect(src).not.toContain('location.reload()');
  });
});
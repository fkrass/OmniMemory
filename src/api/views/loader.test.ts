import { describe, expect, it } from 'vitest';
import { APPROVAL_UI_HTML, DASHBOARD_UI_HTML } from './loader.js';

describe('api view loader', () => {
  it('loads approve and dashboard html templates', () => {
    expect(APPROVAL_UI_HTML).toContain('Waiting for you');
    expect(DASHBOARD_UI_HTML).toContain('Your memory');
  });
});

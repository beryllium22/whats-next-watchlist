import { describe, expect, it } from 'vitest';
import { backupDue } from './recovery';
const status = { available: true, enabled: true, lastSaved: null, lastAutomatic: null, error: null, retention: 7 };
describe('automatic backup scheduling', () => {
  it('requires capability and explicit device opt-in', () => {
    expect(backupDue({ ...status, available: false }, 1)).toBe(false);
    expect(backupDue({ ...status, enabled: false }, 1)).toBe(false);
    expect(backupDue(status, 1)).toBe(true);
  });
  it('only backs up a changed revision after an hour, and does not become stuck after clock rollback', () => {
    const now = Date.parse('2026-11-01T00:00:00Z');
    const lastAutomatic = { at: new Date(now).toISOString(), revision: 3 };
    expect(backupDue({ ...status, lastAutomatic }, 4, now + 59 * 60000)).toBe(false);
    expect(backupDue({ ...status, lastAutomatic }, 4, now + 60 * 60000)).toBe(true);
    expect(backupDue({ ...status, lastAutomatic }, 3, now + 2 * 3600000)).toBe(true);
    expect(backupDue({ ...status, lastAutomatic }, 3, now + 2 * 3600000, 3)).toBe(false);
    expect(backupDue({ ...status, lastAutomatic }, 4, now - 3600000)).toBe(true);
  });
});

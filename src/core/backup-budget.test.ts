import { describe, expect, it } from 'vitest';
import { BACKUP_BUDGET_ERROR, createBackupBudget, MAX_BACKUP_WEIGHT } from './backup-budget';

/** Reuse small strings/arrays: test accounting, not actual heap exhaustion. */
describe('aggregate backup admission budget', () => {
  it('accepts the exact string-weight boundary and rejects the next value', () => {
    const budget = createBackupBudget();
    // Each entry costs exactly 64 KiB: value overhead plus UTF-16 payload.
    const text = 'a'.repeat((64 * 1024 - 64) / 2);
    for (let i = 0; i < MAX_BACKUP_WEIGHT / (64 * 1024); i++) budget.add(text);
    expect(() => budget.add(null)).toThrow(BACKUP_BUDGET_ERROR);
  });

  it('counts UTF-16 surrogate pairs, not just Unicode code points', () => {
    const budget = createBackupBudget();
    const text = '🐈'.repeat((64 * 1024 - 64) / 4);
    for (let i = 0; i < MAX_BACKUP_WEIGHT / (64 * 1024); i++) budget.add(text);
    expect(() => budget.add('')).toThrow(/memory budget/);
  });

  it('charges object property names and containers across separate records', () => {
    const budget = createBackupBudget();
    // Object + property + primitive =192; key text completes a64KiB record.
    const key = 'k'.repeat((64 * 1024 - 192) / 2);
    const record = { [key]: null };
    for (let i = 0; i < MAX_BACKUP_WEIGHT / (64 * 1024); i++) budget.add(record);
    expect(() => budget.add({})).toThrow(/Nothing was replaced or removed/);
  });

  it('limits many small array elements even when serialized text is compact', () => {
    const budget = createBackupBudget();
    const record = Array.from({ length: 1023 }, () => null);
    for (let i = 0; i < MAX_BACKUP_WEIGHT / (64 * 1024); i++) budget.add(record);
    expect(() => budget.add([])).toThrow(/memory budget/);
  });

  it('keeps unrelated backup operations independent', () => {
    const a = createBackupBudget(); const b = createBackupBudget();
    const record = 'x'.repeat((64 * 1024 - 64) / 2);
    for (let i = 0; i < MAX_BACKUP_WEIGHT / (64 * 1024); i++) a.add(record);
    expect(() => a.add(record)).toThrow();
    expect(() => b.add(record)).not.toThrow();
  });

  it('rejects excessive nesting and cycles without a stack overflow', () => {
    let nested: unknown = null;
    for (let i = 0; i < 65; i++) nested = [nested];
    expect(() => createBackupBudget().add(nested)).toThrow(/nesting/);
    const cyclic: unknown[] = []; cyclic.push(cyclic);
    expect(() => createBackupBudget().add(cyclic)).toThrow(/nesting/);
  });
});

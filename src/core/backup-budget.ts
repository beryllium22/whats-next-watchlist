/** Admission budget, not a measurement or guarantee of the JavaScript heap.
 * Count strings as UTF-16 and charge every value/property for container overhead.
 * Validation and IndexedDB may keep several copies alive; leave headroom for them.
 */
export const MAX_BACKUP_WEIGHT = 256 * 1024 ** 2;
export const BACKUP_BUDGET_ERROR = 'This backup exceeds the safe restore memory budget. Nothing was replaced or removed. Keep the original backup and app Data folder; use a smaller library copy or a future staged-import tool. Retrying this same file will not bypass the limit.';
export function createBackupBudget() {
  let weight = 0;
  const charge = (bytes: number) => {
    weight += bytes;
    if (weight > MAX_BACKUP_WEIGHT) throw new Error(BACKUP_BUDGET_ERROR);
  };
  const add = (value: unknown, depth = 0): void => {
    if (depth > 64) throw new Error('Backup nesting exceeds the safe restore limit. Nothing was replaced.');
    charge(64);
    if (typeof value === 'string') charge(value.length * 2);
    else if (value && typeof value === 'object') {
      if (Array.isArray(value)) {
        for (const item of value) add(item, depth + 1);
      } else {
        for (const key of Object.keys(value)) {
          charge(64 + key.length * 2);
          add((value as Record<string, unknown>)[key], depth + 1);
        }
      }
    }
  };
  return { add };
}

import { describe, expect, it } from 'vitest';
import { groupHistory, historyDayLabel, localDayKey } from './history-presentation';
import { getProgress, initialState } from './model';
import type { HistoryEvent } from './types';
const event = (
  id: string,
  timestamp: string,
  type: HistoryEvent['type'] = 'added',
): HistoryEvent => ({
  id,
  timestamp,
  type,
  mediaId: id,
  progress: getProgress(initialState(), id),
});

describe('history presentation', () => {
  it('collapses only consecutive additions on the same local day, preserving records and order', () => {
    const events = [
      event('a', '2026-10-31T15:00:00'),
      event('b', '2026-10-31T14:00:00'),
      event('c', '2026-10-31T13:00:00', 'progress'),
      event('d', '2026-10-31T12:00:00'),
      event('e', '2026-10-30T12:00:00'),
    ];
    const before = structuredClone(events);
    const days = groupHistory(events);
    expect(days.map((day) => day.groups.map((group) => group.map((item) => item.id)))).toEqual([
      [['a', 'b'], ['c'], ['d']],
      [['e']],
    ]);
    expect(events).toEqual(before);
    expect(days.flatMap((day) => day.groups.flat())).toEqual(events);
  });
  it('does not reorder imported records with non-monotonic dates', () => {
    const events = [
      event('a', '2026-10-31T12:00:00'),
      event('b', '2026-10-30T12:00:00'),
      event('c', '2026-10-31T11:00:00'),
    ];
    expect(groupHistory(events).map((day) => day.groups[0][0].id)).toEqual(['a', 'b', 'c']);
  });
  it('uses local midnight and calendar yesterday across DST and year boundaries', () => {
    for (const now of [
      new Date(2026, 10, 1, 23, 59),
      new Date(2027, 0, 1, 0, 1),
      new Date(2026, 2, 9, 0, 1),
    ]) {
      const yesterday = new Date(now);
      yesterday.setDate(yesterday.getDate() - 1);
      expect(historyDayLabel(now.toISOString(), now)).toBe('Today');
      expect(historyDayLabel(yesterday.toISOString(), now)).toBe('Yesterday');
      expect(localDayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0))).toBe(
        localDayKey(now),
      );
    }
  });
  it('formats older days and handles unknown dates without fabricating today', () => {
    expect(historyDayLabel('2020-01-02T12:00:00', new Date(2026, 9, 31))).toBe(
      new Date(2020, 0, 2, 12).toLocaleDateString(undefined, {
        month: 'long',
        day: 'numeric',
        year: 'numeric',
      }),
    );
    expect(historyDayLabel('bad')).toBe('Unknown date');
    expect(groupHistory([])).toEqual([]);
  });
});

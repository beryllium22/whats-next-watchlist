import type { HistoryEvent } from './types';

/** Local calendar keys, not UTC dates or elapsed 24-hour windows (DST-safe). */
export function localDayKey(timestamp: string | Date): string {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return 'unknown';
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

export function historyDayLabel(timestamp: string, now = new Date()): string {
  const key = localDayKey(timestamp);
  if (key === 'unknown') return 'Unknown date';
  if (key === localDayKey(now)) return 'Today';
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  if (key === localDayKey(yesterday)) return 'Yesterday';
  return new Date(timestamp).toLocaleDateString(undefined, {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  });
}

export interface HistoryDay {
  key: string;
  timestamp: string;
  groups: HistoryEvent[][];
}

/** Input is display order. Only adjacent records are grouped; never sort or mutate history. */
export function groupHistory(events: readonly HistoryEvent[]): HistoryDay[] {
  const days: HistoryDay[] = [];
  for (const event of events) {
    const key = localDayKey(event.timestamp);
    let day = days.at(-1);
    if (!day || day.key !== key) {
      day = { key, timestamp: event.timestamp, groups: [] };
      days.push(day);
    }
    const group = day.groups.at(-1);
    if (event.type === 'added' && group?.[0].type === 'added') group.push(event);
    else day.groups.push([event]);
  }
  return days;
}

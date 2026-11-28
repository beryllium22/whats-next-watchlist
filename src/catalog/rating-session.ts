import { createRatingsClient } from './ratings';

// Memory only: never write these values to storage, the library or diagnostic logs.
let key = '';
const listeners = new Set<() => void>();
const active = new Set<AbortController>();
const client = createRatingsClient();
export const getRatingSessionKey = () => key;
export function subscribeRatingSession(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export function setRatingSessionKey(value: string) {
  if (value === key) return;
  for (const request of active) request.abort();
  active.clear();
  key = value.slice(0, 64);
  for (const listener of listeners) listener();
}
export async function loadSessionRatings(imdbId: string, signal: AbortSignal) {
  if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
  const controller = new AbortController();
  const cancel = () => controller.abort();
  signal.addEventListener('abort', cancel, { once: true });
  active.add(controller);
  try {
    return await client(imdbId, key.trim(), controller.signal);
  } finally {
    active.delete(controller);
    signal.removeEventListener('abort', cancel);
  }
}

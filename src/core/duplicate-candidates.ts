import type { Media } from './types';
import { lowerInvariant } from './text';

const words = (title: string) =>
  lowerInvariant(title.normalize('NFKC'))
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
const similarity = (title: string, reference: string) => {
  const normalized = words(title);
  if (normalized === reference) return 2;
  const tokens = new Set(normalized.split(' ').filter(Boolean));
  const other = new Set(reference.split(' ').filter(Boolean));
  const intersection = [...tokens].filter((word) => other.has(word)).length;
  return intersection / Math.max(1, new Set([...tokens, ...other]).size);
};

/** Suggestions only: callers must require explicit selection and confirmation. */
export function duplicateCandidates(media: Media[], selected: Media, query: string): Media[] {
  const reference = words(selected.title);
  const terms = words(query).split(' ').filter(Boolean);
  return media
    .filter(
      (item) => item.id !== selected.id && terms.every((term) => words(item.title).includes(term)),
    )
    .sort(
      (a, b) =>
        similarity(b.title, reference) - similarity(a.title, reference) ||
        a.title.localeCompare(b.title) ||
        a.id.localeCompare(b.id),
    );
}

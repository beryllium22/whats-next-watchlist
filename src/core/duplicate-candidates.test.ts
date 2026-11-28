import { describe, expect, it } from 'vitest';
import { duplicateCandidates } from './duplicate-candidates';
import type { Media } from './types';
const item = (id: string, title: string): Media => ({ id, title, provider: 'custom', providerId: id, kind: 'tv', description: '', genres: [] });
describe('duplicate suggestions', () => {
  const selected = item('keep', 'The Blue Planet');
  const exact = item('exact', 'THE BLUE PLANET');
  const sequel = item('sequel', 'Blue Planet II');
  const other = item('other', 'A different show');
  it('ranks exact and shared-name suggestions without excluding unrelated manual choices', () => {
    expect(duplicateCandidates([other, sequel, selected, exact], selected, '').map(m => m.id)).toEqual(['exact', 'sequel', 'other']);
  });
  it('filters all search terms, handles unicode and never returns the current record', () => {
    expect(duplicateCandidates([selected, exact, sequel], selected, 'PLANET blue').map(m => m.id)).toEqual(['exact', 'sequel']);
    expect(duplicateCandidates([item('one', '千と千尋')], selected, '千尋')).toHaveLength(1);
    expect(duplicateCandidates([selected, other], selected, 'missing')).toEqual([]);
  });
  it('uses a deterministic tie break and does not mutate the library array', () => {
    const media = [item('b', 'Same'), item('a', 'Same')];
    expect(duplicateCandidates(media, selected, '').map(m => m.id)).toEqual(['a', 'b']);
    expect(media[0].id).toBe('b');
  });
});

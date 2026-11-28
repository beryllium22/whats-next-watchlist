import { describe, expect, it } from 'vitest';
import { resolveBuildIdentity } from './build-identity';

describe('build identity', () => {
  const sha = 'a'.repeat(40);
  const valid = { ci: true, repository: 'beryllium22/whats-next-watchlist', claimedSha: sha, checkedOutSha: sha, clean: true };
  it('identifies only a matching clean repository checkout as a CI source', () => {
    expect(resolveBuildIdentity(valid)).toEqual({ source: sha, label: 'CI build' });
  });
  it('does not mistake a synthetic local commit or ambient SHA for published provenance', () => {
    expect(resolveBuildIdentity({ ...valid, ci: false })).toEqual({ source: null, label: 'Local development build' });
    for (const override of [{ repository: 'other/repo' }, { repository: 'beryllium22/whats-next-watchlist-copy' }, { checkedOutSha: 'b'.repeat(40) }, { clean: false }, { checkedOutSha: undefined }, { claimedSha: 'main' }]) {
      expect(resolveBuildIdentity({ ...valid, ...override })).toEqual({ source: null, label: 'Unverified source build' });
    }
  });
});

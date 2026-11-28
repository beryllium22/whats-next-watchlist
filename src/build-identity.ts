export interface BuildIdentity {
  source: string | null;
  label: 'CI build' | 'Local development build' | 'Unverified source build';
}

/** Build-time inputs only. Never infer publication from a branch, version or tag. */
export function resolveBuildIdentity(input: {
  ci: boolean; repository?: string; claimedSha?: string; checkedOutSha?: string; clean: boolean;
}): BuildIdentity {
  if (!input.ci) return { source: null, label: 'Local development build' };
  const sha = input.checkedOutSha;
  if (input.repository === 'beryllium22/whats-next-watchlist' && input.clean && sha &&
      /^[a-f0-9]{40}$/.test(sha) && sha === input.claimedSha) {
    return { source: sha, label: 'CI build' };
  }
  return { source: null, label: 'Unverified source build' };
}

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

// Issue #5: exact build-only legacy sources do not implement the vulnerable optimizer.
// This is a temporary, visible risk decision, NOT a clean full-tree audit.
export const ADVISORY = 'https://github.com/advisories/GHSA-g3hv-75wg-m249';
export const EXPIRES = '2026-11-30T00:00:00Z';
export const LEGACY_HASHES = Object.freeze({
  '3.1.5': '746849f267c4868a53729225bd85c7dccd387712136fb305fcc0a3eadd4a3d9d',
  '5.1.9': '1339bca8b70e33847860daa8fc3ccfa62487e143670da01a3b718d40d5fd424f',
});
export function installedMatcher(node, root = process.cwd()) {
  if (typeof node !== 'string' || !node.startsWith('node_modules/') || node.split(/[\\/]/).includes('..')) return null;
  const directory = path.resolve(root, node);
  const lock = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8')).packages[node];
  const pkg = JSON.parse(fs.readFileSync(path.join(directory, 'package.json'), 'utf8'));
  const source = fs.readFileSync(path.join(directory, 'minimatch.js'), 'utf8');
  return { name: pkg.name, version: pkg.version, dev: lock?.dev === true && lock.version === pkg.version,
    hash: crypto.createHash('sha256').update(source).digest('hex'),
    hasOptimizer: /firstPhasePreProcess|optimizationLevel|levelTwoOptimize/.test(source) };
}

/** Follow every advisory cause; a new leaf, source, version or severity blocks the build. */
export function auditDecision(report, scope, readNode = installedMatcher, now = new Date()) {
  if (report.error || !report.metadata?.vulnerabilities || !report.vulnerabilities)
    return { blocked: true, accepted: [], reason: 'Audit report missing or invalid.' };
  const counts = report.metadata.vulnerabilities;
  if (!Number.isSafeInteger(counts.total) || counts.total < 0) return { blocked: true, accepted: [], reason: 'Invalid audit count.' };
  if (counts.total === 0 && Object.keys(report.vulnerabilities).length === 0) return { blocked: false, accepted: [], reason: 'No reported findings.' };
  if (scope === 'production' || counts.high > 0 || counts.critical > 0 || now >= new Date(EXPIRES))
    return { blocked: true, accepted: [], reason: 'Production/high/critical finding or expired exception.' };
  const accepted = new Set();
  const edges = new Map();
  const reviewed = new Set();
  let blocked = false;
  // npm audit represents mutually dependent packaging modules as cycles. Check every
  // leaf first, then require every node (including each cycle) to reach a reviewed leaf.
  // A back-edge is neither a new advisory nor evidence that a closed cycle is safe.
  for (const [name, entry] of Object.entries(report.vulnerabilities)) {
    if (!entry || entry.severity !== 'moderate' || !Array.isArray(entry.via) || !entry.via.length) {
      blocked = true; continue;
    }
    edges.set(name, []);
    for (const via of entry.via) {
      if (typeof via === 'string') {
        if (!Object.hasOwn(report.vulnerabilities, via)) blocked = true;
        edges.get(name).push(via);
        continue;
      }
      if (!via || name !== 'minimatch' || via.url !== ADVISORY || via.severity !== 'moderate' || !entry.nodes?.length) {
        blocked = true; continue;
      }
      let valid = true;
      for (const node of entry.nodes) {
        let installed; try { installed = readNode(node); } catch { valid = false; continue; }
        if (!installed || installed.name !== 'minimatch' || !installed.dev || installed.hasOptimizer ||
          installed.hash !== LEGACY_HASHES[installed.version] || !LEGACY_HASHES[installed.version]) {
          valid = false; continue;
        }
        accepted.add(`${node}@${installed.version}`);
      }
      if (valid) reviewed.add(name);
      else blocked = true;
    }
  }
  // Reverse reachability converges even for strongly connected dependency groups.
  // All direct leaves above must qualify; every reported cause must reach one of them.
  let changed = true;
  while (changed) {
    changed = false;
    for (const [name, dependencies] of edges) {
      if (!reviewed.has(name) && dependencies.some((dependency) => reviewed.has(dependency))) {
        reviewed.add(name); changed = true;
      }
    }
  }
  blocked ||= !edges.size || [...edges.keys()].some((name) => !reviewed.has(name));
  return { blocked, accepted: [...accepted], reason: blocked ? 'Unreviewed dependency finding.' : `Exact legacy build-only exception; re-review before ${EXPIRES}.` };
}

import { spawnSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { auditDecision } from './dependency-policy.mjs';

// Run after Playwright, which clears test-results. Never suppress the full audit report.
await mkdir('test-results/dependencies', { recursive: true });
let blocked = false;
for (const scope of ['all', 'production']) {
  const result = spawnSync('npm', ['audit', '--json', ...(scope === 'production' ? ['--omit=dev'] : [])], {
    encoding: 'utf8', timeout: 120000, maxBuffer: 16 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  const report = JSON.parse(result.stdout);
  await writeFile(`test-results/dependencies/${scope}.json`, JSON.stringify(report, null, 2));
  const decision = auditDecision(report, scope);
  await writeFile(`test-results/dependencies/${scope}-decision.json`, JSON.stringify(decision, null, 2));
  console.log(`AUDIT ${scope}: ${JSON.stringify(report.metadata?.vulnerabilities)}`);
  console.log(JSON.stringify(decision));
  if (report.metadata?.vulnerabilities?.total > 0) console.log(`::warning::${scope}: ${decision.reason} See the audit decision above; the full report is written on the runner and is not uploaded.`);
  if (report.metadata?.vulnerabilities?.total > 0) {
    const names = Object.keys(report.vulnerabilities ?? {});
    console.log(`Reported packages (first 25 of ${names.length}): ${JSON.stringify(names.slice(0, 25))}`);
  }
  blocked ||= decision.blocked;
}
if (blocked) throw new Error('Dependency audit gate failed. Review the audit log or reproduce the full report locally; do not downgrade or force incompatible majors to hide them.');

# Dependency policy

## Checked 27 November 2026

[GHSA-g3hv-75wg-m249](https://github.com/advisories/GHSA-g3hv-75wg-m249) was updated on 4 November 2026. The published affected range is now minimatch `>= 7.0.0, < 11.0.1`. It has not been withdrawn.

The lockfile is unchanged: modern consumers remain on **11.0.3**, and the packaging tree still installs legacy **3.1.5** (asar/glob/dir-compare) and **5.1.9** (filelist). Those legacy versions are outside the current advisory range. On 27 November 2026, `npm audit` and `npm audit --omit=dev` both reported zero findings, and `scripts/dependency-audit.mjs` accepted the reports as empty.

`EXPIRES` in `scripts/dependency-policy.mjs` remains `2026-11-30T00:00:00Z` and was not extended. After that instant, only a genuinely empty audit, or a later reviewed decision, can pass; a report that still needs the old exception is rejected. Do not force `minimatch` 11 onto the remaining 3.x and 5.x consumers. A compatible packaging-tool upgrade is still the preferred way to leave the legacy copies behind.

The 2 November 2026 notes below record the earlier, broader advisory range and are left in place as history.

## Checked 2 November 2026

The exception below was not extended. `scripts/dependency-policy.mjs` still expires at `2026-11-30T00:00:00Z`. After that instant, `auditDecision` rejects reports that still need this exception. A genuinely empty audit still passes; expiry is not an unconditional failure of every pull request.

`npm view electron-builder dist-tags --json` on 2 November 2026 reported `latest: 26.18.0`, `v26: 26.18.1`, and `next: 27.0.0-alpha.14`. That dist-tag is not a list of every stable release. The lockfile installs 26.18.0. `npm ls` shows this chain.

- `app-builder-lib` depends on `@electron/asar` 3.4.1, which depends on `minimatch` 3.1.5 and `glob` 7.2.3 (`minimatch` 3.1.5).
- `@electron/universal` 2.0.3 depends on `dir-compare` 4.2.0 (`minimatch` 3.1.5).
- `ejs` 3.1.10 depends on `jake`, which depends on `filelist` 1.0.6 (`minimatch` 5.1.9).
- The locked `electron-winstaller` 5.4.0 directly depends on `@electron/asar` (`^3.2.1`, resolved to 3.4.1). Its separate `temp` 0.9.4 → `rimraf` 2.6.3 → `glob` 7.2.3 path also reaches legacy minimatch.

The root `minimatch` is 11.0.3. The manifest override `minimatch@>=9 <11` does not apply to the 3.x and 5.x copies.

Latest `dir-compare` 5.0.0 still declares `minimatch` `^3.0.5`. Latest `@electron/asar` 4.3.1 and `filelist` 2.0.2 declare `minimatch` 10.x, and latest `glob` 14.0.3 declares `minimatch` 11.x. `electron-builder` 26.18.0 does not use those releases. A newer stable [electron-builder 26.18.1](https://github.com/electron-userland/electron-builder/releases/tag/electron-builder@26.18.1) does exist (published 26 October). Its [app-builder-lib manifest](https://github.com/electron-userland/electron-builder/blob/electron-builder%4026.18.1/packages/app-builder-lib/package.json) still pins `@electron/asar` 3.4.1 and `@electron/universal` 2.0.3 and depends on EJS 3 (`^3.1.8`). Thus its existence does not establish a compatible resolution of the legacy dependency findings. No dependency upgrade is included in this integration.

`npm audit` reports GHSA-g3hv-75wg-m249 for every installed `minimatch` below 11.0.1. A 3.x or 5.x release inside that range would still fail the gate. Replacing those copies with `minimatch` 11 changes the callable API those packages use. This file already records that the reviewed 3.1.5 and 5.1.9 sources do not contain `firstPhasePreProcess`, `optimizationLevel`, or `levelTwoOptimize`.

A preferred resolution is a tested compatible packaging-tool update whose `asar`, `glob`, `dir-compare`, and `filelist` edges no longer install `minimatch` 3.1.5 or 5.1.9, followed by a lockfile update, `npm ci`, the unit tests, the desktop tests, and the Windows portable-folder smoke. This is not the only possible remediation, but any alternative needs equivalent compatibility and source review. Do not silence the audit by extending `EXPIRES` or by forcing `minimatch` 11 onto those consumers.

## Original 0.2.0 decision

The build pins modern minimatch consumers (requested majors 9/10) to **11.0.3**, with the manifest and generated lockfile updated together. Electron builder remains 26.18.0; npm's proposed downgrade to 20.23.1 was not applied. Actual builder filtering, partial directory matches, exclusions, hidden files and universal's named matcher API have regression coverage. Windows packaging and installed-app checks must pass before merging the override.

[GHSA-g3hv-75wg-m249](https://github.com/advisories/GHSA-g3hv-75wg-m249) describes amplification in `firstPhasePreProcess()` with attacker-controlled patterns and optimizationLevel >= 2; its broad affected range includes versions below 11.0.1. [The upstream matcher documentation](https://github.com/isaacs/minimatch) explains the version-11 matcher change. A major override is not automatically compatible with every consumer.

Legacy callable consumers remain on **3.1.5** (asar/glob/dir-compare) and **5.1.9** (filelist). Their installed source does not contain `firstPhasePreProcess`, `optimizationLevel` or `levelTwoOptimize`. Their callable CommonJS API is tested. Replacing them blindly with the named-export v11 API would break those consumers.

## Narrow, expiring build-only exception

A full-tree npm audit can still report moderate affected-dependency entries for those old versions and their ancestors. This is explicitly **not a clean full-tree audit**. A temporary build-only exception accepts only this exact advisory, moderate severity, the exact installed versions above, lockfile `dev: true`, and reviewed SHA-256 hashes of the actual matcher source. Every transitive cause must lead to that reviewed leaf; another advisory, version, changed source, missing report, production finding or high/critical finding fails CI. The exception expires **November 30, 2026 at 00:00 UTC**. It must be re-reviewed, not silently extended.

The decision and original reports are retained in `test-results/dependencies/`. `scripts/dependency-policy.test.mjs` checks the policy and compatibility on Linux and Windows. The reviewed source hashes are declared in `scripts/dependency-policy.mjs`; an automated source check also confirms the vulnerable optimizer is absent. This is scoped reachability evidence for the named advisory, not proof that legacy matchers have no other resource-exhaustion risks.

Packaging patterns are repository-controlled; user catalogs, saved URLs and imported backups do not feed the packaging matcher. Builds stay isolated with read-only checkout credentials and timeouts, and contain no signing secrets. Production-only npm audit is checked separately and does not certify the Electron/Chromium runtime. Compatible upstream consumer upgrades remain the preferred final resolution.

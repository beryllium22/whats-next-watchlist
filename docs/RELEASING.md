# Publishing a tested release

The normal CI workflow builds and tests the portable Windows folder. It never publishes on a push or pull request. The separate **Publish tested release** workflow promotes an already tested artifact; it does not rebuild it.

1. Update the version in package.json and the root entries in package-lock.json together. Add docs/releases/v<VERSION>.md and keep dependency changes out of a version-only update. Describe the candidate separately from the current published download; change the README download target only when the new release is verified.
2. Open a pull request. Application unit tests, desktop/packaging/release tests, browser flows, the dependency policy and the actual Windows ZIP smoke must pass. Review the CI logs and any locally captured screenshots; browser previews do not establish native visual acceptance. Merge only the tested head.
3. After the normal main checks pass, open **Check and build Whats Next → Run workflow**, select **main**, choose **release** for `package_mode`, and enter the full current main SHA in `expected_sha`. This runs the same checks and uploads one ZIP with SHA256SUMS.txt and release-manifest.json. The manifest ties the archive hash to the exact source SHA and native test report.
4. Run **Publish tested release** from **main**, supplying that successful, manually dispatched main CI run ID within one day. It rejects pull-request, push, fork, failed and different-commit runs. A manual run without an uploaded ZIP cannot publish. No npm packages are installed in the job with contents-write permission.
5. Publication creates a draft with exactly three assets, downloads all three again and verifies their hashes, then publishes and verifies the tag. Existing release tags/drafts are never overwritten. Confirm the release page and the attached portable ZIP before sharing the download.

If upload or validation fails after draft creation, the release stays a draft for inspection. Do not rerun with an older build or move a published tag. Check the failed job and draft, then deliberately remove only that incomplete draft if appropriate, or choose a new patch version. Published assets are never replaced by this workflow.

No code-signing secret is configured. Release notes must disclose the unsigned build, any applicable dependency exception and manual acceptance boundaries. The repository remains private unless its owner separately changes access; creating a release does not change repository visibility. GitHub's automatic Source code archives do not contain a runnable Windows application.

## Windows acceptance before sharing the download

The Windows smoke check exercises backup export and restore with a synthetic library, and copying Data between two extractions of the same tested ZIP. It does not run an old installer, and it does not establish compatibility between two different versions.

- Verify the published and candidate ZIP hashes. Seed a disposable library in the published version with a shared title in two lists, progress, a bookmark, a private note and a saved site link. Close both apps, copy Data to the separately extracted candidate, and verify the records offline. Save a candidate-only edit, restart to verify it persisted, and confirm the original folder did not change. Record both package identities and the Windows version.
- Exercise the real Windows save and open dialogs for per-watchlist sharing on a candidate that includes it. Verify file name and location, cancellation, and reimport into a disposable library. Confirm that sharing does not behave like a full backup, and test the update under an ordinary non-admin Windows account.
- Open the verified candidate in a clean writable folder on Windows with normal security protections enabled. Record any unsigned-build prompts or quarantine instead of classifying a checksum or an automated test as SmartScreen or antivirus acceptance.

## CI evidence and progress screenshots

Routine desktop progress PNGs remain local to the computer running the tests; they are not included in GitHub Actions artifacts. To capture a browser preview on a development computer, build the source and run `npx playwright test tests/desktop-simplification.spec.ts --project=chromium`. Its PNGs are in `test-results/`. These fixture-based browser images are design-review evidence, not native Windows acceptance. Share selected images directly rather than through CI artifact storage.

Routine PR and main runs store no Actions artifacts or dependency caches. Read the browser, dependency audit, and Windows smoke steps in the job logs; full traces, screenshots, and detailed report files can be reproduced locally and are not uploaded automatically. A passing routine run means tests and checksum validation passed, not that anyone can download a package.

Two deliberate modes can keep one archive (200 MiB max), checksum and manifest for one day. Use **review** on the current non-main candidate branch and enter that branch's full current head SHA in `expected_sha`; download `Whats-Next-Review-Windows-x64`, verify the source SHA and run ID in the manifest and compare the ZIP SHA-256 before sharing it privately. Review packages cannot publish. Only the explicit **release** mode from main uploads `Whats-Next-PortableFolder-Windows-x64` for the separate publication workflow. Check included storage and compute headroom before using either mode; do not repeat a failed retention request without diagnosing it. Retained builds require a fresh dispatch, not rerunning a previous attempt. If it expires, dispatch a fresh run for the intended current main commit rather than substituting a different-source ZIP. An opted-in upload failure still fails the job. Existing artifacts and release assets are unchanged.

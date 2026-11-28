import { rename } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';

/** Fail a stalled harness operation without treating a timeout as success.
 * This does not cancel the operation; callers must stop the scenario on failure.
 */
export async function withDeadline(operation, label, timeoutMs = 30_000) {
  let timer;
  try {
    return await Promise.race([
      Promise.resolve().then(operation),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} did not finish within ${timeoutMs} ms.`)), timeoutMs);
      }),
    ]);
  } finally { clearTimeout(timer); }
}

/** Bound the close request itself, not only the later process-exit wait.
 * Both must succeed before relocation; never force-kill an unresponsive app.
 */
export async function closeElectronApp(app, timeoutMs = 15_000) {
  const child = app.process();
  await Promise.all([
    withDeadline(() => app.close(), 'Electron close', timeoutMs),
    waitForProcessExit(child, timeoutMs),
  ]);
}

/** Wait for the actual Electron main process, not just a disconnected UI channel.
 * Never force-kill: a process that cannot quit is a failed portable smoke check.
 */
export function waitForProcessExit(child, timeoutMs = 15_000) {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const cleanup = () => { clearTimeout(timer); child.removeListener('exit', exited); };
    const exited = () => { cleanup(); resolve(); };
    const timer = setTimeout(() => {
      cleanup(); reject(new Error(`Electron process ${child.pid} did not exit within ${timeoutMs} ms.`));
    }, timeoutMs);
    child.once('exit', exited);
    // Cover exit between the first property check and listener registration.
    if (child.exitCode !== null || child.signalCode !== null) exited();
  });
}

/** Windows may release image/AV handles briefly after process exit. Retry only
 * sharing-style failures, bounded by a deadline; a persistent lock still fails.
 * This never copies instead of renaming, kills processes, or alters permissions.
 */
export async function renameAfterExit(source, destination, {
  renameFile = rename, sleep = delay, now = () => performance.now(),
  timeoutMs = 10_000, intervalMs = 200,
} = {}) {
  const started = now();
  let attempts = 0;
  for (;;) {
    attempts++;
    try {
      await renameFile(source, destination);
      return { attempts, elapsedMs: Math.round(now() - started) };
    } catch (error) {
      const remaining = timeoutMs - (now() - started);
      if (!['EPERM', 'EBUSY'].includes(error?.code) || remaining <= 0) throw error;
      await sleep(Math.min(intervalMs, remaining));
    }
  }
}

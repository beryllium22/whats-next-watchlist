import type { Page } from '@playwright/test';

export type ProbeWindow = Window & {
  holdWrites?: boolean;
  failWrites?: boolean;
  writeAttempts?: number;
};

// Keep an actual IndexedDB transaction alive, so the next app mutation waits
// naturally. No production hooks or fake store success is involved.
export async function holdWrites(page: Page) {
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const probe = window as ProbeWindow;
        probe.holdWrites = true;
        const open = indexedDB.open('whats-next-library', 1);
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction('library', 'readwrite');
          const table = tx.objectStore('library');
          const pump = () => {
            const request = table.get('current');
            request.onsuccess = () => {
              if (probe.holdWrites) pump();
            };
          };
          pump();
          tx.oncomplete = () => db.close();
          resolve();
        };
      }),
  );
}
export async function releaseWrites(page: Page) {
  await page.evaluate(() => {
    (window as ProbeWindow).holdWrites = false;
  });
}
export async function failWrites(page: Page, fail: boolean) {
  await page.evaluate((value) => {
    (window as ProbeWindow).failWrites = value;
  }, fail);
}

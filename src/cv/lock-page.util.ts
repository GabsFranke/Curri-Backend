import type { Page } from 'puppeteer';

/**
 * Locks a headless Chrome page down before untrusted template HTML is loaded
 * into it: JavaScript off, the network off and every request except `data:` URLs aborted, so a
 * template cannot run code or call out from the server. Fonts and CV photos
 * are embedded as data URLs, so rendering needs no network. Call it right
 * after `newPage()` and before `setContent()`.
 *
 * With JavaScript off, `page.evaluate` still runs our own code (it goes through
 * the DevTools protocol, and handlers or scripts in the page do not run during
 * it), but timers and animation frames never fire, so never wait on one inside
 * an evaluate. Promise callbacks do work.
 */
export async function lockPage(page: Page): Promise<void> {
  await page.setJavaScriptEnabled(false);
  // Interception does not see everything: `<link rel=prefetch>` is fetched by
  // the browser itself and got through to the server. Offline mode stops it.
  // `data:` URLs still load while offline.
  await page.setOfflineMode(true);
  await page.setRequestInterception(true);
  page.on('request', (request) => {
    const url = request.url();
    const allowed = url.startsWith('data:') || url === 'about:blank';
    // A request answered while the page closes rejects; nothing to do then.
    void (allowed ? request.continue() : request.abort()).catch(() => {});
  });
}

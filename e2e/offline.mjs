// Installs the built app, downloads a free game, plays it once online, then
// goes offline and checks the app, the background and the game still work.
import { check, drawsPicture, leave, note, openMenu, play, run, status, turnTo } from './menu.mjs';
const BASE = process.env.BASE ?? 'https://localhost:8080';

await run('offline', { args: ['--ignore-certificate-errors'] }, async ({ context, page, log, shot }) => {
  const state = () => page.evaluate(async () => ({ isolated: crossOriginIsolated, worker: navigator.serviceWorker.controller !== null, server: await fetch('/api/me').then(() => true, () => false) }));
  const caption = page.locator('.hints__caption');

  await openMenu(page, BASE + '/');
  await caption.waitFor({ timeout: 60000 });
  await page.evaluate(() => Promise.race([navigator.serviceWorker.ready, new Promise((_, fail) => setTimeout(() => fail(new Error('no service worker')), 60000))]).then(() => undefined));
  await openMenu(page, BASE + '/');
  await caption.waitFor({ timeout: 60000 });
  const online = await state();
  check(online.isolated && online.worker && online.server, 'the service worker serves the page', JSON.stringify(online));

  // Playing once stores the engine.
  await turnTo(page, 'The Golden Mask');
  await page.keyboard.press('Enter');
  await page.locator('.spotlight__status--installed').waitFor({ timeout: 120000 });
  await play(page, log);
  check(true, 'The Golden Mask plays online');
  await leave(page);

  await context.setOffline(true);
  note('offline');
  await openMenu(page, BASE + '/');
  const offline = await state();
  check(offline.isolated && offline.worker && !offline.server, 'the menu opens', JSON.stringify(offline));
  await caption.waitFor({ timeout: 60000 }).catch(() => {});
  check(await caption.count() === 1, 'a level flies by', await caption.innerText().catch(() => 'none'));
  await shot('1-menu');
  await turnTo(page, 'The Golden Mask');
  check(await status(page) === 'Ready to play', 'the game is there', await status(page));
  await play(page, log);
  check(await drawsPicture(page), 'it plays');
  await shot('2-playing');
});

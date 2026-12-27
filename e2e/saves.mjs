// Saves the browser refuses: Chromium gives the site less room than it uses,
// and later takes that back. Takes about two minutes, most of it waiting for
// Chromium to look at the limit again, which it does every 30 seconds.
import { check, leave, openMenu, play, run, status, turnTo } from './menu.mjs';
const BASE = process.env.BASE ?? 'https://localhost:5173';
const FULL = 'Save not kept. Storage is full.';

await run('saves', { args: ['--ignore-certificate-errors'] }, async ({ context, page, log, shot }) => {
  const line = page.frameLocator('iframe').locator('.play__note');
  const command = async (text) => {
    await page.keyboard.press('/', { delay: 150 });
    await page.waitForTimeout(300);
    await page.keyboard.type(text, { delay: 30 });
    await page.keyboard.press('Enter', { delay: 150 });
  };
  const says = (text, timeout = 20000) => line.filter({ hasText: text }).waitFor({ timeout }).then(() => true, () => false);
  const session = await context.newCDPSession(page);
  const limit = async (quotaSize) => {
    await session.send('Storage.overrideQuotaForOrigin', { origin: new URL(BASE).origin, quotaSize });
    if (quotaSize !== undefined) await page.waitForTimeout(32000);
  };

  await openMenu(page, BASE + '/');
  await turnTo(page, 'The Golden Mask');
  await page.keyboard.press('Enter');
  await page.locator('.spotlight__status--installed').waitFor({ timeout: 120000 });
  await play(page, log);
  await page.waitForTimeout(5000);
  await command('play 1');
  await page.waitForTimeout(5000);

  await command('save 1');
  await page.waitForTimeout(3000);
  check(await line.count() === 0, 'an ordinary save says nothing');

  await limit(1000);
  await command('save 1');
  check(await says(FULL), 'a save the browser refuses is told');
  await shot('1-refused');
  await line.waitFor({ state: 'detached', timeout: 8000 });
  check(true, 'the line goes by itself');

  await limit(undefined);
  // It tries again after 10 seconds, then after 20 and 40 (engine/keeping.ts).
  check(await says('Save kept.', 60000), 'with room again it is kept, and told');
  await shot('2-kept');
  await line.waitFor({ state: 'detached', timeout: 8000 });
  await command('save 2');
  await page.waitForTimeout(3000);
  check(await line.count() === 0, 'the next save says nothing');

  await leave(page);
  await turnTo(page, 'The Golden Mask');
  check(await status(page) === 'Ready to play', 'the game is still there', await status(page));
});

// End to end against the running dev app: free download, play, back to the menu, test sign-in.
import { check, drawsPicture, leave, openMenu, play, run, status, title, turnTo } from './menu.mjs';
const BASE = process.env.BASE ?? 'https://localhost:5173';

await run('play', {}, async ({ page, log, shot }) => {
  await openMenu(page, BASE + '/');
  const caption = page.locator('.hints__caption');
  await caption.waitFor({ timeout: 60000 });
  check((await caption.innerText()).includes('Croft Manor'), 'the default level flies by', await caption.innerText());

  await turnTo(page, 'The Golden Mask');
  check((await status(page)).startsWith('Free download'), 'The Golden Mask is a free download', await status(page));
  await shot('1-available');
  await page.keyboard.press('Enter');
  await page.locator('.spotlight__status--installed').waitFor({ timeout: 120000 });
  check(true, 'one press downloads it', await status(page));
  await shot('2-installed');

  await play(page, log);
  check(await drawsPicture(page), 'it plays');
  await shot('3-playing');
  await leave(page);
  await caption.waitFor({ timeout: 60000 });
  check(await status(page) === 'Ready to play', 'back in the menu', `${await title(page)}, ${await status(page)}`);
  await shot('4-back');

  // The test sign-in owns the remasters, which unlocks the rest.
  await page.keyboard.press('r');
  await page.getByRole('button', { name: 'Sign in as a test player' }).click();
  const unlocked = page.getByText(/^Unlocked:/);
  await unlocked.waitFor({ timeout: 20000 });
  check(true, 'signing in unlocks', await unlocked.innerText());
  await shot('5-account');
  await page.keyboard.press('Escape');
  await page.getByRole('dialog').waitFor({ state: 'detached' });
  await turnTo(page, 'Tomb Raider II');
  check(!(await status(page)).includes('Sign in'), 'Tomb Raider II is unlocked', await status(page));
  await shot('6-unlocked');
});

// What the browser tests share: a browser, the way into the menu, and the checks.
import { chromium } from 'playwright';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const start = Date.now();
export const note = (text) => console.log(`[${((Date.now() - start) / 1000).toFixed(1)}] ${text}`);

let failed = 0;
/** Notes whether something is as it should be; the script fails at its end if anything was not. */
export function check(ok, what, found = '') {
  if (!ok) failed += 1;
  note(`${ok ? 'ok  ' : 'FAIL'} ${what}${found === '' ? '' : `: ${found}`}`);
}

/** Runs a test, closes its browser and sets the exit code. */
export async function run(name, options, test) {
  const shots = process.env.SHOTS ?? '.work/shots';
  mkdirSync(shots, { recursive: true });
  const context = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), 'trx-suite-e2e-')), {
    ignoreHTTPSErrors: true, viewport: { width: 1280, height: 720 }, channel: 'chromium',
    args: [`--use-angle=${process.env.ANGLE ?? 'swiftshader'}`, '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required', ...(options.args ?? [])],
  });
  const page = context.pages()[0] ?? await context.newPage();
  const log = [];
  page.on('console', (m) => { log.push(m.text()); if (m.type() === 'error') note(`console.error: ${m.text().slice(0, 300)} ${m.location().url}`); });
  page.on('pageerror', (e) => check(false, 'no script error in the page', e.message));
  const shot = (step) => page.screenshot({ path: `${shots}/${name}-${step}.png` });
  try {
    await test({ context, page, log, shot });
  } catch (error) {
    check(false, 'the test ran to its end', error.message);
    await shot('failed').catch(() => {});
  }
  await context.close();
  note(failed === 0 ? 'all ok' : `${failed} failed`);
  process.exitCode = failed === 0 ? 0 : 1;
}

/** Opens the app and passes its start screen. */
export async function openMenu(page, url) {
  await page.goto(url);
  await passStart(page, () => page.keyboard.press('Enter'));
}

export async function passStart(page, press) {
  await page.locator('.start__continue').waitFor({ timeout: 60000 });
  await press();
  await page.locator('.home--starting').waitFor({ state: 'detached', timeout: 10000 });
}

export const title = (page) => page.locator('.spotlight__title').innerText();
export const status = (page) => page.locator('.spotlight__status').innerText();

/** Turns the ring until a game stands in front. */
export async function turnTo(page, name) {
  for (let i = 0; i < 8; i++) {
    if (await title(page) === name) return;
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(500);
  }
  throw new Error(`${name} is not on the ring`);
}

/** Starts the game in front and waits until its engine runs. */
export async function play(page, log) {
  const from = log.length;
  await page.keyboard.press('Enter');
  const gate = page.frameLocator('iframe').locator('.play__gate');
  await gate.waitFor({ timeout: 300000 });
  await gate.getByRole('button', { name: 'Start' }).click();
  const end = Date.now() + 120000;
  while (!log.slice(from).some((line) => line.includes('Starting TRX'))) {
    if (Date.now() > end) throw new Error('the engine did not start');
    await page.waitForTimeout(200);
  }
}

/** Leaves the game for the menu, as the browser's back button does. */
export async function leave(page) {
  await page.goBack();
  await page.locator('iframe').waitFor({ state: 'detached', timeout: 30000 });
  await page.locator('.spotlight__title').waitFor({ timeout: 60000 });
}

/** Whether the game shows a picture, such as its title, and no error. Blank pages make tiny screenshots. */
export async function drawsPicture(page) {
  const end = Date.now() + 120000;
  while (Date.now() < end) {
    if (await page.frameLocator('iframe').locator('.play__error').count() > 0) return false;
    if ((await page.screenshot()).length > 300_000) return true;
    await page.waitForTimeout(500);
  }
  return false;
}

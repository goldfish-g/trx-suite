// Drives the menu with a simulated gamepad, a mouse and the keyboard.
import { check, passStart, run, title } from './menu.mjs';
const BASE = process.env.BASE ?? 'https://localhost:5173';
const GAMES = ['Tomb Raider', 'Tomb Raider II', 'Tomb Raider III', 'The Last Revelation', 'Unfinished Business', 'The Golden Mask', 'The Lost Artifact', 'Custom Levels'];
const A = 0, B = 1, X = 2, Y = 3, LB = 4, RB = 5, START = 9, L3 = 10, DOWN = 13, LEFT = 14, RIGHT = 15;

await run('input', {}, async ({ page, shot }) => {
  // A fake standard gamepad whose buttons and stick the test moves.
  await page.addInitScript(() => {
    const buttons = Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 }));
    const pad = { id: 'Test pad', index: 0, connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons, timestamp: 0 };
    navigator.getGamepads = () => [pad, null, null, null];
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    window.__press = async (index) => { Object.assign(buttons[index], { pressed: true, value: 1 }); await wait(150); Object.assign(buttons[index], { pressed: false, value: 0 }); await wait(150); };
    window.__stick = async (x) => { pad.axes[0] = x; await wait(150); pad.axes[0] = 0; await wait(150); };
    window.addEventListener('load', () => window.dispatchEvent(new Event('gamepadconnected')));
  });
  const press = async (button) => { await page.evaluate((index) => window.__press(index), button); await page.waitForTimeout(700); };
  const key = async (name) => { await page.keyboard.press(name); await page.waitForTimeout(700); };
  const place = async () => GAMES.indexOf(await title(page));
  const dialogs = () => page.getByRole('dialog').count();
  const focused = () => page.evaluate(() => document.activeElement?.getAttribute('aria-label') || document.activeElement?.textContent || '');
  /** Does something and checks how many places the ring turned by it. */
  const turns = async (what, by, act) => {
    const from = await place();
    await act();
    const to = await place();
    check(from >= 0 && to === (from + by + GAMES.length) % GAMES.length, what, `${GAMES[from]} to ${GAMES[to]}`);
  };

  await page.goto(BASE + '/');
  await passStart(page, () => page.evaluate((index) => window.__press(index), A));
  check(true, 'gamepad: A passes the start screen');
  await page.locator('.hints__caption').waitFor({ timeout: 60000 });

  await turns('gamepad: right turns the ring', 1, () => press(RIGHT));
  await turns('gamepad: left turns it back', -1, () => press(LEFT));
  await turns('gamepad: the right bumper turns it', 1, () => press(RB));
  await turns('gamepad: the left bumper turns it back', -1, () => press(LB));
  await turns('gamepad: the stick turns it', 1, async () => { await page.evaluate(() => window.__stick(1)); await page.waitForTimeout(700); });
  check(await page.locator('.spotlight .glyph--controller').count() > 0, 'gamepad: the prompts show its buttons');
  await shot('1-gamepad');
  await press(X);
  check(await dialogs() === 1, 'gamepad: X opens the details');
  const first = await focused();
  await press(DOWN);
  check(first !== '' && await focused() !== first, 'gamepad: down moves the focus', `${first} to ${await focused()}`);
  await press(B);
  check(await dialogs() === 0, 'gamepad: B closes them');
  await press(Y);
  check(await dialogs() === 1, 'gamepad: Y opens the account');
  await press(B);
  await press(START);
  check(await dialogs() === 1, 'gamepad: Start opens the settings');
  await press(B);
  check(await dialogs() === 0, 'gamepad: B closes them');
  await press(L3);
  check(await page.locator('.home--flyby').count() === 1, 'gamepad: pressing the left stick hides the menu');
  await press(L3);
  check(await page.locator('.home--flyby').count() === 0, 'gamepad: and brings it back');

  const drag = async (from, to) => {
    await page.mouse.move(from, 300);
    await page.mouse.down();
    for (let i = 1; i <= 16; i++) { await page.mouse.move(from + ((to - from) * i) / 16, 300); await page.waitForTimeout(25); }
    await page.waitForTimeout(150);
    await page.mouse.move(to, 300);
    await page.mouse.up();
    await page.waitForTimeout(1200);
  };
  await turns('mouse: dragging left turns the ring', 1, () => drag(760, 500));
  check(await page.locator('.spotlight .glyph').count() === 0, 'mouse: the prompts are buttons');
  await turns('mouse: dragging right turns it back', -1, () => drag(500, 760));
  await page.mouse.move(640, 300);
  const wheel = async (delta) => { await page.mouse.wheel(0, delta); await page.waitForTimeout(900); };
  await turns('mouse: the wheel turns it', 1, () => wheel(120));
  await turns('mouse: the wheel turns it back', -1, () => wheel(-120));
  await turns('mouse: the arrow beside it turns it', 1, async () => { await page.getByRole('button', { name: 'Next game' }).click(); await page.waitForTimeout(900); });
  await shot('2-mouse');
  await page.mouse.click(640, 280);
  await page.waitForTimeout(700);
  check(await dialogs() === 1, 'mouse: a click on the game in front opens its details');

  await key('Escape');
  check(await dialogs() === 0, 'keyboard: Escape closes them');
  await turns('keyboard: the right arrow turns the ring', 1, () => key('ArrowRight'));
  await turns('keyboard: the left arrow turns it back', -1, () => key('ArrowLeft'));
  check(await page.locator('.spotlight .glyph--keyboard').count() > 0, 'keyboard: the prompts show its keys');
  for (const [name, opens] of [['f', 'the details'], ['r', 'the account'], ['m', 'the settings']]) {
    await key(name);
    check(await dialogs() === 1, `keyboard: ${name.toUpperCase()} opens ${opens}`);
    await key('Escape');
  }
  check(await dialogs() === 0, 'keyboard: Escape closes them');
});

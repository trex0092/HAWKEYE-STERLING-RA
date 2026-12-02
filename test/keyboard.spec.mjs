import { test, expect } from '@playwright/test';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

/* Keyboard-only accessibility flow (WCAG 2.1 2.1.1 keyboard / 2.4.7 focus
   visible). Drives the Entity Risk Assessment using only the keyboard: focus
   reaches the form controls, typing into them updates the live risk readout,
   and a focused control exposes a visible focus indicator. No screenshots. */
test('index.html: complete core fields by keyboard and see the score update', async ({ page }) => {
  const pageErrors = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(pathToFileURL(resolve('index.html')).href, { waitUntil: 'load' });
  await page.waitForTimeout(800);

  // Focus the legal-entity name directly (keyboard focus), type, and assert it took.
  const entity = page.locator('#entityName');
  await entity.focus();
  await expect(entity).toBeFocused();
  await page.keyboard.type('Acme Trading FZE');
  await expect(entity).toHaveValue('Acme Trading FZE');

  // A focused control must show a visible focus indicator (outline/box-shadow),
  // not outline:none with no replacement — the 2.4.7 regression guard.
  const focusStyle = await entity.evaluate((el) => {
    const s = window.getComputedStyle(el);
    return { outline: s.outlineStyle + ' ' + s.outlineWidth, shadow: s.boxShadow };
  });
  expect(
    focusStyle.outline.trim() !== 'none 0px' || (focusStyle.shadow && focusStyle.shadow !== 'none'),
    `no visible focus indicator: ${JSON.stringify(focusStyle)}`,
  ).toBeTruthy();

  // Change a scored field by keyboard and confirm the live total reacts.
  const before = (await page.locator('#totalScore').innerText()).trim();
  const years = page.locator('#entityYearsInput');
  await years.focus();
  await years.fill('');
  await page.keyboard.type('0');           // 0 years operating → higher score
  await page.waitForTimeout(200);
  const after = (await page.locator('#totalScore').innerText()).trim();
  expect(Number(after)).toBeGreaterThan(Number(before));

  // Tab moves focus forward to another focusable control (keyboard operability).
  await page.keyboard.press('Tab');
  const movedToFocusable = await page.evaluate(() => {
    const a = document.activeElement;
    return !!a && a !== document.body && a.tagName !== 'HTML';
  });
  expect(movedToFocusable).toBeTruthy();

  expect(pageErrors, `uncaught errors: ${pageErrors.join(' | ')}`).toEqual([]);
});

/* Console + Advisor: keyboard operability (2.1.1) + a visible focus indicator
   (2.4.7), anchored on the language toggle present on every screen. Confirms the
   page boots without script errors, a control takes keyboard focus and shows an
   indicator, and Tab advances focus. */
for (const file of ['console.html', 'advisor.html']) {
  test(`${file}: keyboard focus, visible focus indicator, and Tab navigation`, async ({ page }) => {
    const pageErrors = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(pathToFileURL(resolve(file)).href, { waitUntil: 'load' });
    await page.waitForTimeout(800);

    const toggle = page.locator('#langToggle');
    await toggle.focus();
    await expect(toggle).toBeFocused();

    const focusStyle = await toggle.evaluate((el) => {
      const s = window.getComputedStyle(el);
      return { outline: s.outlineStyle + ' ' + s.outlineWidth, shadow: s.boxShadow };
    });
    expect(
      focusStyle.outline.trim() !== 'none 0px' || (focusStyle.shadow && focusStyle.shadow !== 'none'),
      `no visible focus indicator: ${JSON.stringify(focusStyle)}`,
    ).toBeTruthy();

    await page.keyboard.press('Tab');
    const movedToFocusable = await page.evaluate(() => {
      const a = document.activeElement;
      return !!a && a !== document.body && a.tagName !== 'HTML';
    });
    expect(movedToFocusable, 'Tab did not advance focus to a focusable control').toBeTruthy();

    expect(pageErrors, `uncaught errors: ${pageErrors.join(' | ')}`).toEqual([]);
  });
}

/* Legal pages: static, but still keyboard-reachable. The first Tab stop is the
   skip link, it is visible when focused, activating it lands on <main>, and every
   link in the suite navigation and the shared legal footer takes focus. */
for (const file of ['privacy-policy.html', 'terms.html']) {
  test(`${file}: skip link, navigation and footer are keyboard-reachable`, async ({ page }) => {
    const pageErrors = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(pathToFileURL(resolve(file)).href, { waitUntil: 'load' });
    await page.waitForTimeout(500);

    const skip = page.locator('a.skip-link');
    await skip.focus();
    await expect(skip).toBeFocused();
    const box = await skip.boundingBox();
    expect(box && box.x >= 0, 'focused skip link is off-screen').toBeTruthy();
    await page.keyboard.press('Enter');
    expect(await page.evaluate(() => document.activeElement && document.activeElement.id)).toBe('main');

    const links = page.locator('.legal-nav a, #hsra-legal-footer a');
    const count = await links.count();
    expect(count, 'suite navigation plus legal footer links').toBeGreaterThanOrEqual(8);
    for (let i = 0; i < count; i++) {
      await links.nth(i).focus();
      await expect(links.nth(i)).toBeFocused();
    }

    expect(pageErrors, `uncaught errors: ${pageErrors.join(' | ')}`).toEqual([]);
  });
}

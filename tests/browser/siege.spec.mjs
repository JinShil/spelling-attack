import { test, expect } from '@playwright/test';

// The mock gives the tests control over when a device actually starts and finishes speaking.
async function controlledVoice(page) {
  await page.addInitScript(() => {
    const controls = { calls: [], active: 0, maximum: 0, hold: false, late: null, finish: null };
    window.testVoice = controls;
    class Voice extends EventTarget {
      get speaking() { return controls.active > 0; }
      getVoices() { return [{ name: 'Test English', lang: 'en-US', localService: true, default: true }]; }
      speak(utterance) {
        controls.active++;
        controls.maximum = Math.max(controls.active, controls.maximum);
        controls.calls.push(utterance.text);
        const start = utterance.onstart, end = utterance.onend;
        controls.late = () => { start?.(); end?.(); };
        const done = () => {
          if (controls.finish !== done) return;
          controls.finish = null; controls.active--; end?.();
        };
        controls.finish = done;
        start?.();
        if (!controls.hold) setTimeout(done, 35);
      }
      cancel() { controls.active = 0; controls.finish = null; }
    }
    Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: new Voice() });
    Object.defineProperty(window, 'SpeechSynthesisUtterance', { configurable: true, value: class { constructor(text) { this.text = text; } } });
  });
}

async function importList(page, text, filename = 'Practice.txt') {
  await page.getByRole('button', { name: 'Word lists' }).click();
  await page.locator('#word-file').setInputFiles({ name: filename, mimeType: 'text/plain', buffer: Buffer.from(text) });
  await page.getByRole('button', { name: 'Use this list' }).click();
}
async function enter(page) {
  await page.getByRole('button', { name: /^(Start|Continue) siege$/ }).click();
  await page.getByRole('button', { name: 'I heard it' }).click();
}
async function answer(page, word) {
  await expect(page.getByRole('button', { name: 'Cast', exact: true })).toBeEnabled();
  await page.getByRole('textbox', { name: 'Your spelling' }).fill(word);
  await page.getByRole('textbox', { name: 'Your spelling' }).press('Enter');
}

test('a custom word is heard, corrected, placed in the village, and practiced', async ({ page }, info) => {
  await controlledVoice(page);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto('./');
  await expect(page.getByRole('heading', { name: /Lantern\s*Keep/ })).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: info.outputPath('title.png') });
  await importList(page, '\uFEFFknight\r\nKNIGHT\r\n\r\n');
  await expect(page.locator('#wave-summary')).toHaveText('1 word·1 wave');
  await enter(page);
  await expect(page.locator('#cast')).toBeEnabled();
  expect(await page.evaluate(() => window.testVoice.calls.at(-1))).toMatch(/^knight.*armor/);
  await expect(page.locator('body')).not.toContainText('knight', { useInnerText: true });
  await page.screenshot({ path: info.outputPath('battle.png') });
  await answer(page, 'nite');
  await expect(page.getByText('Try that spelling again.')).toBeVisible();
  await expect(page.locator('#answer')).toHaveValue('nite');
  await answer(page, 'KNIGHT');
  await page.getByRole('button', { name: 'East bank' }).click();
  await expect(page.getByRole('heading', { name: 'The keep is safe!' })).toBeVisible();
  await expect(page.getByText('Your attempt · nite')).toBeVisible();
  await page.getByRole('button', { name: 'Practice missed words' }).click();
  await expect(page.getByText('Untimed rematch')).toBeVisible();
  await answer(page, 'knight');
  await page.getByRole('button', { name: 'Return to results' }).click();
  await page.getByRole('button', { name: 'Back to village' }).click();
  await page.reload();
  await page.getByRole('button', { name: 'Your village' }).click();
  await expect(page.locator('.bank').filter({ hasText: 'East bank' })).toContainText('1 landmark');
  await page.getByRole('button', { name: 'Back to keep' }).click();
  await page.getByRole('button', { name: 'Review last siege' }).click();
  await expect(page.getByText('Your attempt · nite')).toBeVisible();
  expect(errors).toEqual([]);
});

test('only the audible turn can advance, including replay, tab changes and stale events', async ({ page }) => {
  await controlledVoice(page);
  await page.goto('./');
  await importList(page, 'lantern');
  await enter(page);
  await expect(page.locator('#cast')).toBeEnabled();
  await page.locator('#answer').fill('lan');
  await page.evaluate(() => { window.testVoice.hold = true; });
  await page.getByRole('button', { name: 'Hear again' }).click();
  await expect(page.locator('#turn-status')).toHaveText('Listen to the caller…');
  const meter = await page.locator('#clock-fill').getAttribute('style');
  await expect(page.getByRole('button', { name: 'Hear again' })).toBeDisabled();
  await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 220)));
  await expect(page.locator('#clock-fill')).toHaveAttribute('style', meter);
  await page.evaluate(() => {
    window.oldSpeechEnd = window.testVoice.late;
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    document.dispatchEvent(new Event('visibilitychange'));
    delete document.hidden;
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(page.getByRole('heading', { name: 'Siege paused' })).toBeVisible();
  await page.getByRole('button', { name: 'Resume', exact: true }).click();
  await expect(page.locator('#turn-status')).toHaveText('Listen to the caller…');
  await page.evaluate(() => window.oldSpeechEnd());
  await expect(page.locator('#cast')).toBeDisabled();
  await page.evaluate(() => window.testVoice.finish());
  await expect(page.locator('#cast')).toBeEnabled();
  await expect(page.locator('#answer')).toHaveValue('lan');
  await expect(page.locator('#health .full')).toHaveCount(3);
  expect(await page.evaluate(() => window.testVoice.maximum)).toBe(1);
});

test('a reload restores the next unheard word and compact viewport controls stay reachable', async ({ page }) => {
  await controlledVoice(page);
  await page.goto('./');
  await importList(page, 'compass\nfeather\ncrystal');
  await enter(page);
  await expect(page.locator('#cast')).toBeEnabled();
  const first = await page.evaluate(() => window.testVoice.calls.at(-1));
  await answer(page, first);
  await page.reload();
  await enter(page);
  await expect(page.locator('#cast')).toBeEnabled();
  const next = await page.evaluate(() => window.testVoice.calls.at(-1));
  expect(next).not.toBe(first);
  await expect(page.getByText('1 / 3 cleared')).toBeVisible();
  await page.setViewportSize({ width: 390, height: 355 });
  await expect.poll(() => page.locator('#scene,#answer,#cast,#hear').evaluateAll(elements =>
    elements.every(el => { const r = el.getBoundingClientRect(); return r.top >= 0 && r.bottom <= 356 && r.height > 32; }))).toBe(true);
});

test('the packaged voice speaks a custom word after a failed download and makes only same-origin requests', async ({ page }) => {
  test.skip(!await page.evaluate(() => typeof AudioContext === 'function'), 'This browser test runtime has no audio output engine.');
  await page.addInitScript(() => {
    Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: undefined });
  });
  const requests = [];
  page.on('request', r => requests.push(r.url()));
  let attempts = 0;
  await page.route('**/flite-slt.wasm', route => ++attempts === 1 ? route.fulfill({ status: 503, body: '' }) : route.continue());
  await page.goto('./');
  await importList(page, 'photosynthesis');
  expect(attempts).toBe(0);
  await page.getByRole('button', { name: 'Start siege' }).click();
  await expect(page.locator('#check-status')).toContainText('Audio could not play');
  await page.getByRole('button', { name: 'Hear test again' }).click();
  await page.getByRole('button', { name: 'I heard it' }).click();
  await expect(page.locator('#cast')).toBeEnabled({ timeout: 12_000 });
  await answer(page, 'photosynthesis');
  await expect(page.getByRole('heading', { name: 'Wave cleared' })).toBeVisible();
  expect(attempts).toBe(2);
  expect(requests.filter(url => /^https?:/.test(url)).every(url => new URL(url).origin === 'http://127.0.0.1:4180')).toBe(true);
});

test('the full 40-word siege clears eight waves and keeps all eight buildings', { tag: '@campaign' }, async ({ page }) => {
  test.setTimeout(100_000);
  await controlledVoice(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('./');
  const words = 'absolute academy acoustic adjacent adventure ancient anonymous antique aperture apprentice aquatic arctic atmosphere audacity autumn avenue balance beacon brilliant bronze canyon caravan cavern celestial century ceremony chamber character circuit citadel climate coastal colossal companion concert confident conserve crescent curious current'.split(' ');
  await importList(page, words.join('\n'));
  await enter(page);
  const heard = [];
  for (let i = 0; i < words.length; i++) {
    await expect(page.locator('#cast')).toBeEnabled();
    const cue = await page.evaluate(() => window.testVoice.calls.at(-1));
    heard.push(cue);
    await answer(page, cue);
    if ((i + 1) % 5 === 0) await page.getByRole('button', { name: i % 2 ? 'West bank' : 'East bank' }).click();
  }
  await expect(page.getByRole('heading', { name: 'The keep is safe!' })).toBeVisible();
  expect(heard.sort()).toEqual(words.sort());
  await page.getByRole('button', { name: 'Back to village' }).click();
  await page.getByRole('button', { name: 'Your village' }).click();
  await expect(page.getByText('8 landmarks rescued on the banks of Lantern Keep.')).toBeVisible();
});

test('a timed breach ends a one-shield wave and the retry can win', { tag: '@campaign' }, async ({ page }) => {
  await controlledVoice(page);
  await page.goto('./');
  await importList(page, 'owl');
  await enter(page);
  await expect(page.locator('#cast')).toBeEnabled();
  await page.evaluate(() => {
    const key = 'spelling-attack.lantern-keep.v1';
    const checkpoint = JSON.parse(localStorage.getItem(key));
    checkpoint.run.shields = 1;
    localStorage.setItem(key, JSON.stringify(checkpoint));
  });
  await page.reload();
  await enter(page);
  await expect(page.locator('#health .full')).toHaveCount(1);
  await expect(page.getByRole('heading', { name: 'The gate has fallen' })).toBeVisible({ timeout: 22_000 });
  await expect(page.getByText('Reached the gate')).toBeVisible();
  await page.getByRole('button', { name: 'Retry wave' }).click();
  await expect(page.locator('#health .full')).toHaveCount(3);
  await answer(page, 'owl');
  await page.getByRole('button', { name: 'West bank' }).click();
  await expect(page.getByRole('heading', { name: 'The keep is safe!' })).toBeVisible();
});

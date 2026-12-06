import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';
import { fixture, serve } from './fixture.mjs';
import { defaults } from '../src/model.mjs';

test('public demo and private journal work in Chromium', async t => {
  const { handler, databaseCalls } = await fixture(t);
  const url = await serve(t, handler);
  delete process.env.JOURNAL_SESSION_SECRET;
  const browser = await chromium.launch(process.env.BROWSER_EXECUTABLE
    ? { executablePath: process.env.BROWSER_EXECUTABLE }
    : { channel: 'chrome' });
  t.after(() => browser.close());
  const desktop = await browser.newPage({ viewport: { width: 1300, height: 900 } });
  const mobile = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = [];
  const archiveRequests = [];
  for (const page of [desktop, mobile]) {
    page.setDefaultTimeout(5000);
    page.on('pageerror', error => errors.push(error.message));
    page.on('request', request => {
      if (new URL(request.url()).pathname === '/api/archive') archiveRequests.push(request.method());
    });
  }

  await desktop.goto(url);
  await desktop.getByRole('link', { name: 'Create my journal' }).waitFor();
  await desktop.getByRole('link', { name: 'Sign in' }).waitFor();
  await desktop.getByRole('link', { name: 'Flip through the demo' }).click();
  await desktop.getByText('Fictional demo · Read-only', { exact: true }).last().waitFor();
  const left = desktop.locator('.book:not(.measure) > .leaf').first();
  await left.getByText(/long way to the library/).waitFor();
  assert.equal(await desktop.locator('.book > .right').isVisible(), true);
  await desktop.getByRole('button', { name: 'Next page' }).click();
  await desktop.locator('.turn-layer').waitFor({ state: 'attached' });
  await desktop.locator('.turn-layer').waitFor({ state: 'detached' });
  await left.getByText(/little tea timer/).waitFor();

  await desktop.getByRole('button', { name: 'Tech Log', exact: true }).click();
  await left.getByText(/little tea timer/).waitFor();
  await left.getByText('Technical', { exact: true }).waitFor();
  await left.getByRole('button', { name: 'View in Daily Log' }).click();
  assert.equal(await desktop.locator('#ndemo-timer').first().count(), 1);
  await desktop.getByRole('button', { name: 'Search demo', exact: true }).click();
  await desktop.getByLabel('Keywords').fill('neighborhood');
  await desktop.getByRole('button', { name: /I drew a map of the neighborhood/ }).click();
  await left.getByText(/drew a map of the neighborhood/).waitFor();
  await desktop.getByRole('button', { name: 'Habit Log', exact: true }).click();
  await left.getByRole('heading', { name: 'Walk after lunch' }).waitFor();
  await desktop.getByRole('button', { name: 'Reflections', exact: true }).click();
  await left.getByText(/pay attention to one small thing/).waitFor();
  assert.equal(await desktop.getByRole('button', { name: /Write a reflection|Edit reflection|Journal settings/ }).count(), 0);
  await mobile.goto(url + '/demo');
  await mobile.getByText(/long way to the library/).first().waitFor();
  assert.equal(await mobile.locator('.book > .right').isVisible(), false);
  await mobile.getByRole('button', { name: 'Next page' }).click();
  await mobile.locator('.book > .leaf').first().getByText(/little tea timer/).waitFor();
  assert.deepEqual(archiveRequests, []);
  assert.equal(databaseCalls(), 0);

  process.env.JOURNAL_ORIGIN = url;
  process.env.JOURNAL_SESSION_SECRET = randomBytes(32).toString('hex');
  const password = 'My sample journal password';
  const next = 'My replacement journal password';
  async function signup(page, username) {
    await page.goto(url + '/signup');
    await page.getByLabel('Username').fill(username);
    await page.getByLabel('Password', { exact: true }).fill(password);
    await page.getByRole('button', { name: 'Create my journal' }).click();
    await page.getByRole('heading', { name: 'Save your recovery code' }).waitFor();
    const code = await page.locator('#code').textContent();
    assert.match(code, /^[a-f0-9-]{71}$/);
    await page.getByRole('link', { name: 'I saved it. Open my journal' }).click();
    await page.waitForURL(url + '/journal');
    return code;
  }

  const desktopCode = await signup(desktop, 'desk_reader');
  await desktop.locator('.index').getByRole('button', { name: /Daily Log/ }).click();
  await left.getByText('A fresh page.').waitFor();
  await signup(mobile, 'mobile_reader');
  await desktop.getByRole('button', { name: 'Journal settings' }).click();
  const archive = { version: 1, ...defaults() };
  const marker = '<img data-imported src="missing" onerror="window.importedMarkupRan=true">Literal markup';
  archive.tags[2].name = marker;
  archive.notes.push({ id: 'imported', body: marker, date: '2026-12-05', tags: ['tag2'] });
  archive.reflections.push({ id: 'reflection', body: marker, date: '2026-12-05', period: 'Weekly', links: ['imported'] });
  await desktop.getByLabel('Import previous journal (.json)').setInputFiles({
    name: 'sample-export.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(archive)),
  });
  await desktop.getByRole('status').getByText('Saved to your journal').waitFor();
  await desktop.getByRole('button', { name: 'Tech Log', exact: true }).click();
  await desktop.getByRole('button', { name: 'Search journal', exact: true }).click();
  await desktop.getByLabel('Keywords').fill('Literal markup');
  await desktop.getByRole('button', { name: /Literal markup/ }).click();
  await left.locator('.chip').getByText(marker, { exact: true }).waitFor();
  await left.locator('.writing').getByText(marker, { exact: true }).waitFor();
  await left.getByRole('button', { name: 'View in Daily Log' }).click();
  await left.locator('#nimported').waitFor();
  await desktop.getByRole('button', { name: 'Reflections', exact: true }).click();
  await left.locator('.writing').getByText(marker, { exact: true }).waitFor();
  assert.equal(await desktop.locator('[data-imported]').count(), 0);
  assert.equal(await desktop.evaluate(() => window.importedMarkupRan), undefined);
  assert.deepEqual((await (await mobile.request.get(url + '/api/archive')).json()).data.notes, []);

  await desktop.getByRole('button', { name: 'Journal settings' }).click();
  const download = desktop.waitForEvent('download');
  await desktop.getByRole('button', { name: 'Export JSON', exact: true }).click();
  assert.deepEqual(JSON.parse(await readFile(await (await download).path(), 'utf8')), archive);
  await desktop.getByRole('button', { name: 'Sign out' }).click();
  await desktop.waitForURL(url + '/');
  await desktop.getByRole('link', { name: 'Sign in', exact: true }).click();
  await desktop.getByRole('link', { name: 'Forgot password?' }).click();
  await desktop.getByLabel('Username').fill('desk_reader');
  await desktop.getByLabel('Recovery code').fill(desktopCode);
  await desktop.getByLabel('New password').fill(next);
  await desktop.getByRole('button', { name: 'Reset password' }).click();
  await desktop.getByRole('heading', { name: 'Save your recovery code' }).waitFor();
  assert.notEqual(await desktop.locator('#code').textContent(), desktopCode);
  await desktop.getByRole('link', { name: 'I saved it. Sign in' }).click();
  await desktop.getByLabel('Username').fill('desk_reader');
  await desktop.getByLabel('Password', { exact: true }).fill(next);
  await desktop.getByRole('button', { name: 'Sign in', exact: true }).click();
  await desktop.waitForURL(url + '/journal');
  assert.equal((await (await desktop.request.get(url + '/api/archive')).json()).data.notes[0].id, 'imported');
  assert.deepEqual(errors, []);
});

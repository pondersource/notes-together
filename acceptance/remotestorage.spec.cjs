// The only test here with the real rs.js, the service worker and a real storage server.
const { test, expect } = require('@playwright/test');
const { connect, signUp } = require('./rs-stub/real.cjs');
const { createNote, deleteOpenNote, editor, noteInList, openFirstTime, openNote, typeAfter } = require('./app.cjs');

// Devices look for changes every ten seconds.
test('a note reaches a fresh browser, and its changes come back', async ({ browser, contextOptions, request }) => {
  const account = await signUp(request, 'http://localhost:8342');
  const contexts = [];
  const open = async () => {
    const context = await browser.newContext(contextOptions);
    contexts.push(context);
    const page = await context.newPage();
    await openFirstTime(page);
    return page;
  };
  const login = async page => {
    await page.locator('.rs-widget').click();
    await connect(page, account);
    await expect(page.locator('.rs-widget')).toHaveClass(/rs-state-connected/);
  };

  const page = await open();
  await createNote(page, 'Early bird', 'Before any storage');
  await login(page);

  const fresh = await open();
  await login(fresh);
  await openNote(fresh, 'Early bird');
  await expect(editor(fresh)).toContainText('Before any storage');

  await openNote(page, 'Early bird');
  await typeAfter(fresh, 'Before any storage', ', and changed');
  await expect(editor(page)).toContainText('Before any storage, and changed', { timeout: 30_000 });

  await deleteOpenNote(fresh);
  // Armadietto 0.6.6 gives the folders above a removed file no new version, so other devices only look
  // for changes after the next save.
  await openNote(fresh, 'Welcome to Notes Together');
  await createNote(fresh, 'Night owl', 'After removing one');
  await expect(noteInList(page, 'Night owl')).toBeVisible({ timeout: 30_000 });
  await expect(noteInList(page, 'Early bird')).toHaveCount(0);
  await Promise.all(contexts.map(context => context.close()));
});

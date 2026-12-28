const { test: base, expect } = require('@playwright/test');
const { fixtures } = require('./rs-stub/playwright.cjs');
const { chooseInAppMenu, createNote, deleteOpenNote, editor, noteInList, openFirstTime, openNote, typeAfter } = require('./app.cjs');

const test = base.extend(fixtures);

const folder = '/documents/notes/';

/** The saved notes that contain the text. */
const savedNotes = (storage, text) => storage.paths(folder)
  .filter(path => !path.startsWith(folder + 'savedSearches/'))
  .map(path => ({ path, ...storage.json(path) }))
  .filter(note => note.content.includes(text));

async function savedNote(storage, text) {
  await expect.poll(() => savedNotes(storage, text)).toHaveLength(1);
  return savedNotes(storage, text)[0];
}

/** A note as Litewrite saves it, which uses the same folder. */
const litewriteNote = (content, title = content.split('\n')[0]) => ({
  id: '6f1c2b8e-3f0a-4d53-9a55-0d9a3c1e7b42',
  title,
  content,
  lastEdited: Date.UTC(2026, 0, 2),
  '@context': 'http://remotestorage.io/spec/modules/documents/text',
});
const litewritePath = folder + litewriteNote('').id;

test('a note is saved while typing, and can be edited later', async ({ page, storage }) => {
  await openFirstTime(page);
  await createNote(page, 'Groceries', 'Milk');
  const note = await savedNote(storage, 'Milk');
  expect(note.path).toBe(folder + note.id);
  expect(note.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  expect(note.title).toMatch(/^Groceries/);
  expect(note.content).toContain('<h1>Groceries</h1>');
  expect(note.mimeType).toBe('text/html;hint=SEMANTIC');
  expect(note.isLocked).toBe(false);
  expect(note['@context']).toBe('http://remotestorage.io/spec/modules/documents/note');
  expect(storage.contentType(note.path)).toBe('application/json; charset=UTF-8');

  await page.reload();
  await openNote(page, 'Groceries');
  await typeAfter(page, 'Milk', ' and bread');
  const edited = await savedNote(storage, 'Milk and bread');
  expect(edited.path).toBe(note.path);
  expect(edited.date).toBe(note.date);
});

test('a deleted note leaves the storage, but a locked one does not', async ({ page, storage }) => {
  await openFirstTime(page);
  await createNote(page, 'Old plan', 'Obsolete');
  const { path } = await savedNote(storage, 'Obsolete');

  await page.getByRole('button', { name: 'Open Editor menu' }).click();
  await page.getByRole('menuitem', { name: 'Lock note' }).click();
  await expect.poll(() => storage.json(path).isLocked).toBe(true);
  await deleteOpenNote(page);
  await expect(page.getByText('First, unlock “Old plan')).toBeVisible();
  expect(storage.paths()).toContain(path);

  await page.getByRole('button', { name: 'Unlock note' }).click();
  await expect.poll(() => storage.json(path).isLocked).toBe(false);
  await deleteOpenNote(page);
  await expect(noteInList(page, 'Old plan')).toHaveCount(0);
  await expect.poll(() => storage.paths()).not.toContain(path);
});

// The app focuses the editor before it is on the page, so nothing is typed until the user clicks in the note.
test.fixme('a new note is ready to type in when no note was open', async ({ page }) => {
  await openFirstTime(page);
  await deleteOpenNote(page);
  await expect(editor(page)).toHaveCount(0);
  await page.getByRole('button', { name: 'Create new note' }).click();
  await expect(editor(page)).toBeFocused();
});

test('two devices show the same notes, also while a note is open', async ({ page, storage, newDevice }) => {
  await openFirstTime(page);
  await createNote(page, 'Holiday', 'Tent');
  await savedNote(storage, 'Tent');

  const other = await newDevice();
  await openFirstTime(other);
  await openNote(other, 'Holiday');
  await typeAfter(other, 'Tent', ' and stove');
  await expect(editor(page)).toContainText('Tent and stove');

  await deleteOpenNote(other);
  await expect(noteInList(page, 'Holiday')).toHaveCount(0);
});

test('a note from Litewrite appears, changes and goes away', async ({ page, storage }) => {
  await storage.write(litewritePath, litewriteNote('Written elsewhere\nFirst version'));
  await openFirstTime(page);
  await openNote(page, 'Written elsewhere');
  await expect(editor(page)).toContainText('First version');

  await storage.write(litewritePath, litewriteNote('Renamed elsewhere\nSecond version'));
  await expect(noteInList(page, 'Renamed elsewhere')).toBeVisible();
  await expect(editor(page)).toContainText('Second version');

  await storage.remove(litewritePath);
  await expect(noteInList(page, 'elsewhere')).toHaveCount(0);
});

test('a note made offline survives a reload and is saved once the storage is back', async ({ page, storage }) => {
  await openFirstTime(page);
  storage.offline = true;
  await createNote(page, 'On the train', 'No network here');
  await expect(page.getByText('Network request failed')).toBeVisible();
  await page.reload();
  await expect(noteInList(page, 'On the train')).toBeVisible();
  expect(savedNotes(storage, 'No network here')).toHaveLength(0);

  storage.offline = false;
  await storage.notify();
  await savedNote(storage, 'No network here');
});

test('changes to the same note on two sides are both kept', async ({ page, storage }) => {
  await openFirstTime(page);
  await createNote(page, 'Shared list', 'Apples');
  const { path, ...note } = await savedNote(storage, 'Apples');

  storage.offline = true;
  await typeAfter(page, 'Apples', ' 123');
  await expect(page.getByText('Network request failed')).toBeVisible();
  await storage.write(path, { ...note, content: note.content.replace('Apples', 'Apples xyz') });
  storage.offline = false;
  await storage.notify();

  await expect(page.getByText('then select ‘Clear Deleted & Inserted styles’')).toBeVisible();
  await expect.poll(() => storage.json(path).content).toMatch(/123.*xyz|xyz.*123/);
  await expect(editor(page)).toContainText('123');
  await expect(editor(page)).toContainText('xyz');
});

test('a search saved as a tag is offered on every device until it is deleted', async ({ page, storage, newDevice }) => {
  const path = folder + 'savedSearches/BREAD HOLIDAY';
  const suggestion = device => device.locator('datalist option[value="holiday bread"]');
  await openFirstTime(page);
  await page.getByPlaceholder('Enter search or select tag').fill('holiday bread');
  await chooseInAppMenu(page, 'Save search as tag');
  await expect.poll(() => storage.json(path)?.original).toBe('holiday bread');

  const other = await newDevice();
  await openFirstTime(other);
  await expect(suggestion(other)).toBeAttached();

  await chooseInAppMenu(page, 'Delete tag');
  await expect.poll(() => storage.paths()).not.toContain(path);
  await expect(suggestion(other)).not.toBeAttached();
});

test.describe('without a connection', () => {
  test.use({ connected: false });

  test('notes from before connecting are uploaded, and stay after disconnecting', async ({ page, storage }) => {
    await openFirstTime(page);
    await createNote(page, 'Early bird', 'Before any storage');
    await storage.write(litewritePath, litewriteNote('Already there'));

    await page.locator('.rs-widget').click();
    await page.locator('button.rs-choose-rs').click();
    await page.getByPlaceholder('user@provider.com').fill(storage.userAddress);
    await page.getByRole('button', { name: 'Connect', exact: true }).click();
    await savedNote(storage, 'Before any storage');
    await expect(noteInList(page, 'Already there')).toBeVisible();

    await page.locator('.rs-box-connected .rs-disconnect').click();
    await expect(page.locator('.rs-widget')).not.toHaveClass(/rs-state-connected/);
    await page.reload();
    await expect(noteInList(page, 'Early bird')).toBeVisible();
    await expect(noteInList(page, 'Already there')).toBeVisible();
    expect(savedNotes(storage, 'Before any storage')).toHaveLength(1);
  });
});

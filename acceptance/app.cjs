// What the tests do in the app, whichever rs.js it runs on.
const { expect } = require('@playwright/test');

const noteList = page => page.getByRole('list', { name: 'note titles' });
const noteInList = (page, text) => noteList(page).getByRole('listitem').filter({ hasText: text });
const editor = page => page.locator('[data-slate-editor]');

/** Opens the app in a browser that did not have it yet. The app then makes an empty note to start with. */
async function openFirstTime(page) {
  await page.goto('/');
  await expect(editor(page)).toBeVisible();
}

/** Makes a note from a title and one line of text. */
async function createNote(page, title, text) {
  const before = await editor(page).elementHandle();
  await page.getByRole('button', { name: 'Create new note' }).click();
  // The editor is a new element once it shows the new note.
  await page.waitForFunction(element => !element.isConnected, before);
  await expect(editor(page)).toBeFocused();
  await page.keyboard.type(title);
  await page.keyboard.press('Enter');
  await page.keyboard.type(text);
  await expect(noteInList(page, title)).toBeVisible();
}

/** Types at the end of a paragraph of the open note. */
async function typeAfter(page, text, added) {
  const paragraph = editor(page).locator('p').filter({ hasText: text });
  const { width, height } = await paragraph.boundingBox();
  await paragraph.click({ position: { x: width - 2, y: height / 2 } });
  // The editor notices a moment later where the cursor is, and then shows the kind of text there.
  await expect(page.getByTitle('Open block type menu')).toHaveText('Paragraph');
  await page.keyboard.type(added);
}

async function openNote(page, title) {
  await noteInList(page, title).click();
  await expect(editor(page)).toContainText(title);
}

async function chooseInAppMenu(page, item) {
  await page.getByRole('button', { name: 'Open application menu' }).click();
  await page.getByRole('menuitem', { name: item }).click();
}

async function deleteOpenNote(page) {
  await chooseInAppMenu(page, 'Delete or Share selected note');
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
}

module.exports = { chooseInAppMenu, createNote, deleteOpenNote, editor, noteInList, openFirstTime, openNote, typeAfter };

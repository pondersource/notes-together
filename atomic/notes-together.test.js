// Tests of the version for Atomic
// SPDX-License-Identifier: MIT

import {appTable, cleanHtml, linkTarget, matches, noteFromFile, saveEdit, titleOf, view} from './notes-together-0.1.0.js';

const core = 'https://atomicdata.dev/properties/';
const prefix = 'notes-together-note/v1:';
const names = ['content', 'mime-type', 'date', 'locked'];
const HTML = 'text/html;hint=SEMANTIC';

/** Just enough of an Atomic app's `store` for the functions that keep data. */
function fakeStore(columns = {}) {
  const rows = new Map();
  let next = 0;
  return {
    rows,
    getData: async () => ({table: 'table', rowClass: 'class'}),
    getColumns: async () => columns,
    getRows: async () => [...rows.values()],
    getResource: async subject => rows.get(subject) ?? {error: new Error('not found')},
    async newResource({parent, isA, propVals}) {
      const subject = 'row' + next++;
      const values = {[core + 'parent']: parent, [core + 'isA']: isA, ...propVals};
      rows.set(subject, {
        subject,
        get: property => values[property],
        set(property, value) { values[property] = value; },
        remove(property) { delete values[property]; },
        async save() {},
        async destroy() { rows.delete(subject); }
      });
      return rows.get(subject);
    },
    subscribe() {}
  };
}

describe('cleanHtml', () => {
  it('keeps what text means and drops scripts, handlers and styles', () => {
    expect(cleanHtml('<h1 style="color:red" onclick="x()">Hi</h1><script>x()</script><p><b>bold</b> <span class="a">plain</span></p>'))
      .toBe('<h1>Hi</h1><p><strong>bold</strong> plain</p>');
    expect(cleanHtml('<svg onload="x()"><text>in</text></svg><iframe src="https://a.example"></iframe>')).toBe('');
  });

  it('keeps only links that go somewhere safe', () => {
    expect(cleanHtml('<a href="javascript:x()">bad</a><a href="https://a.example/" target="_top">good</a>'))
      .toBe('bad<a href="https://a.example/">good</a>');
    expect(linkTarget(' JaVaScRiPt:x()')).toBeUndefined();
  });

  it('keeps pictures that are in the note, and turns those on the web into links', () => {
    expect(cleanHtml('<img src="data:image/png;base64,AA==" alt="dot" onerror="x()">'))
      .toBe('<img src="data:image/png;base64,AA==" alt="dot">');
    expect(cleanHtml('<img src="https://a.example/spy.gif" alt="a cat">')).toBe('<a href="https://a.example/spy.gif">a cat</a>');
  });

  it('keeps checklists as upstream writes them', () => {
    const checklist = '<ul><li><input type="checkbox" checked="">done</li><li><input type="checkbox">to do</li></ul>';
    expect(cleanHtml(checklist)).toBe(checklist);
  });

  it('takes blocks out of the paragraphs that editing in a browser leaves around them', () => {
    expect(cleanHtml('<div>one<ul><li>two</li></ul>three</div>')).toBe('<p>one</p><ul><li>two</li></ul><p>three</p>');
  });

  it('gives the same when it runs twice', () => {
    const once = cleanHtml('<div><div>a &lt;img src=x onerror=y&gt;</div><table><tr><td colspan="2">b</td></tr></table></div>');
    expect(cleanHtml(once)).toBe(once);
    expect(once).toContain('&lt;img');
  });
});

describe('titleOf', () => {
  it('prefers the highest heading, then the first line', () => {
    expect(titleOf('<p>first</p><h2>Second</h2><h1>Top</h1>', HTML)).toBe('Top');
    expect(titleOf('<p> </p><ul><li>milk</li><li>eggs</li></ul>', HTML)).toBe('milk');
    expect(titleOf('\n# Plan *b*\ntext', 'text/markdown;hint=COMMONMARK')).toBe('Plan b');
    expect(titleOf('', HTML)).toBe('Untitled');
  });
});

describe('matches', () => {
  it('finds the start of every word, without accents or markup', () => {
    const note = {content: '<p>Café</p><p>crème brûlée</p>', 'mime-type': HTML};
    expect(matches(note, 'cafe BRUL')).toBe(true);
    expect(matches(note, 'afe')).toBe(false);
    expect(matches(note, 'strong')).toBe(false);
    expect(matches(note, '')).toBe(true);
  });
});

describe('noteFromFile', () => {
  it('cleans web pages and keeps other text as it is', () => {
    expect(noteFromFile('a.HTML', '<title>x</title><p onclick="x()">hi</p>')).toEqual({content: '<p>hi</p>', 'mime-type': HTML});
    expect(noteFromFile('a.md', '# <b>hi')).toEqual({content: '# <b>hi', 'mime-type': 'text/markdown;hint=COMMONMARK'});
    expect(noteFromFile('a.txt', '<b>hi')).toEqual({content: '<b>hi', 'mime-type': 'text/plain'});
  });
});

describe('saving', () => {
  it('saves an edit to the same note', async () => {
    const table = await appTable(fakeStore(), prefix, names);
    const first = await saveEdit(table, {content: '<p>one</p>', 'mime-type': HTML}, '');
    const second = await saveEdit(table, {...first.note, content: '<p>two</p>'}, '<p>one</p>');
    expect(second).toMatchObject({separate: false, note: {subject: first.note.subject, name: 'two'}});
    expect(await table.list()).toMatchObject([{content: '<p>two</p>', name: 'two'}]);
  });

  it('keeps both versions when the note was changed or deleted elsewhere', async () => {
    const store = fakeStore();
    const table = await appTable(store, prefix, names);
    const {note} = await saveEdit(table, {content: '<p>one</p>', 'mime-type': HTML}, '');
    await table.save({...note, content: '<p>theirs</p>'});
    const mine = await saveEdit(table, {...note, content: '<p>mine</p>'}, '<p>one</p>');
    expect(mine.separate).toBe(true);
    expect((await table.list()).map(each => each.content)).toEqual(['<p>theirs</p>', '<p>mine</p>']);

    await table.remove(mine.note.subject);
    expect((await saveEdit(table, {...mine.note, content: '<p>again</p>'}, '<p>mine</p>')).separate).toBe(true);
    expect((await table.list()).map(each => each.content)).toEqual(['<p>theirs</p>', '<p>again</p>']);
  });

  it('refuses a note that is too long', async () => {
    const table = await appTable(fakeStore(), prefix, names);
    await expect(saveEdit(table, {content: 'a'.repeat(600_001), 'mime-type': 'text/plain'}, '')).rejects.toThrow('too long');
    expect(await table.list()).toEqual([]);
  });

  it('moves saved text to the columns once they exist', async () => {
    const columns = Object.fromEntries(names.map(name => [name, 'https://a.example/' + name]));
    const store = fakeStore(columns);
    const date = '2026-12-28T10:00:00.000Z';
    const row = await store.newResource({parent: 'table', isA: ['class'], propVals: {
      [core + 'name']: 'one',
      [core + 'description']: prefix + JSON.stringify({content: '<p>one</p>', 'mime-type': HTML, date, locked: true})
    }});
    await (await appTable(store, prefix, names)).moveToColumns();
    expect(row.get(core + 'description')).toBeUndefined();
    expect(names.map(name => row.get(columns[name]))).toEqual(['<p>one</p>', HTML, date, true]);
  });
});

describe('view', () => {
  it('lists notes and shows one without running what is in it', async () => {
    const store = fakeStore();
    await (await appTable(store, prefix, names)).save({name: 'Hello', content: '<h1>Hello</h1><img src="x" onerror="x()">', 'mime-type': HTML, locked: true});
    const root = document.createElement('div');
    await view({root, store});
    root.querySelector('.all li button').click();
    await vi.waitFor(() => expect(root.querySelector('.content')?.innerHTML).toBe('<h1>Hello</h1>'));
    const shown = [...root.querySelectorAll('.one > .bar button:not([hidden])')].map(button => button.textContent);
    expect(shown).toContain('Unlock');
    expect(shown).not.toContain('Edit');
    expect(shown).not.toContain('Delete');
  });
});

// Notes Together for Atomic, after https://github.com/DougReeder/notes-together
// Copyright © 2021–2026 Doug Reeder, 2026 Ponder Source
// SPDX-License-Identifier: MIT

const core = 'https://atomicdata.dev/properties/';
const parent = core + 'parent';
const isA = core + 'isA';
const name = core + 'name';
const description = core + 'description';

/**
 * The rows of this app's table. When the table has all of `columnNames`, each
 * field is a column. Until Atomic makes those columns, the fields are kept as
 * JSON in the description; `moveToColumns` moves them once the columns exist.
 */
export async function appTable(store, prefix, columnNames) {
  const {table, rowClass} = await store.getData();
  if (!table || !rowClass) throw new Error('This app needs a table in Atomic.');
  const columns = (await store.getColumns?.(rowClass)) ?? {};
  const typed = columnNames.every(column => columns[column]);

  /** The fields kept as JSON, `undefined` for a row without them. */
  function savedAsText(row) {
    const text = row.get(description);
    if (typeof text !== 'string' || !text.startsWith(prefix)) return;
    return JSON.parse(text.slice(prefix.length));
  }

  function read(row) {
    const record = {subject: row.subject, name: row.get(name) || ''};
    let old;
    try {
      old = savedAsText(row);
    } catch {
      return {...record, broken: true};
    }
    for (const column of columnNames) {
      const value = (typed ? row.get(columns[column]) : undefined) ?? old?.[column];
      if (value !== undefined) record[column] = value;
    }
    return {...record, old: Boolean(old)};
  }

  function fill(row, record) {
    row.set(name, record.name);
    if (!typed) {
      row.set(description, asText(record));
      return;
    }
    for (const column of columnNames) {
      if (hasValue(record[column])) row.set(columns[column], record[column]);
      else if (row.get(columns[column]) !== undefined) row.remove(columns[column]);
    }
    if (row.get(description)?.startsWith(prefix)) row.remove(description);
  }

  function hasValue(value) {
    return value !== undefined && value !== '' && value !== false;
  }

  function fieldsOf(record) {
    return Object.fromEntries(columnNames
      .filter(column => hasValue(record[column]))
      .map(column => [column, record[column]]));
  }

  function asText(record) {
    return prefix + JSON.stringify(fieldsOf(record));
  }

  async function own(subject) {
    const row = await store.getResource(subject);
    if (row.error || row.get(parent) !== table || !row.get(isA)?.includes(rowClass)) {
      throw new Error('This is not a row of this app.');
    }
    return row;
  }

  return {
    /** The row as it is saved now, `undefined` when it is gone. */
    async get(subject) {
      const row = await store.getResource(subject);
      if (!row.error && row.get(parent) === table) return read(row);
    },
    async list() {
      return (await store.getRows({table, rowClass})).map(read);
    },
    async moveToColumns() {
      if (!typed) return;
      for (const row of await store.getRows({table, rowClass})) {
        const record = read(row);
        if (!record.old) continue;
        fill(row, record);
        try {
          await row.save();
        } catch {
          // Someone who may only read keeps seeing the row as it is.
          return;
        }
      }
    },
    /** Saves a row and gives its subject. */
    async save(record) {
      if (record.subject) {
        const row = await own(record.subject);
        fill(row, record);
        await row.save();
        return record.subject;
      }
      const fields = typed
        ? Object.fromEntries(Object.entries(fieldsOf(record))
            .map(([column, value]) => [columns[column], value]))
        : {[description]: asText(record)};
      const row = await store.newResource({
        parent: table, isA: [rowClass], propVals: {[name]: record.name, ...fields}
      });
      return row.subject;
    },
    async remove(subject) {
      await (await own(subject)).destroy();
    },
    subscribe: draw => store.subscribe(table, draw)
  };
}

function element(tag, properties = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(properties)) {
    if (key === 'role' || key.startsWith('aria-')) node.setAttribute(key, value);
    else node[key] = value;
  }
  node.append(...children);
  return node;
}

async function confirmed(store, title) {
  return store.ui?.confirm ? store.ui.confirm({title, danger: true}) : window.confirm(title);
}

/** The fields of a note as upstream saves them in remoteStorage. */
const columnNames = ['content', 'mime-type', 'date', 'locked'];
const HTML = 'text/html;hint=SEMANTIC';
const TITLE_MAX = 400;
const CONTENT_MAX = 600_000;

const isHtml = mimeType => /^text\/html/.test(mimeType ?? HTML);

const BLOCKS = new Set(['P', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'UL', 'OL', 'LI', 'BLOCKQUOTE', 'PRE', 'HR',
  'TABLE', 'THEAD', 'TBODY', 'TFOOT', 'TR', 'TD', 'TH', 'CAPTION', 'DL', 'DT', 'DD']);
const KEPT = new Set([...BLOCKS, 'BR', 'STRONG', 'EM', 'U', 'S', 'SUB', 'SUP', 'MARK', 'CODE', 'KBD', 'Q', 'CITE']);
const RENAMED = {B: 'STRONG', I: 'EM', STRIKE: 'S', DEL: 'S', DIV: 'P', SECTION: 'P', ARTICLE: 'P'};
const DROPPED = new Set(['HEAD', 'TITLE', 'SCRIPT', 'STYLE', 'TEMPLATE', 'NOSCRIPT', 'IFRAME', 'OBJECT', 'EMBED',
  'SVG', 'MATH', 'TEXTAREA', 'SELECT', 'BUTTON', 'AUDIO', 'VIDEO', 'CANVAS']);
const NUMBERS = {OL: ['start'], TD: ['colspan', 'rowspan'], TH: ['colspan', 'rowspan']};
/** Blocks that hold only text, so a block inside one is taken out of it. */
const TEXT_BLOCKS = new Set(['P', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6']);

/** The web address in `text`, `undefined` for any other kind of link. */
export function linkTarget(text) {
  try {
    const url = new URL(text);
    if (['http:', 'https:', 'mailto:', 'tel:'].includes(url.protocol)) return url.href;
  } catch {
    // Not a full address.
  }
}

/**
 * Copies `source`, keeping what the text means and nothing else: no scripts,
 * styles, event handlers or pictures that would be loaded from the web.
 */
function clean(source) {
  const result = document.createDocumentFragment();
  for (const node of source.childNodes) {
    if (node.nodeType === Node.TEXT_NODE) result.append(node.data);
    if (node.nodeType !== Node.ELEMENT_NODE) continue;
    const original = node.tagName.toUpperCase();
    if (DROPPED.has(original)) continue;
    const tag = RENAMED[original] ?? original;
    if (tag === 'IMG') {
      const src = node.getAttribute('src') ?? '';
      if (/^data:image\//i.test(src)) result.append(element('img', {src, alt: node.alt}));
      else if (linkTarget(src)) result.append(element('a', {href: linkTarget(src)}, node.alt || src));
    } else if (tag === 'INPUT') {
      if (node.type !== 'checkbox') continue;
      const box = element('input', {type: 'checkbox'});
      box.toggleAttribute('checked', node.checked);
      result.append(box);
    } else if (tag === 'A' && linkTarget(node.getAttribute('href'))) {
      result.append(element('a', {href: linkTarget(node.getAttribute('href'))}, clean(node)));
    } else if (TEXT_BLOCKS.has(tag)) {
      result.append(textBlock(tag, clean(node)));
    } else if (KEPT.has(tag)) {
      const copy = element(tag, {}, clean(node));
      for (const attribute of NUMBERS[tag] ?? []) {
        const value = node.getAttribute(attribute);
        if (/^\d{1,4}$/.test(value)) copy.setAttribute(attribute, value);
      }
      result.append(copy);
    } else {
      result.append(clean(node));
    }
  }
  return result;
}

/** `content` as one text block, or as several when it has blocks of its own. */
function textBlock(tag, content) {
  if (![...content.children].some(child => BLOCKS.has(child.tagName))) return element(tag, {}, content);
  const result = document.createDocumentFragment();
  let line;
  for (const child of [...content.childNodes]) {
    if (BLOCKS.has(child.tagName)) {
      result.append(child);
      line = undefined;
    } else if (line) {
      line.append(child);
    } else if (child.nodeType !== Node.TEXT_NODE || child.data.trim()) {
      line = element(tag, {}, child);
      result.append(line);
    }
  }
  return result;
}

function toHtml(fragment) {
  return element('div', {}, fragment).innerHTML;
}

/** Parses without running or loading anything in `html`. */
const parse = html => clean(new DOMParser().parseFromString(html, 'text/html').body);

export const cleanHtml = html => toHtml(parse(html));

/** The words of a note, for searching and for its title. */
function plainText(content, mimeType) {
  if (!isHtml(mimeType)) return content;
  const body = new DOMParser().parseFromString(content, 'text/html').body;
  for (const block of body.querySelectorAll([...BLOCKS, 'BR'].join())) block.after('\n');
  return body.textContent;
}

/** A note is named after its highest heading, or else its first line. */
export function titleOf(content, mimeType) {
  let text = '';
  if (isHtml(mimeType)) {
    const body = new DOMParser().parseFromString(content, 'text/html').body;
    for (const heading of ['h1', 'h2', 'h3']) {
      text ||= [...body.querySelectorAll(heading)].map(each => each.textContent.trim()).find(Boolean) ?? '';
    }
  }
  text ||= plainText(content, mimeType).split('\n').map(line => line.trim()).find(Boolean) ?? '';
  if (/^text\/markdown/.test(mimeType)) text = text.replace(/^(#+|>)\s*|[*_`~]/g, '');
  return text.replace(/\s+/g, ' ').slice(0, TITLE_MAX) || 'Untitled';
}

const simplify = text => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** Whether every word of `search` starts a word of the note. */
export function matches(note, search) {
  const text = ' ' + simplify(plainText(note.content, note['mime-type'])).replace(/[^\p{L}\p{N}]+/gu, ' ');
  return simplify(search).split(/[^\p{L}\p{N}]+/u).every(word => text.includes(' ' + word));
}

/** What a file becomes as a note. */
export function noteFromFile(fileName, text) {
  if (/\.html?$/i.test(fileName)) return {content: cleanHtml(text), 'mime-type': HTML};
  if (/\.(md|markdown)$/i.test(fileName)) return {content: text, 'mime-type': 'text/markdown;hint=COMMONMARK'};
  return {content: text, 'mime-type': 'text/plain'};
}

/** Checks a note and adds what follows from its content. */
function complete(note) {
  if (note.content.length > CONTENT_MAX) {
    throw new Error('This note is too long to save. Take out a picture or split the note.');
  }
  return {...note, name: titleOf(note.content, note['mime-type']), date: new Date().toISOString()};
}

/**
 * Saves an edited note. `base` is the content the edit started from. When
 * someone changed or deleted the note since, their version stays as it is and
 * the edit becomes a note of its own.
 */
export async function saveEdit(table, note, base) {
  const record = complete(note);
  let separate = false;
  if (note.subject) {
    const stored = await table.get(note.subject);
    separate = !stored || stored.content !== base;
    if (separate) delete record.subject;
  }
  return {note: {...record, subject: await table.save(record)}, separate};
}

const escaped = text => toHtml(element('p', {textContent: text}));

/** A row added in Atomic's own table has a name and no content yet. */
const withContent = row => ({...row, content: row.content ?? (row.name ? escaped(row.name) : '')});

const css = `
  .notes { display: grid; grid-template-columns: minmax(14rem, 22rem) 1fr; height: 100vh; box-sizing: border-box; }
  .notes > section { overflow: auto; padding: 1.25rem; min-width: 0; box-sizing: border-box; }
  .notes > .all { border-inline-end: 1px solid #8884; }
  .notes h1.app { margin: 0; font-size: 1.5rem; }
  .notes .bar { display: flex; flex-wrap: wrap; gap: .5rem; margin-block: .75rem; align-items: center; }
  .notes .bar input[type=search] { flex: 1 1 100%; box-sizing: border-box; font: inherit; }
  .notes .all ul { padding: 0; margin: 0; list-style: none; }
  .notes .all li { border-block-start: 1px solid #8884; }
  .notes .all li p { margin: .75rem 0; }
  .notes .all li button { display: grid; gap: .15rem; width: 100%; padding: .65rem .5rem; border: 0; border-radius: 0; background: none; color: inherit; font: inherit; text-align: start; cursor: pointer; }
  .notes .all li button[aria-current=true] { background: var(--t-color-bg-1, #8882); }
  .notes .all li strong { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .notes .all li small { opacity: .75; }
  .notes .back { display: none; }
  .notes .tools button { min-width: 2.25rem; }
  .notes .content { overflow-wrap: anywhere; line-height: 1.5; max-width: 48rem; }
  .notes .content[contenteditable=true], .notes .plain textarea { min-height: 50vh; padding: .75rem; border: 1px solid #8886; border-radius: .5rem; }
  .notes .plain { white-space: pre-wrap; }
  .notes .plain textarea { box-sizing: border-box; width: 100%; font: inherit; }
  .notes .content img { max-width: 100%; }
  .notes .content table { border-collapse: collapse; }
  .notes .content :is(td, th) { border: 1px solid #8886; padding: .25rem .5rem; }
  .notes .content blockquote { margin-inline: 0; padding-inline-start: 1rem; border-inline-start: 3px solid #8886; }
  .notes .content pre { overflow: auto; }
  .notes [role=status]:empty { display: none; }
  .notes [hidden] { display: none; }
  @media (max-width: 700px) {
    .notes { display: block; height: auto; }
    .notes > .all { border: 0; }
    .notes.open > .all, .notes:not(.open) > .one { display: none; }
    .notes .back { display: inline-block; }
  }
`;

const FORMATS = [
  ['B', 'Bold', 'bold'], ['I', 'Italic', 'italic'],
  ['H1', 'Title', 'formatBlock', 'h1'], ['H2', 'Heading', 'formatBlock', 'h2'], ['¶', 'Normal text', 'formatBlock', 'p'],
  ['•', 'Bulleted list', 'insertUnorderedList'], ['1.', 'Numbered list', 'insertOrderedList'],
  ['❝', 'Quote', 'formatBlock', 'blockquote']
];

const SAVE_AFTER_MS = 1000;

export async function view({root, store}) {
  const table = await appTable(store, 'notes-together-note/v1:', columnNames);
  let notes = [];
  /** The note on screen: the note, the content it was opened with, and whether it has unsaved changes. */
  let current;
  let timer;
  let saving = Promise.resolve();
  let isSaving = false;
  let actions = Promise.resolve();

  const button = (textContent, onclick, properties = {}) =>
    element('button', {type: 'button', textContent, onclick, ...properties});

  const search = element('input', {type: 'search', placeholder: 'Search', 'aria-label': 'Search notes', oninput: () => drawList()});
  const file = element('input', {type: 'file', accept: '.html,.htm,.md,.markdown,.txt,text/*', multiple: true, hidden: true, 'aria-label': 'Files to import'});
  const list = element('ul');
  const listStatus = element('p', {role: 'status'});
  const all = element('section', {className: 'all'},
    element('h1', {className: 'app', textContent: 'Notes'}),
    element('div', {className: 'bar'},
      button('New note', () => run(startNote), {className: 'atomic-button'}),
      button('Import', () => file.click()), file, search),
    listStatus, list);

  const edit = button('Edit', () => { current.editing = true; drawNote(); focusEditor(); });
  const done = button('Done', () => run(async () => { await flush(); current.editing = false; }), {className: 'atomic-button'});
  const lock = button('', () => run(toggleLock));
  const remove = button('Delete', () => run(removeNote));
  const tools = element('div', {className: 'bar tools', role: 'toolbar', 'aria-label': 'Text style'},
    ...FORMATS.map(([label, title, command, value]) => button(label, () => {
      document.execCommand(command, false, value);
    }, {title, 'aria-label': title, onmousedown: event => event.preventDefault()})));
  const noteStatus = element('p', {role: 'status'});
  const body = element('div');
  const bar = element('div', {className: 'bar'},
    button('Back', () => run(closeNote), {className: 'back'}), edit, done, lock, remove);
  const one = element('section', {className: 'one', 'aria-label': 'Note'}, bar, tools, noteStatus, body);
  const main = element('main', {className: 'notes atomic-ui'}, all, one);
  root.replaceChildren(element('style', {textContent: css}), main);

  function say(message = '') {
    listStatus.textContent = current ? '' : message;
    noteStatus.textContent = current ? message : '';
  }

  const editor = () => body.querySelector('textarea, [contenteditable=true]');

  function focusEditor() {
    editor()?.focus();
    document.execCommand('styleWithCSS', false, false);
    document.execCommand('defaultParagraphSeparator', false, 'p');
  }

  /** What the editor holds now, in the form it is saved in. */
  function edited() {
    const field = editor();
    if (field.tagName === 'TEXTAREA') return field.value;
    const copy = clean(field);
    return copy.textContent.trim() || copy.querySelector('img, hr, input') ? toHtml(copy) : '';
  }

  function changed() {
    current.dirty = true;
    clearTimeout(timer);
    timer = setTimeout(() => flush().catch(error => say(error.message)), SAVE_AFTER_MS);
  }

  /** Saves what is not saved yet. One save waits for the one before it. */
  function flush() {
    clearTimeout(timer);
    const result = saving.then(async () => {
      if (!current?.dirty) return;
      const open = current;
      const content = edited();
      open.dirty = false;
      if (!content && !open.note.subject) return;
      isSaving = true;
      try {
        const {note, separate} = await saveEdit(table, {...open.note, content}, open.base);
        open.note = note;
        open.base = content;
        say(separate ? 'This note was changed or deleted elsewhere. Your version is now a separate note.' : '');
      } catch (error) {
        open.dirty = true;
        throw error;
      } finally {
        isSaving = false;
      }
      await refresh();
    });
    saving = result.catch(() => {});
    return result;
  }

  function show(note, editing = false) {
    current = {note, base: note.content, editing, dirty: false};
    say();
    drawNote();
    drawList();
    if (editing) focusEditor();
    else one.scrollTop = 0;
  }

  function drawNote() {
    main.classList.toggle('open', Boolean(current));
    bar.hidden = !current;
    tools.hidden = !(current?.editing && isHtml(current.note['mime-type']));
    if (!current) {
      body.replaceChildren(element('p', {textContent: notes.length ? 'Choose a note.' : ''}));
      return;
    }
    const {note, editing} = current;
    edit.hidden = editing || Boolean(note.locked) || Boolean(note.broken);
    done.hidden = !editing;
    lock.hidden = editing || Boolean(note.broken);
    lock.textContent = note.locked ? 'Unlock' : 'Lock';
    remove.hidden = Boolean(note.locked);
    if (note.broken) {
      body.replaceChildren(element('p', {textContent: 'The saved text of this note cannot be read.'}));
    } else if (!isHtml(note['mime-type'])) {
      const content = element('div', {className: 'content plain'});
      content.append(editing
        ? element('textarea', {value: note.content, 'aria-label': 'Text of the note', oninput: changed})
        : note.content);
      body.replaceChildren(content);
    } else {
      const content = element('div', {className: 'content'}, parse(note.content));
      if (editing) {
        if (!content.childNodes.length) content.append(element('p', {}, element('br')));
        for (const [key, value] of [['contenteditable', 'true'], ['role', 'textbox'], ['aria-multiline', 'true'], ['aria-label', 'Text of the note']]) {
          content.setAttribute(key, value);
        }
        content.oninput = changed;
        content.onpaste = paste;
        content.ondrop = event => { event.preventDefault(); insert(event.dataTransfer); };
      } else {
        for (const box of content.querySelectorAll('input')) box.disabled = true;
        content.onclick = follow;
      }
      body.replaceChildren(content);
    }
  }

  function follow(event) {
    const link = event.target.closest('a[href]');
    if (!link) return;
    event.preventDefault();
    if (/^https?:/.test(link.href)) store.ui?.openExternal?.(link.href).catch(error => say(error.message));
  }

  function paste(event) {
    event.preventDefault();
    insert(event.clipboardData);
  }

  /** Puts what was pasted or dropped into the note, without its styling. */
  function insert(data) {
    const pictures = [...data.files].filter(each => each.type.startsWith('image/'));
    const html = data.getData('text/html');
    const text = data.getData('text/plain');
    if (html) document.execCommand('insertHTML', false, cleanHtml(html));
    else if (/^https?:\/\/\S+$/.test(text.trim()) && linkTarget(text.trim())) {
      const link = element('a', {href: linkTarget(text.trim()), textContent: text.trim()});
      document.execCommand('insertHTML', false, link.outerHTML);
    } else if (text) document.execCommand('insertText', false, text);
    else for (const picture of pictures) insertPicture(picture);
  }

  function insertPicture(picture) {
    if (picture.size > CONTENT_MAX * 0.7) {
      say('This picture is too large for a note.');
      return;
    }
    const open = current;
    const reader = new FileReader();
    reader.onload = () => {
      if (current !== open || !open.editing) return;
      document.execCommand('insertHTML', false, element('img', {src: reader.result, alt: picture.name}).outerHTML);
    };
    reader.readAsDataURL(picture);
  }

  function drawList() {
    const shown = notes.filter(note => note.broken ? !search.value.trim() : matches(note, search.value));
    list.replaceChildren(...shown.map(note => element('li', {},
      button('', () => run(async () => { await flush(); show(note); }),
        {'aria-current': String(note.subject === current?.note.subject)}))));
    shown.forEach((note, index) => {
      const day = note.date && !isNaN(new Date(note.date)) ? new Date(note.date).toLocaleDateString(undefined, {dateStyle: 'medium'}) : '';
      list.children[index].firstChild.append(
        element('strong', {textContent: note.name || 'Untitled'}),
        element('small', {textContent: [day, note.locked && 'Locked'].filter(Boolean).join(' · ')}));
    });
    if (!shown.length) {
      list.append(element('li', {}, element('p', {textContent: notes.length ? 'No matching notes.' : 'No notes yet. Write one, or import a file.'})));
    }
  }

  async function refresh() {
    notes = (await table.list()).map(withContent)
      .sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''));
    drawList();
    // Shows what someone else changed, unless this note has changes of its own.
    if (!current?.note.subject || current.dirty || isSaving) return;
    const stored = notes.find(note => note.subject === current.note.subject);
    if (!stored) {
      current = undefined;
      drawNote();
      say('This note was deleted.');
    } else if (stored.content !== current.base || Boolean(stored.locked) !== Boolean(current.note.locked)) {
      current = {...current, note: stored, base: stored.content, editing: current.editing && !stored.locked};
      drawNote();
    }
  }

  async function startNote() {
    await flush();
    search.value = '';
    show({content: '', 'mime-type': HTML}, true);
  }

  async function closeNote() {
    await flush();
    current = undefined;
    drawList();
  }

  async function toggleLock() {
    const {note} = current;
    if (!note.subject) return;
    const locked = !note.locked;
    await table.save({...note, locked});
    current.note = {...note, locked};
  }

  async function removeNote() {
    const {subject, name} = current.note;
    if (subject && !await confirmed(store, `Delete ${name ? `“${name}”` : 'this note'}?`)) return;
    clearTimeout(timer);
    await saving;
    if (current.note.subject) await table.remove(current.note.subject);
    current = undefined;
    return 'Note deleted.';
  }

  /**
   * Runs one action after the other. Meanwhile the open note takes no input,
   * but the list and the search do.
   */
  function run(action) {
    const result = actions.then(async () => {
      one.inert = true;
      say();
      let message;
      try {
        message = await action();
        await refresh();
      } catch (error) {
        message = error.message;
      }
      one.inert = false;
      if (!(current?.editing && editor())) drawNote();
      if (current?.editing) focusEditor();
      if (message) say(message);
    });
    actions = result.catch(() => {});
    return result;
  }

  file.onchange = () => {
    const files = [...file.files];
    file.value = '';
    run(async () => {
      for (const each of files) await table.save(complete(noteFromFile(each.name, await each.text())));
      return files.length === 1 ? '1 note imported.' : `${files.length} notes imported.`;
    });
  };
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) flush().catch(() => {});
  });

  await run(() => table.moveToColumns());
  table.subscribe(() => { if (!one.inert) refresh().catch(() => {}); });
}

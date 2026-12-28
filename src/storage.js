// storage.js - abstraction for for RemoteStorage and IndexedDB for Notes Together
// Copyright © 2021–2026 Doug Reeder

import removeDiacritics from "./diacritics";
import {initDb, upsertNoteDb, getNoteDb, deleteNoteDb, findStubs, findNoteIds, checkpointSearch, listSuggestions} from "./idbNotes";
import RemoteStorage from 'remotestoragejs';
import {RemoteNotes} from "./RemoteNotes";
import {mergeNotes} from "./mergeConflicts";
import decodeEntities from "./util/decodeEntities";
import {extractUserMessage, transientMsg} from "./util/extractUserMessage";
import {globalWordRE} from "./constants.js";
import {deserializeNote, serializeNote} from "./serializeNote.js";
import {NodeNote, SerializedNote, shortenTitle} from "./Note.js";   // eslint-disable-line no-unused-vars
import QuietError from "./util/QuietError.js";

const WORD_LENGTH_MAX = 60;
const TAG_LENGTH_MAX = 100;
const STORE_OBJECT_DELAY = 2000;

// The build of our Pages workflow has Atomic's SDK next to the app. (Never called in the Service Worker.)
RemoteStorage.Atomic.loadSDK = () => import(/* @vite-ignore */ new URL('atomic-sdk/index.mjs', document.baseURI).href);

let initPrms;
let isFirstLaunch;
let persistenceAttempted = false;

function init(dbName) {
  if (!initPrms) {
    initPrms = initDb(dbName).then(async ({indexedDb, isFirstLaunch: isFirstLaunchArg}) => {
      isFirstLaunch = isFirstLaunchArg;
      const remoteStorage = await initRemote();
      return {indexedDb, isFirstLaunch, remoteStorage};
    });
  }
  return initPrms;
}

/** exposed only for testing */
async function changeHandler(evt) {
  try {
    if ('conflict' === evt.origin && ! await settleInterruptedWrite(evt)) { return; }

    const context = evt.newValue?.['@context'] || evt.oldValue?.['@context'] || evt.lastCommonValue?.['@context'] || '';
    const dataType = /[^/]+$/.exec(context)?.[0];
    switch (dataType) {
      case 'note':   // saved by Notes Together
      case 'text':   // saved by Litewrite
        switch (evt.origin) {
          case 'remote':
            if (evt.newValue && JSON.stringify(evt.newValue) === JSON.stringify(evt.oldValue)) {
              // Solid and others: rs.js read back what was just sent. Storing it would reload the editor while the user types.
            } else if (evt.newValue) {   // create or update
              // console.log("remoteStorage incoming upsert:", evt.newValue.id, evt.newValue.title);
              await upsertNote(deserializeNote(evt.newValue), 'REMOTE');
            } else {   // delete
              // console.log("remoteStorage incoming delete:", evt.oldValue?.id, evt.oldValue?.title);
              await deleteNoteDb(evt.oldValue.id);
            }
            break;
          case 'conflict':
            if (!evt.oldValue && !evt.newValue) {
              console.warn("remoteStorage deleted on both", evt.relativePath);
              // transientMsg("Deleted on both", 'warning');
            } else if (evt.oldValue && !evt.newValue) {
              console.warn("remoteStorage local change, remote delete:", evt.lastCommonValue, evt.oldValue, evt.newValue);
              requestIdleCallback(async () => {
                try {
                  const shortTitle = shortenTitle(evt.oldValue.title || evt.lastCommonValue?.title || "«untitled»");
                  const message = `Retaining “${shortTitle}”, which was deleted on another device`;
                  transientMsg(message, 'warning');
                  // initiator is conflict resolution, **not** 'REMOTE', for this purpose
                  await upsertNote(deserializeNote(evt.oldValue), undefined);
                } catch (err) {
                  console.error("while handling local change, remote delete:", err);
                }
              });
            } else if (!evt.oldValue && evt.newValue) {
              console.warn("remoteStorage local delete, remote change:", evt.lastCommonValue, evt.oldValue, evt.newValue);
              requestIdleCallback(async () => {
                try {
                  const shortTitle = shortenTitle(evt.newValue.title || evt.lastCommonValue?.title || "«untitled»");
                  const message = `Restoring “${shortTitle}”, which was edited on another device`;
                  transientMsg(message, 'warning');
                  // initiator is **not** 'REMOTE' for this purpose
                  await upsertNote(deserializeNote(evt.newValue), undefined);
                } catch (err) {
                  console.error("while handling local delete, remote change:", err);
                }
              });
            } else {   // changed on both
              if (evt.oldValue.content  === evt.newValue.content &&
                  evt.oldValue.date     === evt.newValue.date &&
                  evt.oldValue.mimeType === evt.newValue.mimeType &&
                  evt.oldValue.isLocked === evt.newValue.isLocked) {
                console.warn("remoteStorage same change locally & remote:", evt.lastCommonValue, evt.oldValue, evt.newValue);
                await upsertNote(deserializeNote(evt.newValue), 'DETAIL');   // DETAIL prevents re-render
                break;
              }
              console.warn("remoteStorage different changes locally and remote:", evt.lastCommonValue, evt.oldValue, evt.newValue);
              requestIdleCallback(async () => {
                let mergedNote, severity = 'warning';
                try {
                  mergedNote = mergeNotes(evt.oldValue, evt.newValue, evt.lastCommonValue);
                  // initiator is conflict resolution (acting for the user), **not** 'REMOTE'
                  await upsertNote(deserializeNote(mergedNote), undefined);
                } catch (err) {
                  console.error("while handling conflict:", err);
                  severity = 'error';
                } finally {
                  const title = mergedNote?.title || evt.oldValue?.title || evt.newValue?.title || evt.lastCommonValue?.title || "«untitled»";
                  const message = `Edit “${shortenTitle(title)}” then select ‘Clear Deleted & Inserted styles’`;
                  transientMsg(message, severity);
                }
              });
            }
            break;
            // case 'local':
            //   console.log("remoteStorage local record:", evt.newValue);
            //   break;
        }
        break;
      case 'savedSearch':
        switch (evt.origin) {
          case 'remote':
            console.info("remoteStorage incoming savedSearch", evt.relativePath, evt.oldValue, evt.newValue);
            postMessage({kind: 'TAG_CHANGE'}, window?.location?.origin);
            break;
          case 'conflict':
            console.warn("remoteStorage incoming savedSearch conflict", evt.relativePath, evt.lastCommonValue, evt.oldValue, evt.newValue);
            requestIdleCallback(async () => {
              await saveTag(parseWords(evt.newValue.original), evt.newValue.original);
              postMessage({kind: 'TAG_CHANGE'}, window?.location?.origin);
            });
            break;
        }
        break;
      default:
        // unknown or undefined dataType
        console.warn(`foreign document amid notes, of type “${dataType}”`, evt);
    }
  } catch (err) {
    if (!(err instanceof QuietError)) {
      console.error("remoteStorage changeHandler:", err, evt);
      transientMsg(extractUserMessage(err, "error incorporating remote data"));
    }
  }
}

/**
 * When the connection drops during an upload, rs.js can't know whether it arrived. If the remote copy
 * then turns out to be different, rs.js emits a 'conflict' event, but doesn't sync the document until the
 * app decides. After this it's like a common conflict: changeHandler can store the version to keep.
 * @param {Object} evt conflict event
 * @returns {Promise<boolean>} false if a document changed again, so there will be another conflict event
 */
async function settleInterruptedWrite(evt) {
  try {
    const {sync, remote} = await remotePrms;
    // Keeps the local version of a document that was deleted remotely. Not every storage can do that safely.
    const choice = !evt.newValue && remote?.supportsAtomicCreate ? 'local' : 'remote';
    for (const node of await sync?.listInterruptedWrites() ?? []) {
      if (node.path === evt.path && 'conflict' === node.push.operation?.state) {
        await sync.resolveInterruptedWrite(node.path, node.push.operation.id, choice);
      }
    }
  } catch (err) {
    if ('interrupted-write' === err?.code) { return false; }
    console.error("while settling interrupted write:", err);
  }
  return true;
}


/**
 * Takes what an OAuth login added out of the page's address, after rs.js has read it. Otherwise,
 * reloading the page would repeat it, and rs.js would wait forever for a token that doesn't come.
 */
function removeOAuthParams() {
  const url = new URL(window.location.href);
  if (!url.searchParams.has('code') && !url.searchParams.has('error')) { return; }
  for (const name of ['code', 'state', 'iss', 'error', 'error_description']) {
    url.searchParams.delete(name);
  }
  window.history.replaceState(window.history.state, '', url);
}


let remotePrms;

function initRemote() {
  remotePrms = new Promise((resolve) => {
    const remoteStorage = new RemoteStorage({modules: [RemoteNotes], cache: true});
    // Solid and LWS read the address later, and clean it up themselves.
    if ('undefined' !== typeof window && !['solid', 'lws'].includes(remoteStorage.backend)) {
      removeOAuthParams();
    }

    // Public ids of the Ponder Source apps, no secrets. Each provider has to know the address of this app before its login works.
    remoteStorage.setApiKeys({
      googledrive: '682507954614-erhifm4fj4dt7ft6duto0smcp54fmi6i.apps.googleusercontent.com',
      dropbox: 'gaezgoax9khjilj',
      onedrive: '580dcb92-f05e-4ec9-ac33-48f005b8bd01',
    });
    remoteStorage.access.claim('documents', 'rw');

    remoteStorage.caching.enable('/documents/notes/');

    let isReady = false;
    remoteStorage.on('ready', function () {
      isReady = true;
      console.info("remoteStorage ready");
      resolve(remoteStorage);

      remoteStorage.documents.subscribe(changeHandler);

      // Disconnecting in another tab deletes the cache of rs.js, which this instance can't use from then on.
      remoteStorage.local?.db?.addEventListener('versionchange', () => {
        if ('undefined' === typeof window) {
          initRemote();   // The Service Worker needs a new instance, to accept the next share.
        } else {
          transientMsg("Reload this page — storage was disconnected in another tab");
        }
      });
    });

    remoteStorage.on('connected', async () => {
      const userAddress = remoteStorage.remote.userAddress;
      console.info(`remoteStorage connected to “${userAddress}”`);
    });

    remoteStorage.on('not-connected', function () {
      console.info("remoteStorage not-connected (anonymous mode)", remoteStorage.remote?.token);
    });

    remoteStorage.on('disconnected', function () {
      console.info("remoteStorage disconnected", arguments);
    });

    let lastNotificationTime = 0;
    let lastSyncErrTime = 0;
    const INITIAL_NOTIFICATION_TIMEOUT = 60_000;
    let notificationTimeout = INITIAL_NOTIFICATION_TIMEOUT;
    const TEN_MINUTES = 10 * 60 * 1000;

    remoteStorage.on('error', function (err) {
      // console.error("remoteStorage error:" /*, err?.name, err?.message*/ , err);
      if ('Unauthorized' === err?.name) {
        if (!isReady) { remoteStorage.remote?.stopWaitingForToken(); }   // after a refused login, 'ready' only fires after this
        return;
      }
      if ('interrupted-write' === err?.code) { return; }   // A conflict event follows; see settleInterruptedWrite.
      if ("SyncError" === err?.name) {
        const timeDiff = Date.now() - lastNotificationTime + 8000;
        if (timeDiff > notificationTimeout) {
          transientMsg(extractUserMessage(err, "synchronization problem"), 'warning');
          lastNotificationTime = Date.now();

          if (Date.now() - lastSyncErrTime > TEN_MINUTES) {
            notificationTimeout = INITIAL_NOTIFICATION_TIMEOUT;
          } else {
            notificationTimeout = Math.min(notificationTimeout * 2, TEN_MINUTES);
          }
        }
        lastSyncErrTime = Date.now();
      } else {
        console.error(`unforeseen remoteStorage error:`, err);
        transientMsg(extractUserMessage(err, "Unclear remoteStorage error"));
      }
    });

    remoteStorage.on('network-offline', () => {
      console.debug(`remoteStorage offline now.`);
    });

    remoteStorage.on('network-online', () => {
      console.debug(`remoteStorage back online.`);
    });
  });

  return remotePrms;
}


const isBusy = new Map();   // per-ID
const queue  = new Map();   // queue of length one per ID

/**
 * Inserts or updates a note in IDB and (if needed) RemoteStorage.
 * @param {NodeNote} nodeNote should have been created by NodeNote constructor
 * @param {string} initiator
 * @returns {Promise<NodeNote|SerializedNote>} NodeNote if busy, SerializedNote if not
 */
async function upsertNote(nodeNote, initiator) {
  const id = nodeNote.id;
  queue.set(id, {note: NodeNote.clone(nodeNote), initiator});   // when busy, overwrites any previous value
  return await storeQueued(id);   // return expected to be serialized note
}

/**
 *
 * @param {string} id uuid
 * @returns {Promise<NodeNote|SerializedNote>} NodeNote if busy, SerializedNote if not
 */
async function storeQueued(id) {
  if (isBusy.get(id)) {
    return queue.get(id)?.note;   // No error is thrown to caller if storing fails later
  } else {   // ok to store object
    const {note, initiator} = queue.get(id) || {};
    queue.delete(id);   // empties the queue
    if (!note) { return null; }
    try {
      isBusy.set(id, true);

      const result = await upsertSerializedNote(await serializeNote(note), initiator);

      setTimeout(checkQueue, STORE_OBJECT_DELAY, id);

      return result;   // expected to be serialized note
    } catch (err) {
      isBusy.delete(id);
      throw err;
    }
  }
}

/**
 * Inserts or updates a note in IDB and (if needed) RemoteStorage.
 * Spaces updates STORE_OBJECT_DELAY apart, for each ID.
 * @param {SerializedNote} serializedNote
 * @param {String} [initiator] 'REMOTE', 'DETAIL' or undefined
 * @return {Promise<SerializedNote>}
 */
async function upsertSerializedNote(serializedNote, initiator) {
  if ('string' !== typeof serializedNote.title) { throw new Error("title must be string"); }
  if ('string' !== typeof serializedNote.content) { throw new Error("content must be string"); }
  if (! (serializedNote.date instanceof Date)) { throw new Error("date must be of type Date"); }
  if (!Array.isArray(serializedNote.wordArr)) { throw new Error("wordArr must be array"); }

  if (!persistenceAttempted && 'REMOTE' !== initiator && !isFirstLaunch && navigator.storage?.persist) {
    persistenceAttempted = true;
    navigator.storage.persist().then(persistent => {
      console.info(persistent ? "Storage will persist until explicit user clear." : "Storage may be cleared by the UA under storage pressure.");
    });
  }

  const promises = [upsertNoteDb(serializedNote, initiator)];
  if ('REMOTE' !== initiator) {
    promises.push(remotePrms.then(remoteStorage => remoteStorage.documents.upsert(serializedNote)));
  }
  return (await Promise.all(promises))[0];
}

async function checkQueue(id) {
  try {
    isBusy.delete(id);
    await storeQueued(id);
  } catch(err) {   // This is a top-level catch.
    if (! (err instanceof QuietError)) {
      console.error(`while checking/storing queued [${id}]:`, err);
      transientMsg("while storing queued: " + extractUserMessage(err));
    }
  }
}


async function deleteNote(id, force) {
  const remoteStorage = await remotePrms;
  if (!force) {
    const note = await getNoteDb(id);
    if (note?.isLocked) {
      const shortTitle = note.title?.split(/\r\n|\n|\r/)?.[0]?.slice(0, 24) + "...";
      const message = `not deleting “${shortTitle}” which is locked.`;
      // console.warning(message);
      const err = new Error(message);
      err.severity = 'warning';
      err.userMsg = `First, unlock “${shortTitle}”`;
      throw err;
    }
  }
  return Promise.all([remoteStorage.documents.delete(id), deleteNoteDb(id)]);
}


function parseWords(text) {
  text = decodeEntities(text);

  const wordSet = new Set();
  // initializes regexp and its lastIndex property outside the loop
  // ASCII, Unicode, no-break & soft hyphens
  // ASCII apostrophe, right-single-quote, modifier-letter-apostrophe
  const wordRE = new RegExp(globalWordRE);
  let result, normalizedWord;

  while ((result = wordRE.exec(text)) !== null) {
    if ((normalizedWord = normalizeWord(removeDiacritics(result[0])))) {
      wordSet.add(normalizedWord);
    }
  }
  return wordSet
}

function normalizeWord(word) {
  // ASCII, Unicode, no-break & soft hyphens
  word = word.toUpperCase().replace(/^['.]+|['.]+$|-|‐|‑|­|_| | | |\^/g, "");
  if (/^[\d.]+$/.test(word)) {   // word containing only digits and decimal points
    word = word.replace(/\.{3,}/g, "..");
  } else {
    word = word.replace(/\./g, "");
  }
  return word.slice(0, WORD_LENGTH_MAX);
}


async function saveTag(searchWords, searchStr) {
  const remoteStorage = await remotePrms;
  return await remoteStorage.documents.upsertTag(searchWords, searchStr);
}

async function deleteTag(searchWords, searchStr) {
  const remoteStorage = await remotePrms;
  return await remoteStorage.documents.deleteTag(searchWords, searchStr);
}

async function listTags() {
  const remoteStorage = await remotePrms;
  return await remoteStorage.documents.getAllTags();
}

export {WORD_LENGTH_MAX, TAG_LENGTH_MAX, STORE_OBJECT_DELAY, init, changeHandler, upsertNote, getNoteDb as getNote, deleteNote, findStubs, findNoteIds, parseWords, normalizeWord, checkpointSearch, listSuggestions, saveTag, deleteTag, listTags, removeOAuthParams};

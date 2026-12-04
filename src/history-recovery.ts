import { parseBackup } from './backup';
import { db, defaults, type Settings } from './db';
import { restoreImportedModels, restoreVisionModels } from './model-library';

const cacheName = 'browza-history';
const storageKey = 'browza-history-v1';
const recoveryLock = 'browza-history-recovery';
const recoveryPath = '/__browza_history__';
let lastSnapshot: string | undefined;

function serialized<T>(action: () => Promise<T>) {
  return navigator.locks ? navigator.locks.request(recoveryLock, action) : action();
}

async function readLocal() {
  return localStorage.getItem(storageKey);
}

async function readCache() {
  const entry = await caches.match(recoveryPath, { cacheName });
  return entry?.text();
}

function decode(raw: string | null | undefined) {
  if (!raw) return undefined;
  try {
    const { savedAt, backup, activeId, acceptance, importedModels, importedModelId, imageModels, imageModelId, visionEnabled } = JSON.parse(raw);
    if (!Number.isSafeInteger(savedAt) || savedAt < 0) return undefined;
    const { conversations, messages, preferences } = parseBackup(backup, true);
    const settings: Settings = {
      ...defaults,
      ...preferences,
      activeId: conversations.some((chat) => chat.id === activeId) ? activeId : null,
    };
    settings.importedModels = restoreImportedModels(importedModels);
    settings.importedModelId = settings.importedModels.some(({ id }) => id === importedModelId) ? importedModelId : null;
    settings.imageModels = restoreVisionModels(imageModels);
    settings.imageModelId = settings.imageModels.some(({ id }) => id === imageModelId) ? imageModelId : null;
    settings.visionEnabled = visionEnabled !== false;
    if (typeof acceptance?.version === 'string' && typeof acceptance.date === 'string' && Number.isFinite(Date.parse(acceptance.date))) {
      settings.acceptance = { version: acceptance.version, date: acceptance.date };
    }
    return { savedAt, conversations, messages, settings };
  } catch {
    return undefined;
  }
}

async function databaseIsEmpty() {
  const counts = await Promise.all([db.conversations.count(), db.messages.count(), db.settings.count()]);
  return counts.every((count) => count === 0);
}

export function restoreHistory() {
  return serialized(async () => {
    const empty = await db.transaction('r', db.conversations, db.messages, db.settings, databaseIsEmpty);
    if (!empty) return;
    const copies = await Promise.all([
      readLocal().catch(() => undefined),
      readCache().catch(() => undefined),
    ]);
    const newest = copies.map(decode).filter((copy) => copy !== undefined).sort((a, b) => b.savedAt - a.savedAt)[0];
    if (!newest) return;
    await db.transaction('rw', db.conversations, db.messages, db.settings, async () => {
      if (!await databaseIsEmpty()) return;
      await db.conversations.bulkPut(newest.conversations);
      await db.messages.bulkPut(newest.messages);
      await db.settings.put(newest.settings);
    });
  });
}

async function writeLocal(payload?: string) {
  if (payload === undefined) {
    localStorage.removeItem(storageKey);
    return;
  }
  try {
    localStorage.setItem(storageKey, payload);
  } catch {
    localStorage.removeItem(storageKey);
  }
}

async function writeCache(payload?: string) {
  if (payload === undefined) {
    await caches.delete(cacheName);
    return;
  }
  const cache = await caches.open(cacheName);
  try {
    await cache.put(recoveryPath, new Response(payload, { headers: { 'Content-Type': 'application/json' } }));
  } catch {
    await cache.delete(recoveryPath);
  }
}

export function mirrorHistory() {
  return serialized(async () => {
    const snapshot = await db.transaction('r', db.conversations, db.messages, db.settings, async () => {
      const [conversations, messages, settings] = await Promise.all([
        db.conversations.toArray(), db.messages.toArray(), db.settings.get(defaults.id),
      ]);
      if (!settings && !conversations.length && !messages.length) return;
      const { activeId, acceptance, theme, mode, memory, connection, importedModels, importedModelId, imageModels, imageModelId, visionEnabled } = { ...defaults, ...settings };
      return {
        backup: { format: 'browza-backup', version: 1, conversations, messages, preferences: { theme, mode, memory, connection } },
        activeId, acceptance, importedModels, importedModelId, imageModels, imageModelId, visionEnabled,
      };
    });
    const encoded = snapshot && JSON.stringify(snapshot);
    if (encoded !== undefined && encoded === lastSnapshot) return;
    const payload = snapshot && JSON.stringify({ ...snapshot, savedAt: Date.now() });
    await Promise.allSettled([writeLocal(payload), writeCache(payload)]);
    lastSnapshot = encoded;
  });
}

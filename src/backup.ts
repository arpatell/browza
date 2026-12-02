import { db, defaults, type Conversation, type Message, type Theme } from './db';
import { restoreAttachment } from './attachments';
import type { Mode } from './inference';
import { readWebSource } from './web-search';
import { restoreActivity } from './response-activity';

const maxBackupBytes = 50 * 1024 * 1024;
const statuses = new Set(['streaming', 'complete', 'stopped', 'interrupted', 'error']);
const themes = new Set(['system', 'light', 'dark']);
const modes = new Set(['instant', 'thinking']);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validId(value: unknown): value is string {
  return typeof value === 'string' && /^[\w-]{1,128}$/.test(value);
}

function integer(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

export async function exportBackup() {
  const backup = await db.transaction('r', db.conversations, db.messages, db.settings, async () => {
    const [conversations, messages, settings] = await Promise.all([
      db.conversations.toArray(), db.messages.toArray(), db.settings.get('settings'),
    ]);
    return {
      format: 'browza-backup', version: 1, exportedAt: new Date().toISOString(),
      conversations, messages, preferences: {
        theme: settings?.theme ?? 'system', mode: settings?.mode ?? 'instant', memory: settings?.memory ?? false,
        connection: settings?.connection ?? defaults.connection,
      },
    };
  });
  const url = URL.createObjectURL(new Blob([JSON.stringify(backup)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `browza-${backup.exportedAt.slice(0, 10)}.json`;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function readBackup(file: File) {
  if (file.size > maxBackupBytes) throw new Error('Choose a Browza backup smaller than 50 MB.');
  let document: unknown;
  try {
    document = JSON.parse(await file.text());
  } catch {
    throw new Error('Choose a valid Browza JSON backup.');
  }
  return parseBackup(document);
}

export function parseBackup(document: unknown, preserveIds = false) {
  if (!isRecord(document) || document.format !== 'browza-backup' || document.version !== 1 ||
      !Array.isArray(document.conversations) || !Array.isArray(document.messages)) {
    throw new Error('This file is not a supported Browza backup.');
  }

  const ids = new Map<string, string>();
  const conversations: Conversation[] = document.conversations.map((chat: unknown) => {
    if (!isRecord(chat) || !validId(chat.id) || typeof chat.title !== 'string' ||
        !integer(chat.createdAt) || !integer(chat.updatedAt) || ids.has(chat.id)) {
      throw new Error('A conversation in this backup is invalid.');
    }
    const id = preserveIds ? chat.id : crypto.randomUUID();
    ids.set(chat.id, id);
    return { id, title: chat.title.slice(0, 160), createdAt: chat.createdAt, updatedAt: chat.updatedAt };
  });
  const messageIds = new Set<string>();
  const messageOrders = new Set<string>();
  const messages: Message[] = document.messages.map((message: unknown) => {
    if (!isRecord(message) || !validId(message.id) || messageIds.has(message.id) ||
        !validId(message.conversationId) || typeof message.text !== 'string' ||
        (message.role !== 'user' && message.role !== 'assistant') ||
        !integer(message.createdAt) || !integer(message.order)) {
      throw new Error('A message in this backup is invalid.');
    }
    const conversationId = ids.get(message.conversationId);
    const orderKey = `${conversationId}/${message.order}`;
    if (!conversationId || messageOrders.has(orderKey)) throw new Error('The backup has inconsistent message order or references.');
    messageIds.add(message.id);
    messageOrders.add(orderKey);
    const mode = modes.has(String(message.mode)) ? message.mode as Mode : undefined;
    const status = message.status === 'streaming' ? 'interrupted' :
      statuses.has(String(message.status)) ? message.status as Message['status'] : undefined;
    const sources = Array.isArray(message.sources) ? message.sources.flatMap((source: unknown) => {
      if (!isRecord(source) || !validId(source.id) || typeof source.title !== 'string') return [];
      const id = ids.get(source.id);
      return id ? [{ id, title: source.title.slice(0, 160) }] : [];
    }).slice(0, 2) : [];
    const id = preserveIds ? message.id : crypto.randomUUID();
    const webSources = Array.isArray(message.webSources) ? message.webSources.slice(0, 5).flatMap(readWebSource) : undefined;
    const attachment = message.role === 'user' ? restoreAttachment(message.attachment) : undefined;
    const activity = message.role === 'assistant' ? restoreActivity(message.activity) : undefined;
    return { id, conversationId, role: message.role, text: message.text, createdAt: message.createdAt, order: message.order, mode, status, sources, webSources, activity, attachment };
  });
  const preferences = isRecord(document.preferences) ? document.preferences : {};
  return {
    conversations, messages, preferences: {
      theme: themes.has(String(preferences.theme)) ? preferences.theme as Theme : 'system' as const,
      mode: modes.has(String(preferences.mode)) ? preferences.mode as Mode : 'instant' as const,
      memory: preferences.memory === true,
      connection: preferences.connection === 'online' ? 'online' as const : 'offline' as const,
    },
  };
}

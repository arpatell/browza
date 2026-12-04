import Dexie, { type Table } from 'dexie';
import type { Attachment } from './attachments';
import type { Mode } from './inference';
import type { ImportedModel, VisionModel } from './model-library';
import type { WebSource } from './web-search';
import type { ResponseActivity } from './response-activity';

export type { Mode };
export type Theme = 'system' | 'light' | 'dark';

export interface Conversation {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
}

export interface Message {
  id: string;
  conversationId: string;
  role: 'user' | 'assistant';
  text: string;
  createdAt: number;
  order: number;
  mode?: Mode;
  status?: 'streaming' | 'complete' | 'stopped' | 'interrupted' | 'error';
  sources?: Pick<Conversation, 'id' | 'title'>[];
  webSources?: WebSource[];
  activity?: ResponseActivity[];
  attachment?: Attachment;
}

export interface Settings {
  id: 'settings';
  theme: Theme;
  mode: Mode;
  memory: boolean;
  connection: 'online' | 'offline';
  importedModels: ImportedModel[];
  importedModelId: string | null;
  imageModels: VisionModel[];
  imageModelId: string | null;
  // Off keeps the image model unused, even when it is installed; images then use extracted text.
  visionEnabled: boolean;
  activeId: string | null;
  acceptance?: { version: string; date: string };
}

export const defaults: Settings = {
  id: 'settings', theme: 'system', mode: 'instant', memory: false, connection: 'online',
  activeId: null, importedModels: [], importedModelId: null, imageModels: [], imageModelId: null, visionEnabled: true,
};

class BrowzaDatabase extends Dexie {
  conversations!: Table<Conversation, string>;
  messages!: Table<Message, string>;
  settings!: Table<Settings, string>;

  constructor() {
    super('browza');
    this.version(1).stores({
      conversations: 'id, updatedAt',
      messages: 'id, conversationId, [conversationId+order]',
      settings: 'id',
    });
  }
}

export const db = new BrowzaDatabase();

export async function storeSettings(changes: Partial<Settings>) {
  await db.transaction('rw', db.settings, async () => {
    const current = await db.settings.get(defaults.id);
    await db.settings.put({ ...defaults, ...current, ...changes });
  });
}

export function sortMessages(messages: Message[]) {
  return [...messages].sort((a, b) => a.order - b.order);
}

export function searchConversations(query: string, chats: Conversation[], messages: Message[]) {
  const terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  if (!terms.length) return chats;
  const matched = new Set(messages.filter(({ text }) => {
    const normalized = text.toLowerCase();
    return terms.every((term) => normalized.includes(term));
  }).map(({ conversationId }) => conversationId));
  return chats.filter(({ id, title }) => matched.has(id) || terms.every((term) => title.toLowerCase().includes(term)));
}

const stopWords = new Set(['about', 'also', 'could', 'does', 'from', 'have', 'just', 'more', 'that', 'their', 'there', 'these', 'this', 'what', 'when', 'where', 'which', 'with', 'would', 'your']);
const recallQuestion = /^(?:who|what|when|where|which|why|how|(?:can|could|would) you|tell me|give me|remind me)\b/i;
const recallWords = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? [];

export function recall(prompt: string, excludeId: string, chats: Conversation[], messages: Message[]) {
  const query = prompt.trim().toLowerCase();
  const terms = new Set(recallWords(query).filter((word) => !stopWords.has(word)));
  if (!terms.size) return [];
  const chatMap = new Map(chats.map((chat) => [chat.id, chat]));
  const hits = messages.flatMap((message) => {
    const chat = chatMap.get(message.conversationId);
    if (!chat || chat.id === excludeId || message.role !== 'user') return [];
    const normalized = message.text.trim().toLowerCase();
    if (normalized === query) return [];
    const words = new Set(recallWords(normalized));
    const matches = [...terms].filter((term) => words.has(term)).length;
    if (!matches) return [];
    const score = matches - (recallQuestion.test(normalized) ? 2 : 0);
    return [{ text: message.text, score, date: message.createdAt, source: { id: chat.id, title: chat.title } }];
  }).sort((a, b) => b.score - a.score || b.date - a.date);
  return hits.filter((hit, i) => hits.findIndex(({ source }) => source.id === hit.source.id) === i).slice(0, 2).map((hit) => ({
    ...hit,
    text: hit.text.trim().split(/(?<=[.!?])\s+|\r?\n+/)
      .filter((part) => recallWords(part).some((term) => terms.has(term))).join(' ').slice(0, 360),
  }));
}

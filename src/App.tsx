import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { FormEvent, ReactNode } from 'react';
import {
  Aperture, Brain, Check, ChevronDown, Clipboard, Code2, Database, Ellipsis,
  HardDriveDownload, History, Image as ImageIcon, ImageOff, Lightbulb, LoaderCircle, Menu, MessageSquare, Moon, Paperclip, Pencil, Plus,
  RefreshCw, Search, Send, Settings, ShieldCheck, Sparkles, Square, Sun, Trash2,
  TriangleAlert, Upload, WifiOff, X, Zap,
} from 'lucide-react';
import { attachmentTypes, isImageAttachment, readAttachment, type Attachment } from './attachments';
import { useBrowza } from './useBrowza';
import { inference } from './inference';
import { defaultModel as bundledModel, defaultVisionModel, inspectHuggingFace, inspectVisionModel, type ImportedModel, type ChatModel, type VisionModel } from './model-library';
import type { Conversation, Message, Mode, Theme } from './db';
import { mwmblPrivacyPolicy, notices, privacy, terms } from './legal';
import { activityLabels } from './response-activity';

const MarkdownAnswer = lazy(() => import('./components/MarkdownAnswer'));

const modes = {
  instant: { name: 'Instant', description: 'Reasoning off', Icon: Zap },
  thinking: { name: 'Thinking', description: 'Reasoning on', Icon: Brain },
};
const modeKeys: Mode[] = ['instant', 'thinking'];
const darkPreference = '(prefers-color-scheme: dark)';

function subscribeToTheme(onChange: () => void) {
  const preference = window.matchMedia(darkPreference);
  preference.addEventListener('change', onChange);
  return () => preference.removeEventListener('change', onChange);
}

function subscribeToNetwork(onChange: () => void) {
  window.addEventListener('online', onChange);
  window.addEventListener('offline', onChange);
  return () => {
    window.removeEventListener('online', onChange);
    window.removeEventListener('offline', onChange);
  };
}

const starters = [
  { title: 'Write something', Icon: Pencil, prompt: 'Help me write a short thank-you note for someone who went out of their way to help me.' },
  { title: 'Explain a concept', Icon: Lightbulb, prompt: 'Explain how a solar eclipse works in simple terms, with an example.' },
  { title: 'Help me code', Icon: Code2, prompt: 'Show me how to sort a list of objects by date in JavaScript.' },
  { title: 'Explore an idea', Icon: Sparkles, prompt: 'Brainstorm some small projects I could finish in a weekend.' },
];

const legalDocuments = {
  terms: { title: 'Terms of Use', sections: terms },
  privacy: { title: 'Privacy Policy', sections: privacy },
  notices: { title: 'Third-party notices', sections: notices },
};
type LegalDocument = keyof typeof legalDocuments;
type Panel = 'settings' | 'drawer' | 'models' | 'image-models' | LegalDocument | null;
type Confirmation =
  | { type: 'delete'; chat: Conversation }
  | { type: 'remove'; model: ChatModel }
  | { type: 'remove-image'; model: VisionModel }
  | { type: 'regenerate'; messageId: string }
  | { type: 'reset' };
type Browza = ReturnType<typeof useBrowza>;

function formatSize(bytes: number) {
  if (bytes >= 1_000_000_000) return `${(bytes / 1_000_000_000).toFixed(2)} GB`;
  return `${Math.round(bytes / 1_000_000)} MB`;
}

function BrandMark({ hero = false }: { hero?: boolean }) {
  return <span className={hero ? 'brand-mark hero-mark' : 'brand-mark'} aria-hidden="true">
    <Aperture size={hero ? 34 : 18} strokeWidth={1.8} />
  </span>;
}

function Modal({ children, title, close, className = '' }: {
  children: ReactNode; title: string; close?: () => void; className?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return <dialog ref={ref} className={`modal ${className}`} aria-label={title}
    onCancel={(event) => { event.preventDefault(); close?.(); }}
    onClick={(event) => { if (event.target === event.currentTarget) close?.(); }}>
    <div className="modal-body">{children}</div>
  </dialog>;
}

function Sidebar({ app, chooseChat, createChat, openSettings, confirm, close }: {
  app: Browza;
  chooseChat: (id: string) => void;
  createChat: () => void;
  openSettings: () => void;
  confirm: (action: Confirmation) => void;
  close?: () => void;
}) {
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [rename, setRename] = useState<Conversation | null>(null);
  const [title, setTitle] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);
  const normalizedQuery = query.trim();

  useEffect(() => {
    if (searching) searchRef.current?.focus();
  }, [searching]);
  const chats = normalizedQuery ? app.searchMatches(normalizedQuery) : app.conversations;
  function submitRename(event: FormEvent) {
    event.preventDefault();
    if (!rename || !title.trim()) return;
    void app.renameChat(rename.id, title.trim());
    setRename(null);
  }

  return <div className="sidebar-inner">
    <div className="sidebar-brand">
      <BrandMark />
      <span>Browza</span>
      {close && <button className="icon-button sidebar-close" type="button" aria-label="Close chats" onClick={close}><X size={19} /></button>}
    </div>
    <button type="button" className="new-chat" onClick={createChat}><Plus size={18} />New chat</button>
    <button type="button" className="sidebar-search" onClick={() => {
      setSearching((value) => !value);
      setQuery('');
    }} aria-expanded={searching}><Search size={17} />Search chats</button>
    {searching && <input ref={searchRef} className="text-input search-input" aria-label="Search conversations"
      value={query} placeholder="Search your chats…" onChange={(event) => setQuery(event.target.value)} />}
    <div className="history-heading">Chats</div>
    <ul className="chat-list">
      {chats.map((chat) => <li key={chat.id} className={`chat-row ${app.activeId === chat.id ? 'selected' : ''}`}>
        {rename?.id === chat.id ? <form onSubmit={submitRename} className="rename-form">
          <input className="text-input" aria-label="Conversation title" autoFocus value={title} maxLength={100}
            onChange={(event) => setTitle(event.target.value)}
            onKeyDown={(event) => { if (event.key === 'Escape') setRename(null); }} />
          <button type="submit" className="icon-button" aria-label="Save title" disabled={!title.trim()}><Check size={16} /></button>
          <button type="button" className="icon-button" aria-label="Cancel rename" onClick={() => setRename(null)}><X size={16} /></button>
        </form> : <>
          <button type="button" className="chat-link" onClick={() => chooseChat(chat.id)}
            aria-current={app.activeId === chat.id ? 'page' : undefined}><MessageSquare size={15} /><span>{chat.title}</span></button>
          <details className="chat-options">
            <summary className="icon-button" role="button" aria-label={`Options for ${chat.title}`}><Ellipsis size={17} /></summary>
            <div className="chat-options-menu">
              <button type="button" onClick={(event) => {
                event.currentTarget.closest('details')?.removeAttribute('open');
                setTitle(chat.title);
                setRename(chat);
              }}><Pencil size={14} />Rename</button>
              <button type="button" className="danger-text" onClick={(event) => {
                event.currentTarget.closest('details')?.removeAttribute('open');
                confirm({ type: 'delete', chat });
              }}><Trash2 size={14} />Delete</button>
            </div>
          </details>
        </>}
      </li>)}
    </ul>
    {!chats.length && <p className="sidebar-empty">{normalizedQuery ? 'No chats found' : 'No chats yet'}</p>}
    <div className="sidebar-bottom">
      <button type="button" className="sidebar-search" onClick={openSettings}><Settings size={17} />Settings</button>
    </div>
  </div>;
}

function MessageView({ message, app, onCopy, editing, beginEdit, cancelEdit, saveEdit, regenerate, visitSource }: {
  message: Message;
  app: Browza;
  onCopy: (text: string) => void;
  editing: boolean;
  beginEdit: () => void;
  cancelEdit: () => void;
  saveEdit: (text: string) => void;
  regenerate: () => void;
  visitSource: (id: string) => void;
}) {
  const [draft, setDraft] = useState(message.text);

  if (message.role === 'user') {
    return <article className="user-message" aria-label="Your message">
      {editing ? <form className="edit-message" onSubmit={(event) => {
        event.preventDefault();
        if (draft.trim()) saveEdit(draft.trim());
      }}>
        <textarea className="text-input" value={draft} autoFocus aria-label="Edit prompt"
          onChange={(event) => setDraft(event.target.value)} rows={4} />
        <p>Saving replaces this message and the replies that follow it.</p>
        <div className="dialog-actions">
          <button type="button" className="button secondary" onClick={cancelEdit}>Cancel</button>
          <button type="submit" className="button primary" disabled={!draft.trim() || app.generating || !!app.download || !app.modelCached}>
            Save and resend
          </button>
        </div>
      </form> : <>
        <div className="user-bubble">
          {message.attachment && <span className="message-attachment"><Paperclip size={14} />{message.attachment.name}</span>}
          {message.text}
        </div>
        <div className="message-actions user-actions">
          <button className="icon-button" type="button" aria-label="Edit prompt" title="Edit prompt" disabled={app.generating}
            onClick={() => { setDraft(message.text); beginEdit(); }}><Pencil size={15} /></button>
        </div>
      </>}
    </article>;
  }

  const statuses: Partial<Record<NonNullable<Message['status']>, string>> = {
    stopped: 'Generation stopped',
    interrupted: 'Generation interrupted',
    error: 'Generation failed',
  };
  const statusText = message.status ? statuses[message.status] : undefined;
  const streaming = message.status === 'streaming';
  const activity = app.liveActivity?.id === message.id ? app.liveActivity.steps : message.activity ?? [];
  const latestActivity = activity.at(-1);

  return <article className="assistant-message" aria-label="Browza response" data-testid="assistant-message"
    data-status={message.status ?? 'complete'} data-message-id={message.id}>
    <div className="assistant-identity"><BrandMark /><strong>Browza</strong></div>
    <div className="assistant-body">
      {(streaming || !!activity.length) && <details className="response-activity" open={streaming || undefined} data-testid="response-activity">
        <summary>
          {streaming ? <span className="pulse-dot" aria-hidden="true" /> : <ChevronDown size={15} aria-hidden="true" />}
          <span role={streaming ? 'status' : undefined}>
            {streaming ? latestActivity ? activityLabels[latestActivity] : 'Preparing your request' : 'Response activity'}
          </span>
        </summary>
        {(streaming ? activity.length > 1 : !!activity.length) && <ul aria-label="Response steps">
          {(streaming ? activity.slice(0, -1) : activity).map((step) => <li key={step}>{activityLabels[step]}</li>)}
        </ul>}
      </details>}
      {message.text && <div className="markdown" data-testid="assistant-text">
        <Suspense fallback={<div className="plain-answer">{message.text}</div>}>
          <MarkdownAnswer text={message.text} />
        </Suspense>
      </div>}
      {statusText && <p className="message-status">{statusText}</p>}
      {!!message.sources?.length && <div className="memory-sources">
        <History size={14} /> <span>Recalled from</span>
        {message.sources.map((source) => <button type="button" key={source.id}
          onClick={() => visitSource(source.id)}>{source.title}</button>)}
      </div>}
      {!!message.webSources?.length && <nav className="web-sources" aria-label="Web sources">
        <ol>{message.webSources.map(({ title, url }, index) =>
          <li key={index}><a href={url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">{title}</a></li>)}</ol>
        {message.webSources.some(({ provider }) => provider === 'mwmbl') && <p className="search-attribution">
          Results via Mwmbl · <a href="https://creativecommons.org/licenses/by-nc-sa/4.0/">CC BY-NC-SA 4.0</a>
        </p>}
      </nav>}
      {!streaming && <div className="message-actions">
        <button type="button" className="icon-button" title="Copy response" aria-label="Copy response"
          onClick={() => onCopy(message.text)} disabled={!message.text}><Clipboard size={15} /></button>
        <button type="button" className="icon-button" title="Regenerate response" aria-label="Regenerate response"
          onClick={regenerate} disabled={app.generating || !!app.download || !app.modelCached}><RefreshCw size={15} /></button>
      </div>}
    </div>
  </article>;
}

function visionName(entry: VisionModel) {
  return entry.id === defaultVisionModel.id ? 'SmolVLM-256M' : entry.repository.split('/').at(-1)!.replace(/[-_]GGUF$/i, '');
}

function ModelPicker({ app, openImport, openImageImport }: { app: Browza; openImport: () => void; openImageImport: () => void }) {
  const details = useRef<HTMLDetailsElement>(null);
  const Icon = typeof app.model === 'string' ? modes[app.model].Icon : Database;
  const close = () => {
    if (!details.current) return;
    details.current.open = false;
    details.current.querySelector('summary')?.focus();
  };

  useEffect(() => {
    const closeOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !details.current?.contains(event.target)) details.current?.removeAttribute('open');
    };
    document.addEventListener('pointerdown', closeOutside);
    return () => document.removeEventListener('pointerdown', closeOutside);
  }, []);

  return <details ref={details} className="mode-picker" onKeyDown={(event) => {
    if (event.key === 'Escape' && details.current?.open) {
      event.stopPropagation();
      details.current.open = false;
      details.current.querySelector('summary')?.focus();
    }
  }}>
    <summary className="mode-trigger model-trigger" role="button" aria-label={`Model: ${app.modelName}`}>
      <Icon size={15} /><span>{app.modelName}</span><ChevronDown size={14} />
    </summary>
    <div className="mode-menu">
      {modeKeys.map((mode) => {
        const option = modes[mode];
        return <button type="button" className="mode-option" key={mode} aria-label={option.name}
          aria-pressed={app.selectedKey === mode} onClick={() => {
            app.selectMode(mode);
            close();
          }}>
          <option.Icon size={19} />
          <span><strong>{option.name}</strong><small>{option.description}</small></span>
          {app.selectedKey === mode && <Check size={16} />}
        </button>;
      })}
      {app.importedModels.map((entry) => <button type="button" className="mode-option" key={entry.id}
        aria-pressed={app.selectedKey === entry.id} onClick={() => { app.selectImported(entry.id); close(); }}>
        <Database size={19} /><span><strong>{entry.repository.split('/').at(-1)}</strong><small>{'gguf' in entry ? entry.gguf.split('/').at(-1) : 'WebLLM'} · {app.ready[entry.id] ? 'Installed' : 'Download pending'}</small></span>
        {app.selectedKey === entry.id && <Check size={16} />}
      </button>)}
      <button type="button" className="mode-option model-import" onClick={() => { close(); openImport(); }}
        disabled={!app.accepted || app.generating || !!app.download}>
        <Plus size={19} /><span><strong>Import from Hugging Face</strong></span>
      </button>
      <p className="mode-menu-label">Image model · used with any chat model</p>
      <button type="button" className="mode-option" aria-label="Image model: Off" aria-pressed={!app.visionEnabled}
        disabled={app.generating || !!app.download} onClick={() => { void app.turnOffImageModel(); close(); }}>
        <ImageOff size={19} /><span><strong>Off</strong><small>Images use their text only</small></span>
        {!app.visionEnabled && <Check size={16} />}
      </button>
      {[defaultVisionModel, ...app.imageModels].map((entry) => {
        const selected = app.visionEnabled && app.imageModel.id === entry.id;
        return <button type="button" className="mode-option" key={entry.id}
          aria-label={`Image model: ${visionName(entry)}`} aria-pressed={selected}
          disabled={app.generating || !!app.download} onClick={() => { void app.selectImageModel(entry.id); close(); }}>
          <ImageIcon size={19} /><span><strong>{visionName(entry)}</strong><small>{entry.id === defaultVisionModel.id ? 'Default · ' : ''}{formatSize(entry.bytes)} · {app.ready[entry.id] ? 'Installed' : 'Not installed'}</small></span>
          {selected && <Check size={16} />}
        </button>;
      })}
      <button type="button" className="mode-option model-import" onClick={() => { close(); openImageImport(); }}
        disabled={!app.accepted || !app.visionSupported || app.generating || !!app.download}>
        <Plus size={19} /><span><strong>Import image model</strong></span>
      </button>
    </div>
  </details>;
}

function SetupCard({ app }: { app: Browza }) {
  const currentDownload = app.download;
  if (!app.accepted || app.booting || app.checkingCompatibility) return null;

  if (!app.supported) return <section className="setup-card" aria-label="Device compatibility">
    <div className="setup-row">
      <div className="setup-icon"><TriangleAlert size={19} /></div>
      <div className="setup-info"><strong>This device needs a different browser</strong><p>{app.compatibilityMessage}</p></div>
    </div>
  </section>;

  const imageDownload = currentDownload?.key === 'vision' ? currentDownload : null;
  const chatDownload = currentDownload && !imageDownload ? currentDownload : null;
  // The chat model and the optional image model install separately. Skipping the image model turns it off.
  const showChat = !app.modelCached || Boolean(chatDownload);
  const showImage = Boolean(imageDownload) || (app.visionSupported && app.visionEnabled && !app.visionInstalled);
  if (!showChat && !showImage) return null;

  const defaultModel = chatDownload ? modeKeys.some((mode) => mode === chatDownload.key) : typeof app.model === 'string';
  const chatName = defaultModel ? bundledModel.name : chatDownload?.name ?? app.modelName;
  const converting = typeof app.model !== 'string' && 'source' in app.model && Boolean(app.model.source);
  const busy = !!currentDownload || app.generating;
  const progress = (download: NonNullable<typeof currentDownload>, name: string, note?: string) => {
    const percent = Math.min(100, Math.floor(download.loaded / (download.total || 1) * 100));
    return <>
      <progress className="download-progress" value={percent} max={100} aria-label={`${name} download progress`} />
      <p>{note ? `${percent}% · ${note}` : `${formatSize(download.loaded)} of ${formatSize(download.total)} · ${percent}%`}</p>
    </>;
  };

  return <section className="setup-card" aria-label="Model setup">
    {showChat && <div className="setup-row">
      <div className="setup-icon" aria-hidden="true">{chatDownload ? <LoaderCircle className="activity-icon" size={19} /> : <HardDriveDownload size={19} />}</div>
      <div className="setup-info">
        <strong>{chatDownload ? `Installing ${chatName}…` : defaultModel ? chatName : `Set up ${chatName}`}</strong>
        {chatDownload ? progress(chatDownload, chatName, converting ? 'Conversion runs in this browser' : undefined) :
          <p>{app.modelBytes > 0 ? `${formatSize(app.modelBytes)} · ` : ''}{defaultModel ? 'Chat model for Instant and Thinking.' : 'Stored in this browser for offline use.'}</p>}
      </div>
      {chatDownload ? <button className="button secondary setup-action" type="button" onClick={app.cancelDownload}>Cancel</button> :
        <button type="button" className="button primary setup-action" disabled={busy} aria-label={converting ? 'Convert and install chat model' : 'Install chat model'}
          onClick={() => void app.downloadMode(app.model)}>{converting ? 'Convert and install' : 'Install'}</button>}
    </div>}
    {showImage && <div className="setup-row">
      <div className="setup-icon" aria-hidden="true">{imageDownload ? <LoaderCircle className="activity-icon" size={19} /> : <ImageIcon size={19} />}</div>
      <div className="setup-info">
        <strong>{imageDownload ? 'Installing image model…' : 'Image model · optional'}</strong>
        {imageDownload ? progress(imageDownload, 'Image model') :
          <p>{formatSize(app.imageModel.bytes)} · Describes photos and screenshots. You can turn it off any time.</p>}
      </div>
      {imageDownload ? <button className="button secondary setup-action" type="button" onClick={app.cancelDownload}>Cancel</button> : <div className="setup-actions">
        <button type="button" className="button secondary setup-action" disabled={busy} onClick={() => void app.turnOffImageModel()}>Skip</button>
        <button type="button" className="button primary setup-action" disabled={busy} aria-label="Install image model"
          onClick={() => void app.downloadMode('vision')}>Install</button>
      </div>}
    </div>}
  </section>;
}

function Onboarding({ accept, openLegal, returning, connection }: {
  accept: (connection?: Browza['connection']) => void;
  openLegal: (document: LegalDocument) => void;
  returning: boolean;
  connection: Browza['connection'];
}) {
  const [checked, setChecked] = useState(false);
  const title = returning ? 'Review the updated terms' : 'Before you get started';
  const online = connection === 'online';
  return <Modal title={title} className="onboarding">
    <BrandMark hero />
    <h2>{title}</h2>
    <p className="modal-intro">Browza is a free AI chat for educational use only. Verify important answers.</p>
    <div className="onboarding-points">
      <div><ShieldCheck size={19} /><span><strong>Local chat</strong><small>Your browser generates answers and stores chats and files.</small></span></div>
      <div><Search size={19} /><span><strong>Online web search</strong><small>Mwmbl receives a short search query and your IP address. Its policy says queries are never logged or saved, IP addresses are held briefly in memory, and monthly usage counts expire after 35 days.</small></span></div>
    </div>
    <div className="legal-buttons">
      <button type="button" aria-label="Terms of Use" onClick={() => openLegal('terms')}>Terms</button>
      <button type="button" aria-label="Browza Privacy Policy" onClick={() => openLegal('privacy')}>Browza privacy</button>
      <a href={mwmblPrivacyPolicy} aria-label="Mwmbl Privacy Policy" rel="noreferrer">Mwmbl privacy</a>
    </div>
    <label className="terms-check">
      <input type="checkbox" checked={checked} onChange={(event) => setChecked(event.target.checked)} />
      <span>I agree to the Terms of Use and acknowledge Browza’s Privacy Policy. If I use Online, I also acknowledge Mwmbl’s Privacy Policy.</span>
    </label>
    <div className="onboarding-actions">
      <button className="button primary accept-button" type="button" disabled={!checked} onClick={() => accept()}>Accept and continue {online ? 'Online' : 'Offline'}</button>
      {online && <button className="button secondary accept-button" type="button" disabled={!checked} onClick={() => accept('offline')}>Accept and start Offline</button>}
    </div>
  </Modal>;
}

function ConfirmDialog({ action, cancel, accept }: { action: Confirmation; cancel: () => void; accept: () => void }) {
  const labels = {
    delete: { title: 'Delete chat?', button: 'Delete chat' },
    remove: { title: 'Remove download?', button: 'Remove download' },
    'remove-image': { title: 'Remove image model?', button: 'Remove image model' },
    regenerate: { title: 'Regenerate this response?', button: 'Regenerate response' },
    reset: { title: 'Reset local data?', button: 'Reset all data' },
  };
  let description: string;
  switch (action.type) {
    case 'delete': description = `“${action.chat.title}” will be deleted from this browser.`; break;
    case 'remove': description = `${typeof action.model === 'string' ? 'The default model' : action.model.repository} will be removed from this browser.`; break;
    case 'remove-image': description = `${action.model.repository} will be removed from this browser.`; break;
    case 'regenerate': description = 'Regenerating this response replaces it and the messages that follow.'; break;
    case 'reset': description = 'This deletes your conversations, preferences, terms acceptance and downloads from this browser.'; break;
  }
  const { title, button } = labels[action.type];
  return <Modal title={title} close={cancel} className="confirmation">
    <div className="modal-heading"><h2>{title}</h2></div>
    <p className="modal-intro">{description}</p>
    <div className="dialog-actions">
      <button className="button secondary" type="button" onClick={cancel}>Cancel</button>
      <button className="button danger" type="button" onClick={accept}>{button}</button>
    </div>
  </Modal>;
}

function ImportModel({ app, close }: { app: Browza; close: () => void }) {
  const [url, setUrl] = useState('');
  const [options, setOptions] = useState<Array<{ model: ImportedModel; supported: boolean }>>([]);
  const [selected, setSelected] = useState('');
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState('');
  const [space, setSpace] = useState<number>();
  const inspection = useRef<AbortController | null>(null);
  useEffect(() => () => inspection.current?.abort(), []);

  async function inspect(event: FormEvent) {
    event.preventDefault();
    const controller = new AbortController();
    inspection.current = controller;
    setError('');
    setOptions([]);
    setChecking(true);
    try {
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(20_000)]);
      const [models, storage] = await Promise.all([inspectHuggingFace(url, signal, (model) => inference.canUse(model)), inference.storage()]);
      const ranked = await Promise.all(models.map(async (model) => ({ model, supported: await inference.canUse(model) })));
      if (controller.signal.aborted) return;
      setSpace(storage.quota ? Math.max(0, storage.quota - storage.usage) : undefined);
      setOptions(ranked);
      setSelected((ranked.find(({ model, supported }) => supported && app.ready[model.id]) ?? ranked.find(({ supported }) => supported) ?? ranked[0]).model.id);
    } catch (issue) {
      if (!controller.signal.aborted) setError(issue instanceof Error ? issue.message : 'Could not check this model.');
    } finally {
      if (!controller.signal.aborted) setChecking(false);
    }
  }

  const option = options.find(({ model }) => model.id === selected);
  const candidate = option?.model;
  const gguf = candidate && 'gguf' in candidate ? candidate : undefined;
  const web = candidate && 'record' in candidate ? candidate : undefined;
  const installed = candidate && app.ready[candidate.id];
  const needed = candidate && candidate.bytes + (web?.source?.bytes ?? 0);
  const fallback = web && !web.source ? options.find(({ model, supported }) => supported && 'gguf' in model &&
    (space === undefined || model.bytes + web.bytes <= space))?.model : undefined;
  const limited = needed !== undefined && space !== undefined && needed > space;
  return <Modal title="Import model" close={close}>
    <div className="modal-heading"><h2>Import model</h2><button type="button" className="icon-button" aria-label="Close import model" onClick={close}><X size={20} /></button></div>
    <form className="model-import-form" onSubmit={(event) => void inspect(event)}>
      <label><span>Hugging Face URL</span><input autoFocus className="text-input" type="url" value={url}
        placeholder="https://huggingface.co/owner/model" required onChange={(event) => {
          inspection.current?.abort();
          setChecking(false);
          setOptions([]);
          setError('');
          setUrl(event.target.value);
        }} /></label>
      <p className="setting-note">Paste a Hugging Face model or file link. Browza checks which builds can run in your browser.</p>
      <button className="button secondary" type="submit" disabled={!url.trim() || checking} aria-busy={checking}>
        {checking && <LoaderCircle className="activity-icon" size={15} aria-hidden="true" />}
        {checking ? 'Checking…' : 'Check model'}
      </button>
      {error && <p role="alert" className="setting-error">{error}</p>}
    </form>
    {candidate && <section className="setting-section import-result">
      {options.length > 1 && <label className="model-import-form"><span>Available build</span>
        <select className="text-input" value={selected} onChange={(event) => setSelected(event.target.value)}>
          {options.map(({ model, supported }) => <option value={model.id} key={model.id}>
            {'gguf' in model ? model.gguf : model.source ? 'Convert source in browser' : 'WebLLM'}{supported ? '' : ' (unsupported on this device)'}
          </option>)}
        </select>
      </label>}
      <div className="storage-row"><span><strong>{candidate.repository}</strong><small>
        {web?.source ? `${formatSize(web.source.bytes)} download · ${formatSize(candidate.bytes)} stored after conversion` :
          candidate.bytes ? `${formatSize(candidate.bytes)} of weights` : 'Download size unavailable'}
      </small></span></div>
      {gguf && <p className="setting-note">Runs locally with wllama · {gguf.gguf}</p>}
      {web?.source && <p className="setting-note">Browza converts these weights to 4-bit MLC format locally for WebLLM.</p>}
      {fallback && 'gguf' in fallback && <p className="setting-note">If WebLLM fails, Browza can download the {formatSize(fallback.bytes)} GGUF build and use wllama.</p>}
      {limited ? <p className="setting-error">This install needs more space than the browser currently reports.</p> :
        (candidate.bytes > 1_200_000_000 || (web?.record.vram_required_MB ?? 0) > 3500) &&
        <p className="setting-note">This model may run slowly or fail to load on devices with limited memory.</p>}
      {app.supported && !option?.supported && <p className="setting-note">This build needs browser capabilities that are unavailable on this device.</p>}
      {!app.supported && <p className="setting-note">{app.compatibilityMessage}</p>}
      <button type="button" className="button primary" disabled={!app.supported || !option?.supported || !!app.download || app.generating || Boolean(limited && !installed)}
        onClick={() => {
          if (installed) app.selectImported(candidate.id);
          else void app.downloadMode(candidate, fallback && 'gguf' in fallback ? fallback : undefined);
          close();
        }}>{installed ? 'Use model' : web?.source ? 'Convert and use' : 'Download and use'}</button>
    </section>}
  </Modal>;
}

function ImportImageModel({ app, close }: { app: Browza; close: () => void }) {
  const [weights, setWeights] = useState('');
  const [projector, setProjector] = useState('');
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState('');
  const inspection = useRef<AbortController | null>(null);
  useEffect(() => () => inspection.current?.abort(), []);

  async function install(event: FormEvent) {
    event.preventDefault();
    if (checking) return;
    const controller = new AbortController();
    inspection.current = controller;
    setChecking(true);
    setError('');
    try {
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(20_000)]);
      const [model, storage] = await Promise.all([inspectVisionModel(weights, projector, signal), inference.storage()]);
      if (controller.signal.aborted) return;
      if (!app.ready[model.id] && storage.quota && model.bytes > storage.quota - storage.usage) {
        throw new Error('This image model needs more browser storage.');
      }
      if (app.ready[model.id]) void app.selectImageModel(model.id);
      else void app.installImageModel(model);
      close();
    } catch (issue) {
      if (!controller.signal.aborted) setError(issue instanceof Error ? issue.message : 'Could not check this image model.');
    } finally {
      if (!controller.signal.aborted) setChecking(false);
    }
  }

  return <Modal title="Import image model" close={close}>
    <div className="modal-heading"><h2>Import image model</h2><button type="button" className="icon-button" aria-label="Close image model import" onClick={close}><X size={20} /></button></div>
    <p className="modal-intro">Use a compatible GGUF vision model and its matching projector from the same Hugging Face repository.</p>
    <form className="model-import-form" onSubmit={(event) => void install(event)}>
      <label><span>Vision model file URL</span><input autoFocus className="text-input" type="url" value={weights} required disabled={checking} onChange={(event) => setWeights(event.target.value)} /></label>
      <label><span>Vision projector file URL</span><input className="text-input" type="url" value={projector} required disabled={checking} onChange={(event) => setProjector(event.target.value)} /></label>
      {error && <p className="setting-error" role="alert">{error}</p>}
      <button type="submit" className="button primary" disabled={checking || app.generating || !!app.download} aria-busy={checking}>
        {checking ? 'Checking files…' : 'Install image model'}
      </button>
    </form>
  </Modal>;
}

function SettingsPanel({ app, close, openLegal, confirm, notify, openImport, openImageImport }: {
  app: Browza;
  close: () => void;
  openLegal: (document: LegalDocument) => void;
  confirm: (action: Confirmation) => void;
  notify: (text: string) => void;
  openImport: () => void;
  openImageImport: () => void;
}) {
  const importRef = useRef<HTMLInputElement>(null);
  const themes: { key: Theme; title: string; Icon: typeof Sun }[] = [
    { key: 'system', title: 'System', Icon: Settings },
    { key: 'light', title: 'Light', Icon: Sun },
    { key: 'dark', title: 'Dark', Icon: Moon },
  ];
  return <Modal title="Settings" close={close}>
    <div className="modal-heading"><h2>Settings</h2><button type="button" className="icon-button" aria-label="Close settings" onClick={close}><X size={20} /></button></div>
    <section className="setting-section">
      <h3>Appearance</h3>
      <div className="segments" role="group" aria-label="Theme">
        {themes.map(({ key, title, Icon }) => <button key={key} aria-pressed={app.theme === key}
          onClick={() => void app.setTheme(key)} type="button"><Icon size={16} />{title}</button>)}
      </div>
    </section>
    <section className="setting-section">
      <h3>Memory</h3>
      <label className="memory-toggle"><span>Recall from previous chats<small>Use relevant excerpts from earlier conversations on this device.</small></span>
        <input type="checkbox" role="switch" aria-label="Recall from previous chats" checked={app.memory}
          onChange={(event) => void app.setMemory(event.target.checked)} />
      </label>
    </section>
    <section className="setting-section">
      <h3>Local storage</h3>
      <div className="storage-row">
        <span><strong>Default chat model</strong><small>Instant and Thinking · {app.ready.instant ? `${formatSize(app.defaultModelBytes)} installed` : 'Not installed'}</small></span>
        {app.ready.instant && <button type="button" className="button secondary" disabled={app.generating || !!app.download}
          onClick={() => confirm({ type: 'remove', model: 'instant' })}>Remove model</button>}
      </div>
      {app.importedModels.map((entry) => <div className="storage-row" key={entry.id}>
        <span><strong>{entry.repository}</strong><small>{'gguf' in entry ? `${entry.gguf.split('/').at(-1)} · ` : ''}{app.ready[entry.id] ? 'Installed' : 'Download pending'}</small></span>
        <button type="button" className="button secondary" disabled={app.generating || !!app.download}
          onClick={() => confirm({ type: 'remove', model: entry })}>Remove</button>
      </div>)}
      <button type="button" className="button secondary" onClick={openImport} disabled={app.generating || !!app.download}>
        <Plus size={15} />Import from Hugging Face
      </button>
      <div className="setting-section">
        <div className="model-import-form"><label htmlFor="settings-image-model"><strong>Image model</strong></label>
          <select id="settings-image-model" className="text-input" value={app.visionEnabled ? app.imageModel.id : 'off'} disabled={app.generating || !!app.download}
            onChange={(event) => void (event.target.value === 'off' ? app.turnOffImageModel() : app.selectImageModel(event.target.value))}>
            <option value="off">Off · images use their text only</option>
            <option value={defaultVisionModel.id}>SmolVLM-256M (default)</option>
            {app.imageModels.map((entry) => <option value={entry.id} key={entry.id}>{visionName(entry)} · {entry.gguf.split('/').at(-1)}</option>)}
          </select>
        </div>
        <p className="setting-note">{app.visionEnabled ? `${app.visionInstalled ? 'Image analysis installed' : 'Image model not installed'} · ${formatSize(app.imageModel.bytes)}. Used with any chat model.` : `Off. Browza reads text from images instead.${app.visionInstalled ? ' The image model stays installed.' : ''}`}</p>
        {app.download?.key === 'vision' && <p role="status" className="setting-note">Installing image model · {Math.floor(100 * app.download.loaded / app.download.total)}%</p>}
        {app.error && <p className="setting-error" role="alert">{app.error}</p>}
        <div className="settings-actions">
          {app.visionEnabled && !app.visionInstalled && <button type="button" className="button secondary" disabled={!app.visionSupported || app.generating || !!app.download}
            onClick={() => void app.downloadMode('vision')}>Install image model</button>}
          {(app.visionInstalled || app.imageModel.id !== defaultVisionModel.id) && <button type="button" className="button secondary" disabled={app.generating || !!app.download}
            onClick={() => confirm({ type: 'remove-image', model: app.imageModel })}>Remove image model</button>}
          <button type="button" className="button secondary" disabled={!app.visionSupported || app.generating || !!app.download} onClick={openImageImport}>
            <Plus size={15} />Import image model
          </button>
          {app.download?.key === 'vision' && <button type="button" className="button secondary" onClick={app.cancelDownload}>Cancel image download</button>}
        </div>
      </div>
      <p className="setting-note">Your browser may clear local storage. Export a backup to keep a copy of your chats.</p>
      <div className="settings-actions">
        <button type="button" className="button secondary" onClick={() => void app.exportChats()}><Database size={15} />Export chats</button>
        <button type="button" className="button secondary" disabled={app.generating || !!app.download}
          onClick={() => importRef.current?.click()}><Upload size={15} />Import chats</button>
        <input type="file" accept=".json,application/json" ref={importRef} aria-label="Import chats" className="visually-hidden" tabIndex={-1}
          onChange={async (event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = '';
            if (!file) return;
            try {
              await app.importChats(file);
            } catch {
              notify('Could not import this backup.');
            }
          }} />
      </div>
      <button type="button" className="button danger-outline" disabled={app.generating || !!app.download}
        onClick={() => confirm({ type: 'reset' })}><Trash2 size={15} />Reset local data</button>
      {app.error && <p className="setting-error" role="alert">{app.error}</p>}
    </section>
    <div className="legal-buttons">
      {(Object.keys(legalDocuments) as LegalDocument[]).map((document) =>
        <button key={document} type="button" onClick={() => openLegal(document)}>{legalDocuments[document].title}</button>)}
    </div>
  </Modal>;
}

export default function App() {
  const app = useBrowza();
  const networkAvailable = useSyncExternalStore(subscribeToNetwork, () => navigator.onLine);
  const webEnabled = app.connection === 'online' && networkAvailable;
  const [draft, setDraft] = useState('');
  const [attachment, setAttachment] = useState<Attachment>();
  const [readingFile, setReadingFile] = useState(false);
  const [fileError, setFileError] = useState('');
  const [panel, setPanel] = useState<Panel>(null);
  const [legalBack, setLegalBack] = useState<Panel>(null);
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [toast, setToast] = useState('');
  const [showJump, setShowJump] = useState(false);
  const prompt = useRef<HTMLTextAreaElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const fileRead = useRef<AbortController | null>(null);
  const transcript = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  const timer = useRef<number | undefined>(undefined);
  const activeChat = app.conversations.find((chat) => chat.id === app.activeId);

  useEffect(() => () => {
    window.clearTimeout(timer.current);
    fileRead.current?.abort();
  }, []);
  useLayoutEffect(() => {
    pinned.current = true;
    setShowJump(false);
  }, [app.activeId]);
  useLayoutEffect(() => {
    const el = transcript.current;
    if (el && pinned.current) el.scrollTop = el.scrollHeight;
  }, [app.messages, app.activeId]);
  useLayoutEffect(() => {
    if (!prompt.current) return;
    prompt.current.style.height = 'auto';
    prompt.current.style.height = `${Math.min(prompt.current.scrollHeight, 150)}px`;
  }, [draft]);

  function notify(text: string) {
    window.clearTimeout(timer.current);
    setToast(text);
    timer.current = window.setTimeout(() => setToast(''), 2600);
  }
  function clearDraft() {
    fileRead.current?.abort();
    setReadingFile(false);
    setAttachment(undefined);
    setFileError('');
    setDraft('');
  }
  async function attach(file: File) {
    fileRead.current?.abort();
    const controller = new AbortController();
    fileRead.current = controller;
    setAttachment(undefined);
    setFileError('');
    setReadingFile(true);
    try {
      const result = await readAttachment(file, controller.signal);
      if (!controller.signal.aborted) setAttachment(result);
    } catch (issue) {
      if (!controller.signal.aborted) setFileError(issue instanceof Error ? issue.message : 'Browza could not read this file.');
    } finally {
      if (!controller.signal.aborted) setReadingFile(false);
    }
  }
  function chooseChat(id: string) {
    if (app.activeId !== id) {
      clearDraft();
      setEditing(null);
      void app.openChat(id);
    }
    setPanel(null);
  }
  function createChat() {
    clearDraft();
    setEditing(null);
    void app.newChat();
    setPanel(null);
  }
  function send() {
    const text = draft.trim() || (attachment && 'Summarize the attached file.');
    if (!text || readingFile || !app.accepted || !app.modelCached || app.generating || app.download) return;
    clearDraft();
    pinned.current = true;
    void app.send(text, attachment);
  }
  function openLegal(document: LegalDocument) {
    setLegalBack(panel);
    setPanel(document);
  }
  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      notify('Response copied');
    } catch {
      notify('Could not copy response');
    }
  }
  async function performConfirmation() {
    const current = confirmation;
    setConfirmation(null);
    if (current?.type === 'delete') {
      await app.deleteChat(current.chat.id);
    } else if (current?.type === 'remove') {
      await app.removeModel(current.model);
    } else if (current?.type === 'remove-image') {
      await app.removeImageModel(current.model);
    } else if (current?.type === 'regenerate') {
      await app.regenerate(current.messageId);
    } else if (current?.type === 'reset') {
      setPanel(null);
      clearDraft();
      setEditing(null);
      await app.resetData();
    }
  }

  const sidebarProps = {
    app, chooseChat, createChat,
    openSettings: () => { app.clearError(); setPanel('settings'); },
    confirm: setConfirmation,
  };
  const systemDark = useSyncExternalStore(subscribeToTheme, () => window.matchMedia(darkPreference).matches);
  const dark = app.theme === 'dark' || (app.theme === 'system' && systemDark);
  const legal = panel === 'terms' || panel === 'privacy' || panel === 'notices' ? legalDocuments[panel] : null;

  return <div className="app-frame" data-theme={app.theme} data-color={dark ? 'dark' : 'light'}>
    <aside className="desktop-sidebar" aria-label="Conversation sidebar"><Sidebar {...sidebarProps} /></aside>
    <main className="workspace">
      <header className="topbar">
        <button type="button" className="icon-button mobile-nav" aria-label="Open chats" onClick={() => setPanel('drawer')}><Menu size={21} /></button>
        <div className="topbar-title">{activeChat?.title || 'Local AI'}</div>
        <div className="topbar-actions">
          <span className="device-status" data-testid="model-status">
            {app.preparing ? <span className="pulse-dot" /> : app.offlineReady ? <WifiOff size={14} /> : app.modelCached ? <span className="status-dot" /> : <ShieldCheck size={15} />}
            {app.preparing ? 'Preparing…' : app.offlineReady ? 'Ready offline' : app.modelCached ? 'Ready' : 'On-device'}
          </span>
          <button type="button" className="icon-button theme-switch" title={dark ? 'Use light theme' : 'Use dark theme'}
            aria-label={dark ? 'Use light theme' : 'Use dark theme'} onClick={() => void app.setTheme(dark ? 'light' : 'dark')}>
            {dark ? <Sun size={19} /> : <Moon size={18} />}
          </button>
        </div>
      </header>

      <div className={`conversation-area ${app.messages.length ? 'has-messages' : ''}`} ref={transcript}
        onScroll={(event) => {
          const el = event.currentTarget;
          pinned.current = el.scrollHeight - el.clientHeight - el.scrollTop < 72;
          setShowJump(!pinned.current);
        }}>
        {app.messages.length ? <section className="transcript" aria-label="Conversation">
          {app.messages.map((message, index) => <MessageView key={message.id} message={message} app={app} onCopy={(text) => void copy(text)}
            editing={editing === message.id} beginEdit={() => setEditing(message.id)} cancelEdit={() => setEditing(null)}
            saveEdit={(text) => { setEditing(null); void app.editPrompt(message.id, text); }}
            regenerate={() => {
              if (index < app.messages.length - 1) setConfirmation({ type: 'regenerate', messageId: message.id });
              else void app.regenerate(message.id);
            }}
            visitSource={chooseChat} />)}
        </section> : <section className="welcome">
          <BrandMark hero />
          <h1>What can I help you with?</h1>
          <p>Private AI, running locally in your browser.</p>
          <div className="starters">
            {starters.map(({ title, Icon, prompt: starter }) => <button key={title} type="button" onClick={() => {
              setDraft(starter);
              prompt.current?.focus();
            }}><Icon size={19} strokeWidth={1.8} /><span>{title}</span></button>)}
          </div>
        </section>}
      </div>

      <div className="composer-zone">
        <div className="composer-wrap">
          {showJump && app.messages.length > 0 && <button type="button" className="jump-button button secondary" onClick={() => {
            pinned.current = true;
            setShowJump(false);
            if (transcript.current) transcript.current.scrollTop = transcript.current.scrollHeight;
          }}>Jump to latest</button>}
          {app.error && <div className="error-banner" role="alert">
            <TriangleAlert size={18} /><span>{app.error}</span>
            <button type="button" aria-label="Dismiss error" className="icon-button" onClick={app.clearError}><X size={16} /></button>
          </div>}
          <SetupCard app={app} />
          <form className="composer" onSubmit={(event) => { event.preventDefault(); send(); }}>
            <textarea aria-label="Ask anything" placeholder="Ask anything…" value={draft} ref={prompt} rows={1} enterKeyHint="send"
              onChange={(event) => setDraft(event.target.value)} onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  send();
                }
              }} />
            {readingFile && <p className="composer-file-note" role="status"><LoaderCircle className="activity-icon" size={14} aria-hidden="true" />Reading file…</p>}
            {fileError && <p className="composer-file-note setting-error" role="alert">{fileError}</p>}
            {attachment && <div className="composer-file">
              <Paperclip size={15} /><span>{attachment.name}</span>
              {isImageAttachment(attachment) && <small>{app.visionReady && attachment.image ? 'Analyzes locally' : attachment.text ? 'Image text only' : 'No readable text'}</small>}
              {attachment.clipped && <small>Excerpt only</small>}
              <button type="button" className="icon-button" aria-label="Remove attached file" onClick={() => setAttachment(undefined)}><X size={15} /></button>
            </div>}
            {attachment?.image && app.modelCached && app.visionSupported && !app.visionReady && <button
              type="button" className="button secondary setup-action" disabled={app.generating || !!app.download}
              onClick={() => void (app.visionInstalled ? app.selectImageModel(app.imageModel.id) : app.downloadMode('vision'))}>
              {app.visionInstalled ? 'Turn on image model' : 'Install image model'}</button>}
            <div className="composer-controls">
              <div className="composer-actions">
                <button type="button" className="icon-button composer-attach" aria-label="Attach file" title="Attach a PDF, text file, or image"
                  disabled={!app.accepted || app.generating} onClick={() => fileInput.current?.click()}><Paperclip size={18} /></button>
                <input type="file" accept={attachmentTypes} className="visually-hidden" aria-label="Choose attachment" tabIndex={-1} ref={fileInput}
                  onChange={(event) => {
                    const file = event.currentTarget.files?.[0];
                    event.currentTarget.value = '';
                    if (file) void attach(file);
                  }} />
              </div>
              <button type="button" className="mode-trigger" aria-label={`Connection mode: ${webEnabled ? 'Online' : 'Offline'}`}
                aria-pressed={webEnabled}
                title={networkAvailable ? (webEnabled ? 'Browza can search the web automatically. Switch to Offline to disable web search.' : 'Switch to Online to let Browza search the web when it needs fresh information.') : 'Connect to the internet to search the web.'}
                disabled={!app.accepted || !networkAvailable || app.generating}
                onClick={() => void app.setConnection(webEnabled ? 'offline' : 'online')}>
                {webEnabled ? 'Online' : 'Offline'}
              </button>
              <ModelPicker app={app} openImport={() => setPanel('models')} openImageImport={() => setPanel('image-models')} />
              {app.generating ? <button type="button" className="send-button" data-action="stop" aria-label="Stop generation" title="Stop generation" onClick={app.stop}><Square size={16} fill="currentColor" /></button> :
                <button type="submit" className="send-button" data-action="send" aria-label="Send message" title="Send message"
                  disabled={!(draft.trim() || attachment) || readingFile || !app.modelCached || !app.accepted || !!app.download}><Send size={17} /></button>}
            </div>
          </form>
          <footer className="workspace-footer">
            <span>AI-generated answers can be wrong. Verify important information.</span>
            <button type="button" onClick={() => openLegal('terms')}>Terms</button>
            <button type="button" onClick={() => openLegal('privacy')}>Privacy</button>
          </footer>
        </div>
      </div>
    </main>

    {panel === 'drawer' && <Modal title="Chats" className="drawer" close={() => setPanel(null)}><Sidebar {...sidebarProps} close={() => setPanel(null)} /></Modal>}
    {panel === 'settings' && <SettingsPanel app={app} close={() => setPanel(null)} openLegal={openLegal}
      confirm={setConfirmation} notify={notify} openImport={() => setPanel('models')} openImageImport={() => setPanel('image-models')} />}
    {panel === 'models' && <ImportModel app={app} close={() => setPanel(null)} />}
    {panel === 'image-models' && <ImportImageModel app={app} close={() => setPanel('settings')} />}
    {legal && <Modal title={legal.title} close={() => setPanel(legalBack)}>
      <div className="modal-heading"><h2>{legal.title}</h2><button type="button" className="icon-button" aria-label="Close document" onClick={() => setPanel(legalBack)}><X size={20} /></button></div>
      <div className="legal-document">
        {legal.sections.map((section, index) => <section key={`${index}-${section.title}`}>
          {section.title && <h3>{section.title}</h3>}
          {section.paragraphs.map((paragraph, paragraphIndex) => <p key={paragraphIndex}>{paragraph}</p>)}
        </section>)}
        {panel === 'privacy' && <p><a href={mwmblPrivacyPolicy} rel="noreferrer">Mwmbl Privacy Policy</a></p>}
        {panel === 'notices' && <p><a href="/third-party-licenses.txt" target="_blank" rel="noopener">View full license texts</a></p>}
      </div>
    </Modal>}
    {!app.booting && !app.accepted && !legal && <Onboarding accept={(connection) => void app.acceptTerms(connection)} openLegal={openLegal}
      returning={app.hasAcceptedBefore} connection={app.connection} />}
    {confirmation && <ConfirmDialog action={confirmation} cancel={() => setConfirmation(null)} accept={() => void performConfirmation()} />}
    {toast && <div className="toast" role="status">{toast}</div>}
  </div>;
}

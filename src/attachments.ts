const imageTypes = new Set(['image/png', 'image/jpeg', 'image/webp']);
const imageExtensions = /\.(png|jpe?g|webp)$/i;
const textExtensions = /\.(txt|md|csv|json|log|xml|html?|js|jsx|ts|tsx|css|py|sql|ya?ml)$/i;
const textLimit = 3_600;
const imageLimit = 180_000;

export type Attachment = { name: string; text: string; clipped: boolean; kind?: 'image'; image?: string };

export function isImageAttachment(attachment: Pick<Attachment, 'kind' | 'name'>) {
  return attachment.kind === 'image' || imageExtensions.test(attachment.name);
}

async function prepareImage(file: File, signal: AbortSignal) {
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  try {
    signal.throwIfAborted();
    const scale = Math.min(1, 512 / Math.max(bitmap.width, bitmap.height));
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const drawing = canvas.getContext('2d');
    if (!drawing) throw new Error('This browser could not prepare the image.');
    drawing.fillStyle = '#fff';
    drawing.fillRect(0, 0, canvas.width, canvas.height);
    drawing.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const image = canvas.toDataURL('image/jpeg', 0.8);
    return image.length <= imageLimit ? image : canvas.toDataURL('image/jpeg', 0.45);
  } finally {
    bitmap.close();
    canvas.width = 0;
    canvas.height = 0;
  }
}

export function refersToImage(question: string) {
  return /\b(?:image|picture|photo|screenshot|illustration)\b/i.test(question) ||
    /^(?:what(?:['’]?s| is) (?:this|that|it)|(?:can (?:you|u)|(?:you|u) can(?:not|['’]?t)) see (?:this|it)|describe (?:this|it)|what colou?r (?:is|are) (?:it|his|her|their))\b/i.test(question.trim());
}

export function wantsImageTranscription(question: string) {
  return /^(?:(?:please )?(?:read|extract|transcribe) (?:the )?text(?: (?:in|from) (?:this|it|(?:the |this )?(?:image|picture|photo|screenshot)))?|what does (?:this|it|(?:the |this )?(?:image|picture|photo|screenshot)) say)$/i.test(question.trim().replace(/[.!?]+$/, ''));
}

export function imageAttachmentReply(question: string, image: Attachment) {
  const prompt = question.trim().replace(/[.!?]+$/, '');
  const overview = /^(?:summarize the attached file|what(?:['’]?s| is) (?:this|that|in (?:this |the )?(?:image|picture|photo))|(?:describe|identify|explain) (?:this|(?:the |this )?(?:image|picture|photo))|(?:can (?:you|u)|you can(?:not|['’]?t)|(?:you|u) cant|can['’]?t (?:you|u)) see (?:this|it|the image))$/i;
  if (!overview.test(prompt) && !wantsImageTranscription(prompt)) return;
  if (!image.text) return 'I received the image. Browza can read text in images, and this image had no readable text.';
  const backticks = image.text.match(/`+/g)?.reduce((longest, run) => Math.max(longest, run.length), 2) ?? 2;
  const fence = '`'.repeat(backticks + 1);
  return `Browza extracted this text from the image.${image.clipped ? ' This is an excerpt.' : ''}\n\n${fence}\n${image.text}\n${fence}`;
}

export const attachmentTypes = 'text/*,.txt,.md,.csv,.json,.log,.xml,.html,.js,.jsx,.ts,.tsx,.css,.py,.sql,.yaml,.yml,application/pdf,.pdf,image/png,image/jpeg,image/webp';

export async function readAttachment(file: File, signal: AbortSignal): Promise<Attachment> {
  if (file.size > 8 * 1024 * 1024) throw new Error('Choose a file smaller than 8 MB.');
  const image = imageTypes.has(file.type) || (!file.type && imageExtensions.test(file.name));
  const pdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
  if (!pdf && !image && !file.type.startsWith('text/') && !textExtensions.test(file.name)) {
    throw new Error('Choose a PDF, text file, or PNG, JPEG, or WebP image.');
  }

  const pixels = image ? await prepareImage(file, signal) : undefined;
  if (pixels && pixels.length > imageLimit) throw new Error('Try a smaller image for local analysis.');

  const extracted = pdf ? await (await import('./pdf-text')).readPdf(file, textLimit, signal) : {
    text: image ? await (await import('./image-text')).recognizeImage(file, signal, 55) : await file.slice(0, 32_768).text(),
    clipped: !image && file.size > 32_768,
  };
  const text = extracted.text.trim();
  signal.throwIfAborted();
  if ((!text && !image) || text.includes('\0')) {
    throw new Error('This file has no readable text.');
  }

  const name = file.name.replace(/[\r\n]/g, ' ').slice(0, 160);
  return { name, text: text.slice(0, textLimit), clipped: extracted.clipped || text.length > textLimit, ...(image ? { kind: 'image' as const, image: pixels } : {}) };
}

export function restoreAttachment(value: unknown): Attachment | undefined {
  if (!value || typeof value !== 'object') return;
  const { name, text, clipped, kind, image: pixels } = value as Record<string, unknown>;
  if (typeof name !== 'string' || typeof text !== 'string' || !name) return;
  const image = kind === 'image' || imageExtensions.test(name);
  if (!text && !image) return;
  const restored = image && typeof pixels === 'string' && pixels.length <= imageLimit && /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(pixels) ? pixels : undefined;
  return { name: name.slice(0, 160), text: text.slice(0, textLimit), clipped: clipped === true, ...(image ? { kind: 'image' as const, image: restored } : {}) };
}

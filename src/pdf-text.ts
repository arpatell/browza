import { getDocument, GlobalWorkerOptions, type PDFPageProxy } from 'pdfjs-dist';
import workerPath from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

GlobalWorkerOptions.workerSrc = workerPath;

async function recognizePage(page: PDFPageProxy, signal: AbortSignal) {
  const original = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: Math.min(2, 1800 / Math.max(original.width, original.height)) });
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  try {
    await page.render({ canvas, viewport }).promise;
    signal.throwIfAborted();
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!blob) throw new Error('The scanned page could not be read.');
    const { recognizeImage } = await import('./image-text');
    return recognizeImage(new File([blob], 'scanned-page.png', { type: 'image/png' }), signal);
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

export async function readPdf(file: File, textLimit: number, signal: AbortSignal) {
  const data = await file.arrayBuffer();
  signal.throwIfAborted();
  const task = getDocument({ data, useWasm: false, useSystemFonts: true });
  const stop = () => { void task.destroy().catch(() => undefined); };
  signal.addEventListener('abort', stop, { once: true });
  try {
    const pdf = await task.promise;
    const pageLimit = Math.min(pdf.numPages, 12);
    let scanCount = 0;
    let clipped = pdf.numPages > pageLimit;
    let text = '';
    for (let number = 1; number <= pageLimit; number++) {
      signal.throwIfAborted();
      const page = await pdf.getPage(number);
      try {
        const { items } = await page.getTextContent();
        let content = items.map((item) => 'str' in item ? item.str + (item.hasEOL ? '\n' : ' ') : '').join('').trim();
        if (!content && scanCount < 3) {
          scanCount++;
          content = (await recognizePage(page, signal)).trim();
        } else if (!content) {
          clipped = true;
        }
        if (content) text += `${text ? '\n\n' : ''}Page ${number}\n${content}`;
      } finally {
        page.cleanup();
      }
      if (text.length >= textLimit) {
        clipped ||= text.length > textLimit || number < pdf.numPages;
        break;
      }
    }
    return { text, clipped };
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof Error && error.name === 'PasswordException') throw new Error('Choose an unlocked copy of this PDF.');
    throw new Error('This PDF could not be read. Try a different copy or an image of the page.');
  } finally {
    signal.removeEventListener('abort', stop);
    await task.destroy().catch(() => undefined);
  }
}

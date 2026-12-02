import { createWorker, OEM } from 'tesseract.js';
import corePath from 'tesseract.js-core/tesseract-core-lstm.wasm.js?url';
import workerPath from 'tesseract.js/dist/worker.min.js?url';

export async function recognizeImage(file: File, signal: AbortSignal, minimumConfidence = 0) {
  signal.throwIfAborted();
  const worker = await new Promise<Awaited<ReturnType<typeof createWorker>>>((resolve, reject) => {
    void createWorker('eng', OEM.LSTM_ONLY, {
      corePath: new URL(corePath, location.href).href,
      workerPath: new URL(workerPath, location.href).href,
      langPath: new URL('/assets/ocr', location.href).href,
      workerBlobURL: false,
      cacheMethod: 'none',
      errorHandler: () => reject(new Error('Image text recognition is unavailable. Open Browza online to finish offline setup.')),
    }).then(resolve, reject);
  });
  try {
    signal.throwIfAborted();
    const { data: { text, confidence } } = await worker.recognize(file);
    signal.throwIfAborted();
    return confidence >= minimumConfidence ? text : '';
  } finally {
    await worker.terminate();
  }
}

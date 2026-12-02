import { Wllama, ModelManager, LogLevel } from '@wllama/wllama';
import mainWasm from '@wllama/wllama/esm/wasm/wllama.wasm?url';
import compatWasm from '@wllama/wllama-compat/wasm/wllama.wasm?url';
import { ggufUrl, visionUrls, type GGUFModel, type VisionModel } from '../model-library';
import type { Progress } from '../inference';

const quiet = () => {};
const manager = new ModelManager({ allowOffline: true, logger: { debug: quiet, log: quiet, warn: quiet, error: quiet } });
const runtimeCache = 'browza-runtime';

function createEngine() {
  const engine = new Wllama({ default: mainWasm }, { suppressNativeLog: true });
  engine.setCompat({ wasm: compatWasm });
  return engine;
}

function threads() { return Math.max(1, Math.min(navigator.hardwareConcurrency || 2, 6)); }

async function savedVision(model: VisionModel, includeInvalid = false) {
  const { url, mmprojUrl } = visionUrls(model);
  return (await manager.getModels({ includeInvalid })).find((entry) => entry.url === url && entry.mmprojUrl === mmprojUrl);
}

export async function cachedVision(model: VisionModel) {
  if (!(await savedVision(model))) return false;
  const { wasmPath } = createEngine().getWorkerResources();
  return Boolean(await caches.match(wasmPath, { cacheName: runtimeCache }));
}

export async function downloadVision(model: VisionModel, signal?: AbortSignal, onProgress?: (progress: Progress) => void) {
  signal?.throwIfAborted();
  const { bytes } = model;
  const source = visionUrls(model);
  const installed = (await manager.getModels()).find(({ url }) => url === source.url);
  if (installed && installed.mmprojUrl !== source.mmprojUrl) {
    throw new Error('These weights are already installed with a different setup. Choose a different GGUF vision file.');
  }
  if (!installed) await manager.downloadModel(source, { signal, progressCallback: ({ loaded }) => onProgress?.({ received: loaded, total: bytes }) });
  const { wasmPath } = createEngine().getWorkerResources();
  const runtime = await caches.open(runtimeCache);
  if (!(await runtime.match(wasmPath))) await runtime.add(new Request(wasmPath, { signal }));
  signal?.throwIfAborted();
  onProgress?.({ received: bytes, total: bytes });
}

export async function removeVision(model: VisionModel) {
  if (warmVision?.id.startsWith(model.id + '#')) await releaseVision();
  const { url, mmprojUrl } = visionUrls(model);
  const models = await manager.getModels({ includeInvalid: true });
  const installed = models.find((entry) => entry.url === url && entry.mmprojUrl === mmprojUrl);
  if (!installed) return;
  if (models.some((entry) => entry.url !== url && entry.mmprojUrl === mmprojUrl)) await manager.cacheManager.delete(url);
  else await installed.remove();
}

// The image engine stays loaded between consecutive image questions. Browza releases it before
// the chat model loads so only one model occupies the device at a time.
let warmVision: { id: string; engine: Wllama } | undefined;

export async function releaseVision() {
  const current = warmVision;
  warmVision = undefined;
  await current?.engine.exit().catch(() => undefined);
}

async function visionEngine(model: VisionModel, offload: boolean) {
  if (warmVision?.id === model.id + (offload ? '#gpu' : '#cpu')) return warmVision.engine;
  await releaseVision();
  const file = await savedVision(model);
  if (!file) throw new Error('Install the image model to analyze images offline.');
  const engine = createEngine();
  const gpu = offload && engine.isSupportWebGPU() && !engine.getWorkerResources().compat;
  if (offload && !gpu) throw new Error('WebGPU is unavailable for the image model.');
  try {
    await engine.loadModel(file, {
      n_ctx: 2048, n_gpu_layers: gpu ? 99 : 0, mmproj_offload: gpu, n_threads: threads(),
      n_parallel: 1, n_batch: 256, n_ubatch: 128, jinja: true, log_level: LogLevel.ERROR,
    });
    if (!engine.supportInputModality('image')) throw new Error('The image model could not open its vision files.');
  } catch (error) {
    await engine.exit().catch(() => undefined);
    throw error;
  }
  warmVision = { id: model.id + (offload ? '#gpu' : '#cpu'), engine };
  return engine;
}

export async function describeImage(model: VisionModel, image: string, question: string, detailed: boolean, preferGPU: boolean, signal: AbortSignal, onToken: (delta: string) => void) {
  const data = Uint8Array.from(atob(image.slice(image.indexOf(',') + 1)), (char) => char.charCodeAt(0)).buffer;
  const overview = /^(?:what(?:['’]?s| is) (?:this|that|it|shown in (?:this|the) (?:image|picture|photo))|describe (?:this|it|(?:this|the) (?:image|picture|photo)))[.!?]*$/i;
  const prompt = overview.test(question.trim())
    ? 'Describe the main subject of this image. Include its appearance, visible colors, and what is happening.'
    : `${question}
Answer based on the visible details in the image.`;
  const cached = warmVision?.id.startsWith(model.id + '#');
  const order = cached ? [warmVision!.id.endsWith('#gpu')] : preferGPU ? [true, false] : [false];
  if (cached && order[0] && !order.includes(false)) order.push(false);
  for (const offload of order) {
    signal.throwIfAborted();
    let text = '';
    let engine: Wllama | undefined;
    const cancel = () => { void releaseVision(); };
    signal.addEventListener('abort', cancel, { once: true });
    try {
      engine = await visionEngine(model, offload);
      signal.throwIfAborted();
      const stream = await engine.createChatCompletion({
        messages: [{ role: 'user', content: [
          { type: 'image', data },
          { type: 'text', text: prompt },
        ] }],
        stream: true, abortSignal: signal, max_tokens: detailed ? 160 : 96, temperature: 0, cache_prompt: false,
      });
      for await (const part of stream) {
        signal.throwIfAborted();
        const delta = part.choices[0]?.delta.content ?? '';
        if (delta) { text += delta; onToken(delta); }
      }
      signal.throwIfAborted();
      return text.trim();
    } catch (issue) {
      await releaseVision();
      if (!offload || text || signal.aborted) throw issue;
    } finally {
      signal.removeEventListener('abort', cancel);
    }
  }
  throw new Error('The image model could not run on this device.');
}

async function saved(model: GGUFModel) {
  const url = ggufUrl(model);
  return (await manager.getModels()).find((entry) => entry.url === url && !entry.mmprojUrl);
}

export async function cached(model: GGUFModel) { return Boolean(await saved(model)); }

export async function download(model: GGUFModel, signal?: AbortSignal, onProgress?: (progress: Progress) => void) {
  signal?.throwIfAborted();
  const url = ggufUrl(model);
  const installed = (await manager.getModels()).find((entry) => entry.url === url);
  if (installed?.mmprojUrl) throw new Error('These weights are already installed as an image model. Choose a different GGUF chat file.');
  if (installed) return;
  await manager.downloadModel(url, {
    signal, progressCallback: ({ loaded, total }) => onProgress?.({ received: loaded, total: total || model.bytes }),
  });
}

export async function load(model: GGUFModel, signal?: AbortSignal, preferGPU = false) {
  const file = await saved(model);
  if (!file) throw new Error('Download this model before using it.');
  // Offload every layer to WebGPU when the browser allows it, then fall back to WebAssembly threads.
  const attempts = [...new Set([model.contextSize, Math.min(model.contextSize, 2048)])]
    .flatMap((contextSize) => (preferGPU ? [true, false] : [false]).map((gpu) => ({ contextSize, gpu })));
  for (const { contextSize, gpu: offload } of attempts) {
    signal?.throwIfAborted();
    const engine = createEngine();
    const gpu = offload && engine.isSupportWebGPU() && !engine.getWorkerResources().compat;
    if (offload && !gpu) continue;
    const cancel = () => { void engine.exit().catch(() => undefined); };
    signal?.addEventListener('abort', cancel, { once: true });
    try {
      await engine.loadModel(file, {
        n_ctx: contextSize, n_gpu_layers: gpu ? 99 : 0, n_threads: threads(),
        n_parallel: 1, n_batch: 256, n_ubatch: 128, jinja: true, log_level: LogLevel.ERROR,
      });
      signal?.throwIfAborted();
      return { engine, contextSize, gpu };
    } catch (error) {
      await engine.exit().catch(() => undefined);
      signal?.throwIfAborted();
      if (!gpu && /architecture|gguf|unknown model type|tensor type/i.test(String(error))) {
        throw new Error('wllama could not load this GGUF. Its architecture or weight format may be unsupported.');
      }
    } finally {
      signal?.removeEventListener('abort', cancel);
    }
  }
  throw new Error('wllama could not load this model. Try a smaller GGUF or close other tabs.');
}

export async function remove(model: GGUFModel) {
  const url = ggufUrl(model);
  await (await manager.getModels({ includeInvalid: true })).find((entry) => entry.url === url && !entry.mmprojUrl)?.remove();
}

export async function clear() {
  await releaseVision();
  return manager.clear();
}

import type { AppConfig, MLCEngineInterface, ModelRecord } from '@mlc-ai/web-llm';
import type { Wllama } from '@wllama/wllama';
import { builtInGGUF, defaultModel, usesQwenReasoning, type ChatModel, type GGUFModel, type Mode, type VisionModel, type WebLLMModel } from './model-library';
import { AnswerStream, repetitionStart } from './answer-stream';
import { closeReasoning, qwenReasoningPrompt, reasoningOpening } from './reasoning-format';

export type { Mode };
export type ChatMessage = { role: 'system' | 'user' | 'assistant'; content: string };
export type Progress = { received: number; total: number };
type LoadOptions = { signal?: AbortSignal };
type Sampling = { temperature?: number; topP?: number; presencePenalty?: number; repeatPenalty?: number };
type GenerateOptions = LoadOptions & { onToken?: (delta: string) => void; seed?: number; budget?: number; sampling?: Sampling; reasoning?: boolean; json?: boolean | Record<string, unknown> };
type DownloadOptions = LoadOptions & { onProgress?: (progress: Progress) => void };
type LoadedModel = { backend: 'webgpu' | 'wasm' | 'wllama-webgpu'; contextSize: number; loadMs: number; modelId: string };
type ActiveModel = { engine: MLCEngineInterface; worker?: Worker; loaded: LoadedModel };
type ActiveGGUF = { engine: Wllama; loaded: LoadedModel };

const defaultBytes = defaultModel.webllm?.bytes ?? builtInGGUF.bytes;

// `budget` caps the public answer. Thinking also gets `thinkBudget` tokens of private reasoning;
// when that runs out Browza closes the reasoning block and the model answers from what it has.
export const modes = {
  instant: { label: 'Instant', bytes: defaultBytes, budget: 512, thinkBudget: 0, temperature: 0.3, topP: 0.8, presencePenalty: 1.5 },
  thinking: { label: 'Thinking', bytes: defaultBytes, budget: 512, thinkBudget: 384, temperature: 0.3, topP: 0.95, presencePenalty: 1.5 },
} as const;

const installedCache = 'browza-webllm-installed';
const defaultNeedsF16 = /f16/.test(defaultModel.webllm?.library ?? '');
type GPU = { features: { has: (feature: string) => boolean }; info?: { isFallbackAdapter?: boolean } };
type GPUNavigator = Navigator & { gpu?: { requestAdapter: () => Promise<GPU | null> } };

const cachePath = (id: string) => '/__browza_model__/' + encodeURIComponent(id);
const appConfig = (record: ModelRecord): AppConfig => ({ model_list: [record], cacheBackend: 'cache' });

function contextFor(messages: ChatMessage[], available: number) {
  const encoder = new TextEncoder();
  const cost = (message: ChatMessage) => Math.ceil(encoder.encode(message.content).length / 3) + 14;
  const system = messages.find(({ role }) => role === 'system');
  const turns = messages.filter(({ role }) => role !== 'system');
  const latest = turns.pop();
  if (latest?.role !== 'user') throw new Error('Start with a user message.');
  let remaining = available - cost(latest) - 32;
  if (remaining < 0) throw new Error('The message is too long for this model. Try shortening it.');
  const input: ChatMessage[] = [latest];
  const keepSystem = system && cost(system) < remaining;
  if (keepSystem) remaining -= cost(system);
  while (turns.length) {
    const answer = turns.pop()!;
    if (answer.role !== 'assistant' || turns.at(-1)?.role !== 'user') continue;
    const prompt = turns.pop()!;
    const tokens = cost(answer) + cost(prompt);
    if (tokens > remaining) break;
    input.unshift(prompt, answer);
    remaining -= tokens;
  }
  if (keepSystem) input.unshift(system);
  return input;
}

async function workerWithGPU() {
  let worker: Worker;
  try {
    worker = new Worker(new URL('./inference/webllm-worker.ts', import.meta.url), { type: 'module' });
  } catch { return; }
  const supported = await new Promise<boolean>((resolve) => {
    const finish = (gpu: boolean) => {
      clearTimeout(timer);
      worker.removeEventListener('message', probe);
      worker.removeEventListener('error', failed);
      resolve(gpu);
    };
    const probe = ({ data }: MessageEvent) => finish(data?.webgpu === true);
    const failed = () => finish(false);
    const timer = setTimeout(failed, 8000);
    worker.addEventListener('message', probe);
    worker.addEventListener('error', failed);
  });
  if (supported) return worker;
  worker.terminate();
}

async function clearConverted(model: WebLLMModel) {
  const root = await navigator.storage.getDirectory();
  await root.removeEntry(`qwen-conversion-${model.revision}`, { recursive: true }).catch(() => undefined);
  for (const name of ['webllm/model', 'webllm/config']) {
    const cache = await caches.open(name);
    const keys = await cache.keys();
    await Promise.all(keys.filter((key) => key.url.startsWith(model.record.model)).map((key) => cache.delete(key)));
  }
}

async function convertCheckpoint(model: WebLLMModel, signal?: AbortSignal, onProgress?: (value: number) => void) {
  signal?.throwIfAborted();
  await clearConverted(model);
  const worker = new Worker(new URL('./inference/qwen-convert-worker.ts', import.meta.url), { type: 'module' });
  let cancel: (() => void) | undefined;
  try {
    await new Promise<void>((resolve, reject) => {
      cancel = () => reject(signal?.reason);
      signal?.addEventListener('abort', cancel, { once: true });
      if (signal?.aborted) return cancel();
      worker.onmessage = ({ data }) => {
        if (data.done) resolve();
        else if (typeof data.error === 'string') reject(new Error(data.error));
        else if (typeof data.progress === 'number') onProgress?.(data.progress);
      };
      worker.onerror = () => reject(new Error('Browser model conversion stopped. Try freeing storage or using a preconverted package.'));
      worker.postMessage(model);
    });
  } catch (error) {
    worker.terminate();
    await clearConverted(model).catch(() => undefined);
    throw error;
  } finally {
    worker.terminate();
    if (cancel) signal?.removeEventListener('abort', cancel);
  }
}

class BrowserInference {
  private active?: ActiveModel;
  private activeGGUF?: ActiveGGUF;
  private adapter?: Promise<GPU | null>;
  private visionWarm = false;
  private queue: Promise<unknown> = Promise.resolve();

  private run<T>(operation: () => Promise<T>) {
    const result = this.queue.then(operation);
    this.queue = result.catch(() => undefined);
    return result;
  }

  private graphics() {
    return this.adapter ??= (navigator as GPUNavigator).gpu?.requestAdapter().catch(() => null) ?? Promise.resolve(null);
  }

  async capability() {
    const webgpu = Boolean(await this.graphics());
    const gguf = this.supportsGGUF();
    try {
      await caches.open(installedCache);
      return { supported: webgpu || gguf, webgpu, gguf, reason: 'Browza needs WebGPU or WebAssembly with browser file storage.' };
    } catch {
      return { supported: false, webgpu: false, gguf: false, reason: 'Browza needs browser storage. Try a regular window with storage enabled.' };
    }
  }

  private supportsGGUF() {
    return typeof WebAssembly !== 'undefined' && typeof Worker === 'function' && typeof navigator.storage?.getDirectory === 'function';
  }

  private async ggufFor(model: ChatModel) {
    if (typeof model !== 'string') return 'gguf' in model ? model : undefined;
    const gpu = await this.graphics();
    return defaultModel.webllm && gpu && (!defaultNeedsF16 || gpu.features.has('shader-f16')) ? undefined : builtInGGUF;
  }

  async canUse(model: ChatModel) {
    if (await this.ggufFor(model)) return this.supportsGGUF();
    return Boolean(await this.record(model).catch(() => undefined));
  }

  async storage() {
    const info = await navigator.storage?.estimate?.().catch(() => undefined);
    return { usage: info?.usage ?? 0, quota: info?.quota ?? 0 };
  }

  private async record(model: ChatModel) {
    const gpu = await this.graphics();
    if (!gpu) throw new Error('This browser could not start WebGPU.');
    if (typeof model !== 'string') {
      if ('gguf' in model) throw new Error('This GGUF uses wllama.');
      if (model.record.required_features?.some((feature) => !gpu.features.has(feature))) {
        throw new Error('This model needs WebGPU features your device does not support. Try a q4f32_1 build.');
      }
      return model.record;
    }
    // The bundled weights match a WebLLM prebuilt architecture, so they reuse its compiled library.
    const { prebuiltAppConfig } = await import('@mlc-ai/web-llm');
    const mlc = defaultModel.webllm;
    const entry = mlc && prebuiltAppConfig.model_list.find(({ model_id }) => model_id === mlc.library);
    if (!mlc || !entry) throw new Error('The default WebLLM model is unavailable.');
    return { ...entry, model_id: mlc.id, model: mlc.url };
  }

  async cached(model: ChatModel) {
    const gguf = await this.ggufFor(model);
    if (gguf) {
      if (!await caches.match(cachePath(gguf.id), { cacheName: installedCache })) return false;
      return (await import('./inference/wllama-backend')).cached(gguf);
    }
    const record = await this.record(model);
    if (!await caches.match(cachePath(record.model_id), { cacheName: installedCache })) return false;
    const { hasModelInCache } = await import('@mlc-ai/web-llm');
    return hasModelInCache(record.model_id, appConfig(record));
  }

  download(model: ChatModel, { onProgress, ...options }: DownloadOptions = {}) {
    void navigator.storage?.persist?.().catch(() => false);
    return this.run(async () => {
      const gguf = await this.ggufFor(model);
      if (gguf) {
        if (!this.supportsGGUF()) throw new Error('wllama needs WebAssembly and local file storage in this browser.');
        await this.exitCurrent();
        await (await import('./inference/wllama-backend')).download(gguf, options.signal, onProgress);
        await this.loadGGUF(gguf, options.signal);
        options.signal?.throwIfAborted();
        await (await caches.open(installedCache)).put(cachePath(gguf.id), new Response('installed'));
        return;
      }
      const total = typeof model === 'string' ? defaultBytes : model.bytes;
      const source = typeof model !== 'string' && 'record' in model && model.source;
      const report = (progress: number) => onProgress?.({ received: Math.round(Math.min(1, Math.max(0, progress)) * total), total });
      if (source && typeof model !== 'string' && 'record' in model) {
        const record = await this.record(model);
        const { hasModelInCache } = await import('@mlc-ai/web-llm');
        if (!await hasModelInCache(record.model_id, appConfig(record))) await convertCheckpoint(model, options.signal, (value) => report(value * 0.9));
      }
      const loaded = await this.loadCurrent(model, options, (value) => report(source ? 0.9 + 0.1 * value : value));
      options.signal?.throwIfAborted();
      await (await caches.open(installedCache)).put(cachePath(loaded.modelId), new Response('installed'));
    });
  }

  load(model: ChatModel, options: LoadOptions = {}) {
    return this.run(() => this.loadCurrent(model, options));
  }

  async visionCached(model: VisionModel) {
    return this.supportsGGUF() && (await import('./inference/wllama-backend')).cachedVision(model);
  }

  downloadVision(model: VisionModel, { signal, onProgress }: DownloadOptions) {
    return this.run(async () => {
      if (!this.supportsGGUF()) throw new Error('Image analysis needs local model storage in this browser.');
      await (await import('./inference/wllama-backend')).downloadVision(model, signal, onProgress);
    });
  }

  analyzeImage(model: VisionModel, image: string, question: string, detailed: boolean, signal: AbortSignal, onToken: (delta: string) => void) {
    return this.run(async () => {
      signal.throwIfAborted();
      // Keep only one inference engine loaded. The selected chat model can load again from cache.
      await this.exitChat();
      this.visionWarm = true;
      const gpu = await this.graphics();
      signal.throwIfAborted();
      return (await import('./inference/wllama-backend')).describeImage(model, image, question, detailed, Boolean(gpu && !gpu.info?.isFallbackAdapter), signal, onToken);
    });
  }

  private async loadGGUF(model: GGUFModel, signal?: AbortSignal) {
    if (this.activeGGUF?.loaded.modelId === model.id) return this.activeGGUF.loaded;
    await this.exitCurrent();
    const started = performance.now();
    const gpu = await this.graphics();
    const { engine, contextSize, gpu: offloaded } = await (await import('./inference/wllama-backend')).load(model, signal, Boolean(gpu && !gpu.info?.isFallbackAdapter));
    const loaded = { backend: offloaded ? 'wllama-webgpu' as const : 'wasm' as const, contextSize, modelId: model.id, loadMs: performance.now() - started };
    this.activeGGUF = { engine, loaded };
    return loaded;
  }

  private async loadCurrent(model: ChatModel, { signal }: LoadOptions, progress?: (value: number) => void) {
    signal?.throwIfAborted();
    const gguf = await this.ggufFor(model);
    if (gguf) return this.loadGGUF(gguf, signal);
    const record = await this.record(model);
    if (this.active?.loaded.modelId === record.model_id) return this.active.loaded;
    await this.exitCurrent();
    const requested = typeof model === 'string' ? defaultModel.contextSize : model.contextSize;
    const { MLCEngine, WebWorkerMLCEngine } = await import('@mlc-ai/web-llm');
    const started = performance.now();
    for (const contextSize of new Set([requested, Math.min(requested, 4096), Math.min(requested, 2048)])) {
      signal?.throwIfAborted();
      const worker = await workerWithGPU();
      const config = {
        appConfig: appConfig(record), initProgressCallback: ({ progress: value }: { progress: number }) => progress?.(value),
      };
      const engine: MLCEngineInterface = worker ? new WebWorkerMLCEngine(worker, config) : new MLCEngine(config);
      let cancel: (() => void) | undefined;
      try {
        const reload = engine.reload(record.model_id, {
          context_window_size: contextSize,
          // Qwen3.5 expects an open thinking block in the assistant header. WebLLM
          // uses role_content_sep instead when it inserts Instant's empty block.
          conv_config: typeof model === 'string' && defaultModel.family === 'qwen3.5' ? { role_empty_sep: '\n<think>\n' } : undefined,
        });
        if (signal) {
          const aborted = new Promise<never>((_, reject) => {
            cancel = () => reject(signal.reason);
            signal.addEventListener('abort', cancel, { once: true });
            if (signal.aborted) cancel();
          });
          await Promise.race([reload, aborted]);
        } else await reload;
        const loaded = { backend: 'webgpu' as const, contextSize, loadMs: performance.now() - started, modelId: record.model_id };
        this.active = { engine, worker, loaded };
        return loaded;
      } catch (error) {
        if (worker) worker.terminate();
        else await engine.unload().catch(() => undefined);
        signal?.throwIfAborted();
        if (/fetch|network|download|integrity|unsupported model|wasm/i.test(String(error))) {
          throw new Error('WebLLM could not read or load this model package. Check its files and try again.');
        }
      } finally {
        if (cancel) signal?.removeEventListener('abort', cancel);
      }
    }
    throw new Error('WebLLM could not load this model on this device. Try a smaller model or close other tabs.');
  }

  generate(model: ChatModel, messages: ChatMessage[], options: GenerateOptions = {}) {
    return this.run(async () => {
      const { signal } = options;
      const loaded = await this.loadCurrent(model, options);
      const cpuEngine = this.activeGGUF?.engine;
      const engine = this.active?.engine;
      const defaults = typeof model === 'string' ? modes[model] : modes.instant;
      // WebLLM compiles `schema` even for plain JSON mode and fails when it is missing, so always send one.
      const responseFormat = options.json ? { type: 'json_object' as const, schema: JSON.stringify(options.json === true ? { type: 'object' } : options.json) } : undefined;
      const reasoning = (options.reasoning ?? model === 'thinking') && usesQwenReasoning(model) && !responseFormat;
      const budget = Math.min(options.budget ?? defaults.budget, Math.floor(loaded.contextSize / 3));
      const thinkBudget = reasoning ? Math.min(modes.thinking.thinkBudget, Math.floor(loaded.contextSize / 4)) : 0;
      const sampling: Sampling = { temperature: defaults.temperature, topP: defaults.topP, presencePenalty: defaults.presencePenalty, ...options.sampling };
      const started = performance.now();
      let text = '';
      let firstTokenMs: number | null = null;
      let finishReason: string | null = null;
      let outputTokens = 0;
      let promptTokens = 0;
      let tokensPerSecond: number | null = null;
      let reasoningAttempt: { finishReason: string | null; outputTokens: number; durationMs: number } | undefined;
      const stop = () => { void engine?.interruptGenerate(); };
      // Ends a generation early without counting as the user's stop.
      const halt = new AbortController();
      const relay = () => halt.abort();
      signal?.addEventListener('abort', relay, { once: true });
      let looped = false;
      const filter = new AnswerStream();
      const append = (delta: string) => {
        if (!delta || signal?.aborted || looped) return;
        if (delta.trim()) firstTokenMs ??= performance.now() - started;
        text += delta;
        options.onToken?.(delta);
        const cut = /[.!?\n]/.test(delta) ? repetitionStart(text) : undefined;
        if (cut !== undefined) {
          looped = true;
          text = text.slice(0, cut).trimEnd();
          halt.abort();
          stop();
        }
      };
      // A stream cut short by the repetition guard ends normally with the text so far.
      const drain = async <T>(stream: AsyncIterable<T>, each: (part: T) => void) => {
        try {
          // Read to the end after a stop: wllama reports the abort through the iterator, and leaving it
          // early turns that report into an unhandled rejection.
          for await (const part of stream) {
            if (!signal?.aborted && !looped) each(part);
          }
        } catch (error) {
          if (!looped) throw error;
        }
      };
      // One streaming interface over both engines for prompts that are already templated.
      const complete = async (prompt: string, maxTokens: number, settings: Sampling & { stop?: string[] }, onText: (delta: string) => void) => {
        let finish: string | null = null;
        let tokens = 0;
        let rate: number | null = null;
        let prompted = 0;
        const request = {
          prompt, stream: true as const, max_tokens: maxTokens, stop: ['<|im_end|>', ...(settings.stop ?? [])],
          temperature: settings.temperature, top_p: settings.topP, presence_penalty: settings.presencePenalty, seed: options.seed,
        };
        if (cpuEngine) {
          const stream = await cpuEngine.createCompletion({ ...request, abortSignal: halt.signal, penalty_repeat: settings.repeatPenalty });
          await drain(stream, (part) => {
            const choice = part.choices[0];
            if (choice?.finish_reason) finish = choice.finish_reason;
            onText(choice?.text ?? '');
            if (part.usage) { tokens = part.usage.completion_tokens; prompted = part.usage.prompt_tokens; }
            if (part.timings) rate = part.timings.predicted_per_second;
          });
        } else if (engine) {
          const stream = await engine.completions.create({
            ...request, stream_options: { include_usage: true }, repetition_penalty: settings.repeatPenalty,
          });
          await drain(stream, (part) => {
            const choice = part.choices[0];
            if (choice?.finish_reason) finish = choice.finish_reason;
            onText(choice?.text ?? '');
            if (part.usage) {
              tokens = part.usage.completion_tokens;
              prompted = part.usage.prompt_tokens;
              rate = part.usage.extra?.decode_tokens_per_s ?? null;
            }
          });
        }
        return { finish, tokens, rate, prompted };
      };
      signal?.addEventListener('abort', stop, { once: true });
      try {
        signal?.throwIfAborted();
        const input = contextFor(messages, loaded.contextSize - budget - thinkBudget);
        if (reasoning) {
          // Reason privately inside <think>, then continue the same sequence with the public answer.
          // If the reasoning budget runs out, Browza closes the block so an answer always follows.
          const prompt = qwenReasoningPrompt(input) + reasoningOpening;
          const thinkStarted = performance.now();
          let thought = '';
          const thinking = { temperature: 0.6, topP: 0.95, presencePenalty: 1.5, stop: ['</think>'] };
          let draft = await complete(prompt, thinkBudget, thinking, (delta) => { thought += delta; });
          signal?.throwIfAborted();
          // Small models often close the block before reasoning at all. Reopen it once and ask for the steps.
          if (draft.finish === 'stop' && draft.tokens < 24 && thinkBudget - draft.tokens > 64) {
            thought = `${thought.trimEnd()}\nWait, I should work through it step by step before answering.\n`;
            const more = await complete(prompt + thought, thinkBudget - draft.tokens - 16, thinking, (delta) => { thought += delta; });
            signal?.throwIfAborted();
            draft = { ...more, tokens: draft.tokens + 16 + more.tokens };
          }
          reasoningAttempt = { finishReason: draft.finish, outputTokens: draft.tokens, durationMs: performance.now() - thinkStarted };
          const answer = await complete(prompt + closeReasoning(thought, draft.finish === 'length'), budget, sampling, (delta) => append(filter.push(delta)));
          finishReason = answer.finish;
          outputTokens = draft.tokens + answer.tokens;
          promptTokens = answer.prompted;
          tokensPerSecond = answer.rate;
        } else if (cpuEngine) {
          const stream = await cpuEngine.createChatCompletion({
            messages: input, stream: true, abortSignal: halt.signal, max_tokens: budget, cache_prompt: true,
            // wllama reads the OpenAI json_schema form; WebLLM's `schema` string would be ignored here.
            response_format: options.json ? {
              type: 'json_schema' as const, json_schema: { name: 'plan', schema: options.json === true ? { type: 'object' } : options.json, strict: true },
            } : undefined,
            temperature: sampling.temperature, top_p: sampling.topP, penalty_present: sampling.presencePenalty,
            penalty_repeat: sampling.repeatPenalty, seed: options.seed, chat_template_kwargs: { enable_thinking: false },
          });
          await drain(stream, (part) => {
            const choice = part.choices[0];
            if (choice?.finish_reason) finishReason = choice.finish_reason;
            append(filter.push(choice?.delta.content ?? ''));
            if (part.usage) {
              outputTokens = part.usage.completion_tokens;
              promptTokens = part.usage.prompt_tokens;
            }
            if (part.timings) tokensPerSecond = part.timings.predicted_per_second;
          });
        } else if (engine) {
          const stream = await engine.chat.completions.create({
            stream: true, stream_options: { include_usage: true }, max_tokens: budget, messages: input, response_format: responseFormat,
            temperature: sampling.temperature, top_p: sampling.topP, presence_penalty: sampling.presencePenalty,
            repetition_penalty: sampling.repeatPenalty, seed: options.seed,
            extra_body: usesQwenReasoning(model) ? { enable_thinking: false } : undefined,
          });
          await drain(stream, (part) => {
            const choice = part.choices[0];
            if (choice?.finish_reason) finishReason = choice.finish_reason;
            append(filter.push(choice?.delta.content ?? ''));
            if (part.usage) {
              outputTokens = part.usage.completion_tokens;
              promptTokens = part.usage.prompt_tokens;
              tokensPerSecond = part.usage.extra?.decode_tokens_per_s ?? null;
            }
          });
        }
        signal?.throwIfAborted();
        append(filter.finish());
        if (looped) finishReason = 'repetition';
        return {
          text, outputTokens, promptTokens, finishReason, firstTokenMs, tokensPerSecond, backend: loaded.backend,
          contextSize: loaded.contextSize, modelId: loaded.modelId, totalMs: performance.now() - started,
          budget, temperature: sampling.temperature, sampling, reasoningFallback: false, reasoningAttempt,
        };
      } catch (error) {
        signal?.throwIfAborted();
        if (/context window|context length|too many tokens/i.test(String(error))) {
          throw new Error('This message exceeds the model’s context. Try shortening it or starting a new chat.');
        }
        console.error('Browza generation failed', error);
        await this.exitCurrent().catch(() => undefined);
        throw new Error('The model could not finish the response. Try again or select a smaller model.');
      } finally {
        signal?.removeEventListener('abort', stop);
        signal?.removeEventListener('abort', relay);
      }
    });
  }

  private async exitCurrent() {
    if (this.visionWarm) {
      this.visionWarm = false;
      await (await import('./inference/wllama-backend')).releaseVision();
    }
    await this.exitChat();
  }

  private async exitChat() {
    const current = this.active;
    const gguf = this.activeGGUF;
    this.active = undefined;
    this.activeGGUF = undefined;
    try { await current?.engine.unload(); }
    finally { current?.worker?.terminate(); }
    await gguf?.engine.exit();
  }

  unload() { return this.run(() => this.exitCurrent()); }

  removeVision(model: VisionModel) {
    return this.run(async () => (await import('./inference/wllama-backend')).removeVision(model));
  }

  remove(model: ChatModel, retained: ChatModel[]) {
    return this.run(async () => {
      const gguf = await this.ggufFor(model);
      if (gguf) {
        if (this.activeGGUF?.loaded.modelId === gguf.id) await this.exitCurrent();
        await (await import('./inference/wllama-backend')).remove(gguf);
        await (await caches.open(installedCache)).delete(cachePath(gguf.id));
        return;
      }
      const record = await this.record(model);
      if (this.active?.loaded.modelId === record.model_id) await this.exitCurrent();
      const others = await Promise.all(retained.map((entry) => this.record(entry).catch(() => undefined)));
      if (typeof model !== 'string' && 'record' in model && model.source) await clearConverted(model);
      else if (!others.some((entry) => entry?.model === record.model && entry.model_id !== record.model_id)) {
        const { deleteModelInCache, hasModelInCache } = await import('@mlc-ai/web-llm');
        const config = appConfig(record);
        if (await hasModelInCache(record.model_id, config)) await deleteModelInCache(record.model_id, config);
      }
      await (await caches.open(installedCache)).delete(cachePath(record.model_id));
    });
  }

  clearModels() {
    return this.run(async () => {
      await this.exitCurrent();
      await Promise.all([installedCache, 'webllm/model', 'webllm/config', 'webllm/wasm'].map((name) => caches.delete(name)));
      if (this.supportsGGUF()) await (await import('./inference/wllama-backend')).clear();
      const root = await navigator.storage?.getDirectory?.().catch(() => undefined);
      await root?.removeEntry('browza-models', { recursive: true }).catch(() => undefined);
    });
  }
}

export const inference = new BrowserInference();

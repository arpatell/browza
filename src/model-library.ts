import type { ModelRecord } from '@mlc-ai/web-llm';
import visionArtifacts from './inference/vision-models.json';
import defaultArtifacts from './inference/default-model.json';

export type Mode = 'instant' | 'thinking';
type SourceCheckpoint = { files: string[]; bytes: number };
type ModelIdentity = {
  id: string;
  repository: string;
  revision: string;
  bytes: number;
  contextSize: number;
};
export type WebLLMModel = ModelIdentity & {
  record: ModelRecord;
  source?: SourceCheckpoint;
};
export type GGUFModel = ModelIdentity & { gguf: string };
export type ImportedModel = WebLLMModel | GGUFModel;
export type ChatModel = Mode | ImportedModel;
export type VisionModel = Omit<ModelIdentity, 'contextSize'> & { gguf: string; projector: string };

const hub = 'https://huggingface.co';
const repoName = /^[A-Za-z0-9][\w.-]*\/[A-Za-z0-9][\w.-]*$/;
const revisionId = /^[a-f0-9]{40}$/i;
// Reference package for the in-browser Qwen3.5-0.8B SafeTensors converter used by imports.
export const qwenFP32 = ['Qwen3.5-0.8B-q4f32_1-MLC', '4ed017713f04c91ffe55a9dca8c7ac853c41314d'] as const;
export const qwenConversionReference = modelDirectory(`mlc-ai/${qwenFP32[0]}`, qwenFP32[1]);
const safeTensorName = /^model(?:\.safetensors)?-\d{5}-of-\d{5}\.safetensors$|^model\.safetensors$/;

export function modelKey(model: ChatModel) {
  return typeof model === 'string' ? model : model.id;
}

function locationFor(input: string) {
  try {
    const url = new URL(input.trim());
    if (![hub, 'https://hf.co'].includes(url.origin) || url.username || url.password) throw new Error();
    const [owner, name, route, ref = 'main', ...path] = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
    const repository = `${owner}/${name}`;
    if (!owner || !name || !repoName.test(repository) || (route && !['tree', 'resolve', 'blob'].includes(route))) throw new Error();
    if (!ref || ref === '.' || ref === '..' || /[\\\x00-\x1f]/.test(ref)) throw new Error();
    const file = route === 'blob' || route === 'resolve' ? path.join('/') : undefined;
    return { repository, ref, file };
  } catch {
    throw new Error('Enter a public Hugging Face model URL.');
  }
}

export function modelDirectory(repository: string, revision: string) {
  return `${hub}/${repository}/resolve/${revision}/`;
}

function convertedDirectory(repository: string, revision: string) {
  return `${location.origin}/__browza_qwen35__/${repository}/resolve/${revision}/`;
}

function supportedQwen(config: Record<string, unknown>) {
  const text = (config?.text_config ?? config) as Record<string, unknown>;
  const rope = (text?.rope_parameters ?? text) as Record<string, unknown>;
  const expected = {
    hidden_size: 1024, intermediate_size: 3584, num_attention_heads: 8, num_hidden_layers: 24,
    num_key_value_heads: 2, vocab_size: 248320, head_dim: 256, hidden_act: 'silu', attention_bias: false,
    tie_word_embeddings: true, linear_key_head_dim: 128, linear_value_head_dim: 128, linear_num_key_heads: 16,
    linear_num_value_heads: 16, linear_conv_kernel_dim: 4, full_attention_interval: 4, rms_norm_eps: 0.000001,
  };
  return config?.model_type === 'qwen3_5' && !config.quantization_config && !text.quantization_config &&
    Object.entries(expected).every(([key, value]) => text[key] === value) &&
    rope.rope_theta === 10000000 && rope.partial_rotary_factor === 0.25 &&
    Array.isArray(text.layer_types) && text.layer_types.length === 24 &&
    text.layer_types.every((layer, index) => layer === (index % 4 === 3 ? 'full_attention' : 'linear_attention'));
}

function artifactUrl(path: string, directory: string) {
  const parts = path.split('/');
  if (!parts.length || parts.some((part) => !part || part === '.' || part === '..' || /[\\\x00-\x1f]/.test(part))) return undefined;
  return new URL(parts.map(encodeURIComponent).join('/'), directory).href;
}

export function ggufUrl(model: GGUFModel) {
  return artifactUrl(model.gguf, modelDirectory(model.repository, model.revision))!;
}

const projectorFile = /(?:^|[/._-])(?:mmproj|projector)(?:[/._-]|$)/i;

function visionModel(repository: string, revision: string, gguf: string, projector: string, bytes: number): VisionModel {
  return { id: `vision:${repository}@${revision}/${gguf}+${projector}`, repository, revision, gguf, projector, bytes };
}

export const defaultVisionModel = visionModel(visionArtifacts.vision.repository, visionArtifacts.vision.revision,
  visionArtifacts.vision.filename, visionArtifacts.visionProjector.filename, visionArtifacts.vision.bytes + visionArtifacts.visionProjector.bytes);

export function visionUrls(model: VisionModel) {
  const directory = modelDirectory(model.repository, model.revision);
  return { url: artifactUrl(model.gguf, directory)!, mmprojUrl: artifactUrl(model.projector, directory)! };
}

const ggufExtension = /\.gguf$/i;
const splitFile = /^(.*)-(\d{5})-of-(\d{5})\.gguf$/i;
type HubFile = { rfilename?: string; size?: number };

function sizeOf(file: HubFile) {
  return Number.isSafeInteger(file.size) && Number(file.size) > 0 ? Number(file.size) : 0;
}

export function restoreVisionModels(value: unknown): VisionModel[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item): VisionModel[] => {
    if (!item || typeof item.repository !== 'string' || !repoName.test(item.repository) ||
        typeof item.revision !== 'string' || !revisionId.test(item.revision) ||
        typeof item.gguf !== 'string' || !ggufExtension.test(item.gguf) || projectorFile.test(item.gguf) || splitFile.test(item.gguf) ||
        typeof item.projector !== 'string' || !ggufExtension.test(item.projector) || !projectorFile.test(item.projector) || splitFile.test(item.projector) ||
        !Number.isSafeInteger(item.bytes) || item.bytes < 1) return [];
    const directory = modelDirectory(item.repository, item.revision);
    if (!artifactUrl(item.gguf, directory) || !artifactUrl(item.projector, directory)) return [];
    return [visionModel(item.repository, item.revision, item.gguf, item.projector, item.bytes)];
  });
}

function ggufOptions(repository: string, revision: string, files: HubFile[], requested?: string): GGUFModel[] {
  const byName = new Map(files.flatMap((file) => typeof file.rfilename === 'string' ? [[file.rfilename, file] as const] : []));
  const selectedSplit = requested?.match(splitFile)?.[1];
  const directory = modelDirectory(repository, revision);
  return [...byName].flatMap(([name, file]) => {
    if (!ggufExtension.test(name) || !artifactUrl(name, directory) || /(?:^|[/._-])(?:mmproj|projector|adapter|lora|draft)(?:[/._-]|$)/i.test(name)) return [];
    const split = name.match(splitFile);
    if (requested && name !== requested && (!selectedSplit || split?.[1] !== selectedSplit)) return [];
    if (split && (split[2] !== '00001' || Number(split[3]) > byName.size)) return [];
    let bytes = sizeOf(file);
    if (split) {
      for (let index = 2; index <= Number(split[3]); index++) {
        const peer = byName.get(`${split[1]}-${String(index).padStart(5, '0')}-of-${split[3]}.gguf`);
        if (!peer) return [];
        bytes += sizeOf(peer);
      }
    }
    return [{ id: `hf:${repository}@${revision}/${name}`, repository, revision, contextSize: 4096, bytes, gguf: name }];
  }).sort((a, b) => Number(/q4_k_m/i.test(b.gguf)) - Number(/q4_k_m/i.test(a.gguf)) || (a.bytes || Infinity) - (b.bytes || Infinity));
}

// The bundled chat model. When the manifest lists an MLC package, WebLLM runs it on WebGPU and
// other devices use the GGUF build of the same weights through wllama. Without one, every
// device uses the GGUF build (offloaded to WebGPU when available).
type Artifacts = { name: string; family: string; contextSize: number; webllm?: { repository: string; revision: string; library: string; bytes: number }; gguf: { repository: string; revision: string; file: string; bytes: number } };
const artifacts: Artifacts = defaultArtifacts;
const mlc = artifacts.webllm;
export const defaultModel = {
  name: artifacts.name,
  family: artifacts.family,
  contextSize: artifacts.contextSize,
  webllm: mlc && { ...mlc, id: `default:${mlc.repository}@${mlc.revision}`, url: modelDirectory(mlc.repository, mlc.revision) },
};
const { gguf: defaultGGUF } = artifacts;
export const builtInGGUF: GGUFModel = {
  id: `hf:${defaultGGUF.repository}@${defaultGGUF.revision}/${defaultGGUF.file}`,
  repository: defaultGGUF.repository, revision: defaultGGUF.revision, gguf: defaultGGUF.file,
  bytes: defaultGGUF.bytes, contextSize: Math.min(artifacts.contextSize, mlc ? 4096 : artifacts.contextSize),
};

/** Models that use the Qwen ChatML template with <think> blocks. */
export function usesQwenReasoning(model: ChatModel) {
  if (typeof model === 'string') return /^qwen3/.test(defaultModel.family);
  if ('record' in model) return /qwen3/i.test(model.record.model_lib) || /qwen3/i.test(model.repository);
  return /qwen3/i.test(model.repository) || /qwen3/i.test(model.gguf);
}

async function hubFiles(repository: string, ref: string, request: RequestInit) {
  const response = await fetch(`${hub}/api/models/${repository}/revision/${encodeURIComponent(ref)}?blobs=true`, request);
  if (!response.ok) throw new Error('This Hugging Face repository could not be read. Check that it is public.');
  const data = await response.json();
  if (!revisionId.test(String(data?.sha)) || !Array.isArray(data.siblings)) throw new Error('Hugging Face returned incomplete model details.');
  const files: HubFile[] = data.siblings.filter((file: unknown) => file && typeof file === 'object');
  const sourceTag = Array.isArray(data.tags) ? data.tags.find((tag: unknown) => typeof tag === 'string' && tag.startsWith('base_model:quantized:')) : undefined;
  const source = typeof sourceTag === 'string' ? sourceTag.slice('base_model:quantized:'.length) : '';
  return { revision: String(data.sha), files, task: data.pipeline_tag, base: repoName.test(source) ? source : undefined };
}

export async function inspectVisionModel(weightsUrl: string, projectorUrl: string, signal: AbortSignal) {
  const weights = locationFor(weightsUrl);
  const projector = locationFor(projectorUrl);
  if (!weights.file || !projector.file || weights.repository !== projector.repository || weights.ref !== projector.ref) {
    throw new Error('Choose a model file and its matching projector from the same Hugging Face repository and revision.');
  }
  const { revision, files } = await hubFiles(weights.repository, weights.ref, { signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
  const weightFile = files.find(({ rfilename }) => rfilename === weights.file);
  const projectorEntry = files.find(({ rfilename }) => rfilename === projector.file);
  const [model] = restoreVisionModels([{ repository: weights.repository, revision, gguf: weights.file, projector: projector.file,
    bytes: weightFile && projectorEntry ? sizeOf(weightFile) + sizeOf(projectorEntry) : 0 }]);
  if (!model || !weightFile || !sizeOf(weightFile) || !projectorEntry || !sizeOf(projectorEntry)) {
    throw new Error('Choose a single GGUF vision model and its matching mmproj GGUF file.');
  }
  return model;
}

async function linkedGGUF(repository: string, request: RequestInit) {
  const tag = `base_model:quantized:${repository}`;
  const filters = new URLSearchParams();
  filters.append('filter', 'gguf');
  filters.append('filter', tag);
  filters.set('limit', '4');
  const response = await fetch(`${hub}/api/models?${filters}`, request).catch(() => undefined);
  if (!response?.ok) return [];
  const matches = await response.json().catch(() => undefined);
  if (!Array.isArray(matches)) return [];
  const repositories = new Set<string>(matches.slice(0, 4).flatMap((entry) => {
    const { id, tags } = entry ?? {};
    return typeof id === 'string' && repoName.test(id) && id !== repository && Array.isArray(tags) && tags.includes(tag) ? [id] : [];
  }));
  const candidates = await Promise.all([...repositories].map(async (id) => {
    const info = await hubFiles(id, 'main', request).catch(() => undefined);
    return info ? ggufOptions(id, info.revision, info.files) : [];
  }));
  return candidates.flat();
}

export async function inspectHuggingFace(input: string, signal: AbortSignal, canUseWebLLM?: (model: WebLLMModel) => Promise<boolean>): Promise<ImportedModel[]> {
  const { repository, ref, file } = locationFor(input);
  const request = { signal, credentials: 'omit', referrerPolicy: 'no-referrer' } as const;
  const { revision, files, task, base } = await hubFiles(repository, ref, request);
  if (['feature-extraction', 'sentence-similarity'].includes(task)) throw new Error('Choose a model that can generate chat responses.');
  const localGGUF = ggufOptions(repository, revision, files, file && ggufExtension.test(file) ? file : undefined);
  if (file && ggufExtension.test(file)) {
    if (!localGGUF.length) throw new Error('This link does not identify a complete GGUF chat model. Choose the model weights or the first shard.');
    return localGGUF;
  }
  const webllm = await webLLMOption(repository, revision, files, request).catch((error) => {
    signal.throwIfAborted();
    return error instanceof Error ? error : new Error('The WebLLM package could not be read.');
  });
  const usable = webllm && !(webllm instanceof Error);
  const needsAlternatives = !localGGUF.length && ref === 'main' &&
    (!usable || webllm.source || (canUseWebLLM && !await canUseWebLLM(webllm)));
  const gguf = needsAlternatives ? await linkedGGUF(base ?? repository, request) : localGGUF;
  signal.throwIfAborted();
  if (usable) return webllm.source ? [...gguf, webllm] : [webllm, ...gguf];
  if (gguf.length) return gguf;
  if (webllm instanceof Error) throw webllm;
  throw new Error('Browza found no browser-ready model for this link. Try a WebLLM package or a GGUF build of the checkpoint.');
}

async function webLLMOption(repository: string, revision: string, files: HubFile[], request: RequestInit): Promise<WebLLMModel | undefined> {
  const directory = modelDirectory(repository, revision);
  const id = `hf:${repository}@${revision}`;
  if (!files.some((file) => file.rfilename === 'mlc-chat-config.json') ||
      !files.some((file) => file.rfilename === 'tensor-cache.json')) {
    const sourceFiles = files.filter(({ rfilename }) => safeTensorName.test(rfilename ?? ''));
    const sourceBytes = sourceFiles.reduce((sum, file) => sum + sizeOf(file), 0);
    if (sourceBytes > 0 && sourceBytes < 4_000_000_000 && files.some(({ rfilename }) => rfilename === 'config.json') &&
        files.some(({ rfilename }) => rfilename === 'tokenizer.json')) {
      const response = await fetch(new URL('config.json', directory), request);
      if (response.ok && supportedQwen(await response.json())) {
        const { prebuiltAppConfig } = await import('@mlc-ai/web-llm');
        const base = prebuiltAppConfig.model_list.find(({ model_id }) => model_id === qwenFP32[0]);
        if (base && typeof navigator.storage?.getDirectory === 'function') return {
          id, repository, revision, bytes: 475_000_000, contextSize: 8192,
          source: { files: sourceFiles.map(({ rfilename }) => rfilename!), bytes: sourceBytes },
          record: { model_id: id, model: convertedDirectory(repository, revision), model_lib: base.model_lib, vram_required_MB: base.vram_required_MB },
        };
      }
    }
    if (files.some(({ rfilename }) => rfilename === 'ndarray-cache.json')) {
      throw new Error('This package uses an older MLC weight index. Use a current WebLLM package with tensor-cache.json.');
    }
    return;
  }
  const { prebuiltAppConfig } = await import('@mlc-ai/web-llm');
  const known = prebuiltAppConfig.model_list.find(({ model }) => model.replace(/\/$/, '') === `${hub}/${repository}`);
  const libraries = files.filter((file) => typeof file.rfilename === 'string' && file.rfilename.endsWith('.wasm'));
  const library = libraries.find((file) => file.rfilename === 'model-lib.wasm') ?? (libraries.length === 1 ? libraries[0] : undefined);
  const modelLib = (library?.rfilename && artifactUrl(library.rfilename, directory)) ?? known?.model_lib;
  if (!modelLib) throw new Error('This package needs a WebLLM model library. Include model-lib.wasm in the converted Hugging Face repository.');
  const configResponse = await fetch(new URL('mlc-chat-config.json', directory), request);
  if (!configResponse.ok) throw new Error('The WebLLM model config could not be read.');
  const config = await configResponse.json();
  if (config?.model_task && config.model_task !== 'chat') throw new Error('Choose a chat model for Browza.');
  const maxContext = Number(config?.context_window_size);
  const contextSize = Number.isSafeInteger(maxContext) && maxContext > 0 ? Math.min(maxContext, 8192) : 4096;
  const shardBytes = files.filter(({ rfilename }) => typeof rfilename === 'string' && rfilename.endsWith('.bin'))
    .reduce((sum, file) => sum + (Number.isSafeInteger(file.size) && Number(file.size) > 0 ? Number(file.size) : 0), 0);
  const required_features = known?.required_features ?? (/f16/.test(String(config?.quantization)) ? ['shader-f16'] : undefined);
  const model_manifest = files.some(({ rfilename }) => rfilename === 'mlc-model-manifest.json') ? 'mlc-model-manifest.json' : undefined;
  return {
    id, repository, revision, bytes: shardBytes, contextSize,
    record: { model_id: id, model: directory, model_lib: modelLib, model_manifest, required_features, vram_required_MB: known?.vram_required_MB },
  };
}

export function restoreImportedModels(value: unknown): ImportedModel[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item: ImportedModel | null): ImportedModel[] => {
    if (!item || !repoName.test(item.repository) || !revisionId.test(item.revision) ||
      !Number.isSafeInteger(item.bytes) || item.bytes < 0 ||
      !Number.isSafeInteger(item.contextSize) || item.contextSize < 1 || item.contextSize > 8192) return [];
    const id = `hf:${item.repository}@${item.revision}`;
    if ('gguf' in item) return typeof item.gguf === 'string' && ggufExtension.test(item.gguf) &&
      item.id === `${id}/${item.gguf}` && ggufUrl(item) ? [item] : [];
    if (item.id !== id || item.record?.model_id !== item.id ||
        item.record.model !== (item.source ? convertedDirectory(item.repository, item.revision) : modelDirectory(item.repository, item.revision))) return [];
    const library = typeof item.record.model_lib === 'string' ? item.record.model_lib : '';
    if (item.record.model_manifest && item.record.model_manifest !== 'mlc-model-manifest.json') return [];
    if (item.source && (!Number.isSafeInteger(item.source.bytes) || item.source.bytes <= 0 || item.source.bytes >= 4_000_000_000 ||
        !Array.isArray(item.source.files) || !item.source.files.length || !item.source.files.every((name) => typeof name === 'string' && safeTensorName.test(name)))) return [];
    if (!(library.startsWith(item.record.model) || library.startsWith('https://raw.githubusercontent.com/mlc-ai/binary-mlc-llm-libs/')) ||
        !library.endsWith('.wasm')) return [];
    return [item];
  });
}

import { modelDirectory, qwenConversionReference, type WebLLMModel } from '../model-library';

type Tensor = { file: File; offset: number; shape: number[]; dtype: 'F32' | 'F16' | 'BF16' };
type Parameter = { name: string; shape: number[]; dtype: string; format: string; nbytes: number; byteOffset: number };
type Shard = { dataPath: string; format: string; nbytes: number; records: Parameter[] };
const area = (shape: number[]) => shape.reduce((size, dimension) => size * dimension, 1);
const report = (progress: number) => self.postMessage({ progress });
const bits = new Uint32Array(1);
const floats = new Float32Array(bits.buffer);

async function download(url: string | URL) {
  const response = await fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer' });
  if (!response.ok) throw new Error('The source checkpoint could not be downloaded. Check the Hugging Face URL and connection.');
  return response;
}

async function readTensors(file: File, tensors: Map<string, Tensor>) {
  const size = Number(new DataView(await file.slice(0, 8).arrayBuffer()).getBigUint64(0, true));
  if (!Number.isSafeInteger(size) || size < 2 || size > Math.min(file.size - 8, 8_000_000)) throw new Error('Invalid SafeTensors header.');
  const entries = JSON.parse(await file.slice(8, 8 + size).text());
  for (const [name, data] of Object.entries(entries)) {
    if (name === '__metadata__') continue;
    const { dtype, shape, data_offsets } = data as { dtype: string; shape: number[]; data_offsets: [number, number] };
    if (dtype !== 'F32' && dtype !== 'F16' && dtype !== 'BF16') continue;
    const [start, end] = data_offsets;
    const width = dtype === 'F32' ? 4 : 2;
    if (!Array.isArray(shape) || !shape.every((value) => Number.isSafeInteger(value) && value > 0) ||
        ![start, end].every(Number.isSafeInteger) || start < 0 || end - start !== width * area(shape) || 8 + size + end > file.size) {
      throw new Error('Invalid tensor dimensions in the source checkpoint.');
    }
    if (tensors.has(name)) throw new Error('Duplicate tensor in the source checkpoint.');
    tensors.set(name, { file, offset: 8 + size + start, shape, dtype });
  }
}

function toSourceNames(name: string) {
  if (name.endsWith('.self_attn.c_attn.weight')) return ['q', 'k', 'v'].map((key) => name.replace('c_attn', `${key}_proj`));
  if (name.endsWith('.mlp.gate_up_proj.weight')) return ['gate', 'up'].map((key) => name.replace('gate_up_proj', `${key}_proj`));
  return [name.replace(/\.conv1d_weight$/, '.conv1d.weight')];
}

async function values(tensor: Tensor, start: number, length: number) {
  const width = tensor.dtype === 'F32' ? 4 : 2;
  const source = await tensor.file.slice(tensor.offset + start * width, tensor.offset + (start + length) * width).arrayBuffer();
  if (tensor.dtype === 'F32') return new Float32Array(source);
  if (tensor.dtype === 'F16') return Float32Array.from(new Float16Array(source));
  const packed = new Uint16Array(source);
  const expanded = new Uint32Array(packed.length);
  for (let index = 0; index < packed.length; index++) expanded[index] = packed[index] << 16;
  return new Float32Array(expanded.buffer);
}

function bf16(number: number) {
  floats[0] = number;
  return (bits[0] + 0x7fff + ((bits[0] >>> 16) & 1)) >>> 16;
}

function writeGroup(source: Float32Array, start: number, weights: Uint32Array | undefined, scales: Uint16Array | undefined, group: number) {
  let maximum = 0;
  for (let offset = 0; offset < 32; offset++) maximum = Math.max(maximum, Math.abs(source[start + offset]));
  const scale = Math.fround(maximum / 7);
  if (scales) scales[group] = bf16(scale);
  if (!weights) return;
  for (let word = 0; word < 4; word++) {
    let packed = 0;
    for (let nibble = 0; nibble < 8; nibble++) {
      const value = scale ? Math.fround(Math.fround(source[start + word * 8 + nibble] / scale) + 7) : 7;
      const integer = Math.floor(value);
      const rounded = value - integer === 0.5 ? integer + (integer & 1) : Math.round(value);
      packed |= Math.min(14, Math.max(0, rounded)) << (nibble * 4);
    }
    weights[group * 4 + word] = packed;
  }
}

async function writeParameter(parameter: Parameter, destination: ArrayBuffer, tensors: Map<string, Tensor>) {
  const { name, shape, byteOffset } = parameter;
  const quantized = /\.q_(?:weight|scale)$/.test(name);
  const weight = name.endsWith('.q_weight');
  const sourceName = quantized ? name.replace(/\.q_(?:weight|scale)$/, '.weight') : name;
  const sources = toSourceNames(sourceName).map((key) => tensors.get(key.replace(/^model\./, 'model.language_model.')) ?? tensors.get(key));
  if (sources.some((tensor) => !tensor)) throw new Error(`The checkpoint is missing ${sourceName}.`);
  const matched = sources as Tensor[];
  if (!quantized) {
    if (matched.length !== 1 || matched[0].shape.join() !== shape.join() || parameter.dtype !== 'float32' || parameter.nbytes !== area(shape) * 2) {
      throw new Error(`Unexpected tensor format for ${sourceName}.`);
    }
    const offset = name === 'model.norm.weight' || /\.(?:input_layernorm|post_attention_layernorm|q_norm|k_norm)\.weight$/.test(name);
    const source = await values(matched[0], 0, area(shape));
    const encoded = new Uint16Array(destination, byteOffset, source.length);
    for (let index = 0; index < source.length; index++) encoded[index] = bf16(source[index] + Number(offset));
    return;
  }
  const columns = shape[1] * (weight ? 8 : 32);
  if (shape.length !== 2 || !columns || columns % 32 || matched.some(({ shape }) => shape.length !== 2 || shape[1] !== columns) ||
      matched.reduce((rows, { shape }) => rows + shape[0], 0) !== shape[0] || parameter.nbytes !== area(shape) * (weight ? 4 : 2)) {
    throw new Error(`Unexpected weight dimensions for ${sourceName}.`);
  }
  const weights = weight ? new Uint32Array(destination, byteOffset, area(shape)) : undefined;
  const scales = !weight ? new Uint16Array(destination, byteOffset, area(shape)) : undefined;
  let group = 0;
  for (const tensor of matched) {
    const count = area(tensor.shape);
    for (let start = 0; start < count; start += 1_048_576) {
      const source = await values(tensor, start, Math.min(1_048_576, count - start));
      for (let index = 0; index < source.length; index += 32) writeGroup(source, index, weights, scales, group++);
    }
  }
}

async function convert(model: WebLLMModel) {
  const source = model.source!;
  const sourceUrl = modelDirectory(model.repository, model.revision);
  const local = model.record.model;
  const temporary = await navigator.storage.getDirectory();
  const folderName = `qwen-conversion-${model.revision}`;
  await temporary.removeEntry(folderName, { recursive: true }).catch(() => undefined);
  const folder = await temporary.getDirectoryHandle(folderName, { create: true });
  const weights = await caches.open('webllm/model');
  const configs = await caches.open('webllm/config');
  const created: Array<[Cache, URL]> = [];
  async function cache(target: Cache, name: string, response: Response) {
    const url = new URL(name, local);
    created.push([target, url]);
    await target.put(url, response);
  }
  try {
    const [config, index, tokenizer] = await Promise.all([
      download(new URL('mlc-chat-config.json', qwenConversionReference)).then((response) => response.json()),
      download(new URL('tensor-cache.json', qwenConversionReference)).then((response) => response.json()),
      download(new URL('tokenizer.json', sourceUrl)).then((response) => response.json()),
    ]);
    const specials = new Map<string, number>(tokenizer.added_tokens.map(({ content, id }: { content: string; id: number }) => [content, id]));
    const stops = ['<|endoftext|>', '<|im_end|>'].map((token) => specials.get(token));
    if (stops.some((id) => !Number.isSafeInteger(id))) throw new Error('This checkpoint has an incompatible Qwen tokenizer.');
    config.conv_template.stop_token_ids = stops;
    config.tokenizer_files = ['tokenizer.json'];
    config.active_vocab_size = Object.values<number>(tokenizer.model.vocab).reduce((end, id) => Math.max(end, id + 1), 0);
    for (const id of specials.values()) config.active_vocab_size = Math.max(config.active_vocab_size, id + 1);
    const tensors = new Map<string, Tensor>();
    let received = 0;
    for (const name of source.files) {
      const response = await download(new URL(name, sourceUrl));
      if (!response.body) throw new Error('The browser could not stream the source checkpoint.');
      const handle = await folder.getFileHandle(name, { create: true });
      const writer = await handle.createWritable();
      let previous = 0;
      await response.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
          received += chunk.byteLength;
          if (received > source.bytes) throw new Error('The source checkpoint exceeded its reported download size.');
          if (received - previous >= 8_000_000) { previous = received; report(0.72 * received / source.bytes); }
          controller.enqueue(chunk);
        },
      })).pipeTo(writer);
      await readTensors(await handle.getFile(), tensors);
    }
    const shards: Shard[] = index.records;
    const count = shards.reduce((sum, shard) => sum + shard.records.length, 0);
    let completed = 0;
    for (const shard of shards) {
      const output = new ArrayBuffer(shard.nbytes);
      for (const parameter of shard.records) {
        await writeParameter(parameter, output, tensors);
        report(0.72 + 0.26 * ++completed / count);
      }
      await cache(weights, shard.dataPath, new Response(output));
    }
    // Hashes from the reference describe different weights.
    const manifest = { metadata: index.metadata, records: shards.map(({ dataPath, format, nbytes, records }) => ({ dataPath, format, nbytes, records })) };
    await cache(weights, 'tokenizer.json', Response.json(tokenizer));
    await cache(configs, 'mlc-chat-config.json', Response.json(config));
    await cache(weights, 'tensor-cache.json', Response.json(manifest));
    report(1);
  } catch (error) {
    await Promise.allSettled(created.map(([cache, url]) => cache.delete(url)));
    throw error;
  } finally {
    await temporary.removeEntry(folderName, { recursive: true }).catch(() => undefined);
  }
}

self.addEventListener('message', (event: MessageEvent<WebLLMModel>) => {
  void convert(event.data).then(() => self.postMessage({ done: true }), (error: unknown) => {
    const message = error instanceof Error ? error.message : 'Browser model conversion failed.';
    self.postMessage({ error: /quota/i.test(message) ? 'This browser ran out of space during conversion. Use a regular browser window with more free storage, or import a preconverted package.' : message });
  });
}, { once: true });

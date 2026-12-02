import { WebWorkerMLCEngineHandler } from '@mlc-ai/web-llm';

const handler = new WebWorkerMLCEngineHandler();
self.addEventListener('message', (event: MessageEvent) => handler.onmessage(event));
const gpu = (navigator as Navigator & { gpu?: { requestAdapter: () => Promise<unknown> } }).gpu;
void (gpu?.requestAdapter() ?? Promise.resolve(null)).then(
  (adapter) => self.postMessage({ webgpu: Boolean(adapter) }),
  () => self.postMessage({ webgpu: false }),
);

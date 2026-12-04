# Architecture

Browza is a static web app. There is no Browza server: the page, the models, and every chat live in the browser. The only network traffic after install is the optional web search in Online mode.

```
App.tsx (UI)
   │
useBrowza.ts (app state and the send flow)
   ├── inference.ts ─────── wllama-backend.ts   GGUF chat and image models (llama.cpp in WebAssembly, WebGPU when available)
   │                    ├── webllm-worker.ts     imported WebLLM (MLC) chat models
   │                    └── qwen-convert-worker.ts  converts raw Qwen SafeTensors to a runnable model in the browser
   ├── calculation-tool.ts → calculator.ts      exact arithmetic and CSV totals
   ├── web-search.ts                            Mwmbl search, relevance filtering, citations
   ├── attachments.ts, pdf-text.ts, image-text.ts   reading files, PDFs, and text in images (OCR)
   └── db.ts, history-recovery.ts, backup.ts    chats and settings in IndexedDB, a recovery copy, export and import
```

## Sending a message

1. **Calculation.** If the message is arithmetic or asks for a CSV total, `calculation-tool.ts` asks the model for a formula or a CSV plan (grammar-constrained JSON), never the answer. `calculator.ts` evaluates it with exact decimals.
2. **Search.** In Online mode, `searchIntent` decides whether the question needs current or public facts. The query is stripped of filler words, sent to Mwmbl, and results that don't cover the question are dropped. Only sources the answer cites are kept.
3. **Images.** When the image model is installed and turned on, the image goes to the image model. Otherwise Browza uses the text read from the image.
4. **Generation.** The chat model streams the reply. In Thinking mode it first reasons for up to 384 tokens. `answer-stream.ts` hides that reasoning from the visible answer.

## Models

- **Default chat model:** Qwen3-0.6B (Q4_K_M GGUF), shared by Instant and Thinking. Pinned in `src/inference/default-model.json`.
- **Default image model:** SmolVLM-256M with its vision projector. Pinned in `src/inference/vision-models.json`. It installs separately and can be turned off.
- **Imports:** `model-library.ts` inspects a Hugging Face repository and picks a build the browser can run.
- Only one model is loaded at a time. The image model is released before the chat model loads again.

## Storage and offline

- **Models:** browser site storage (Cache Storage and the origin private file system).
- **Chats and settings:** IndexedDB through Dexie (`db.ts`). `history-recovery.ts` keeps a second copy in Local Storage and Cache Storage, so chats survive if IndexedDB is lost.
- **App shell:** `vite.config.ts` generates `sw.js` at build time from `scripts/service-worker.js`, listing every built file. The service worker caches them, so the app opens with no connection.
- **Headers:** `vercel.json` sets cross-origin isolation (needed for WebAssembly threads), a content security policy, and caching rules. `vite preview` uses the same headers.

## Tests

- `tests/unit/` holds fast unit tests that need no model or browser. They run in CI with `npm test`.
- Model-backed browser tests and benchmarks run locally with Playwright and are not committed.

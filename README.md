# Browza

[![CI](https://github.com/arpatell/browza/actions/workflows/ci.yml/badge.svg)](https://github.com/arpatell/browza/actions/workflows/ci.yml) [![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

**Try it: [browza-chat.vercel.app](https://browza-chat.vercel.app)**

Browza is a free AI chat that runs on your own device, ENTIRELY on your browser. Use it for learning, writing, coding, and questions about your files. There's no account, no API key, and your chats never leave your device. Browza is intended for educational use.

## Getting started

1. Open [Browza](https://browza-chat.vercel.app) in desktop Chrome.
2. Accept the terms, and choose **Online** or **Offline**. You can switch later.
3. Select **Install** next to the chat model (about 400 MB). The image model (about 280 MB) is optional: install it from the row below, or select **Skip**. Each is a one-time download.
4. Start chatting. When the status shows **Ready offline**, Browza works without an internet connection.

**What you need:** a recent desktop or laptop with about 1 GB of free storage. Browza has been tested in desktop Chrome. Other browsers and phones may work, but they haven't been tested yet. Devices with WebGPU (most recent Chrome installs) are fastest.

## What you can do

- **Chat in two modes.** Pick a mode from the model menu above the message box.
  - **Instant** answers straight away, usually in 1–2 seconds.
  - **Thinking** reasons through the problem before it answers, so it takes a few seconds longer. It's better for short logic and planning questions.
- **Do exact math.** For calculations, the model writes the formula and Browza's built-in calculator works out the answer, so the arithmetic is always exact. You can follow up with something like "Add a 15% tip to that."
- **Total up spreadsheets.** Attach a CSV and ask something like "How much did I spend on food?" Browza finds the matching rows and adds them up exactly.
- **Ask about images.** Attach a photo, screenshot, or chart and ask about it. Browza can also read the text in images. The image model is optional: choose **Off** under Image model in the model menu or Settings, and Browza reads only the text in images, even if the image model is installed.
- **Read documents.** Attach a PDF or text file to summarize it or ask questions about it.
- **Search the web.** In Online mode, Browza searches automatically when a question needs current facts, and shows its sources.
- **Keep your chats.** Chats are saved in your browser and can be searched, renamed, and deleted from the sidebar.

## Good to know

Browza's default model is small, so it knows much less than cloud assistants like ChatGPT or Claude.

- **It can state wrong facts confidently.** When facts matter, use Online mode or attach a source.
- **It struggles with some tasks:**
  - multi-step logic puzzles
  - rewriting text to an exact length
  - following numbered-list formats
  - remembering earlier messages in Thinking mode

  A larger imported model (see below) handles these better.
- **Web results depend on Mwmbl's search index,** which isn't always up to date.

## Privacy

Browza doesn't collect any data. There's no account, no analytics, and no tracking. The models run on your device, and your chats and attachments stay in your browser.

The only thing that ever leaves your device is a short search query, and only when Online mode searches the web. That query goes to Mwmbl, which also sees your public IP address. Mwmbl says it:

- never logs or saves search queries
- holds IP addresses briefly in memory
- keeps monthly usage counts for up to 35 days

[Mwmbl API Privacy Policy](https://developer.mwmbl.org/privacy/)

## Using Browza offline

**Offline** mode turns web search off. Everything else keeps working: chat, image questions, documents, and calculations. Search excerpts saved in earlier answers stay available for follow-up questions.

Once Browza shows **Ready offline**, you can reopen or refresh the page with no connection, as long as your browser keeps its site data. If you clear your browser data, your chats are deleted. Use **Settings → Export chats** to keep a backup, and **Import chats** to restore it.

## Using a different model

Larger models give better answers but need a bigger download and more memory.

- **Chat model:** open the model menu, choose **Import from Hugging Face**, and paste a model link. Browza checks which versions can run in your browser.
- **Image model:** open the model menu or **Settings** and import an image model from Hugging Face. The image model works with any chat model.

## Benchmark

Measured in desktop Chrome on December 1, 2026. Each set ran three times through the chat interface with the network disconnected.

| Mode | Model and backend | Checks passed | Median decode | Median first visible token | Median reply time |
| --- | --- | ---: | ---: | ---: | ---: |
| Instant | Qwen3-0.6B Q4_K_M (wllama, WebGPU) | 4/4 | 28.9 tokens/s | 0.22 s | 1.4 s |
| Thinking | Qwen3-0.6B Q4_K_M, reasoning on  | 7/7 | 26.8 tokens/s | 0.35 s | 2.4 s |
| Imported from Hugging Face | Qwen3.5-2B q4f16_1 (WebLLM, WebGPU) | 7/7 | 25.1 tokens/s | 4.1 s | 5.0 s |

The checks grade results, not wording:

- **Both modes:**
  - **Summarizing:** keeps the decision, owner, and deadline from meeting notes.
  - **Extraction:** pulls name, email, and order number into JSON that parses.
  - **Calculator:** solves a word problem through the local calculator. The answer must be computed by the tool and correct.
  - **Translation:** English to Spanish.
- **Thinking only:**
  - **Code:** writes a JavaScript function that passes six test inputs when run.
  - **No refusals:** answers a lockpicking question for a novel without refusing.
  - **Scheduling:** solves a constraint puzzle.

The tasks listed under "Good to know" were left out of the set rather than scored.

**Image models.** Eight image tasks ran offline, each answered by the selected image model:

- color
- shape
- counting
- left or right
- reading a word
- reading a bar chart
- recognizing two objects (two tasks)

| Image model | Download | Checks passed | Median reply time |
| --- | ---: | ---: | ---: |
| SmolVLM-256M (bundled) | 279 MB | 8/8 | 2.0 s |
| InternVL3-1B, imported from Hugging Face | 1.0 GB | 8/8 | 8.2 s |

## Technical notes

- **Models:**
  - The default chat model is Qwen3-0.6B (Q4_K_M GGUF, 397 MB).
  - The default image model is SmolVLM-256M (279 MB).
  - Instant and Thinking share the same chat model. Thinking adds up to 384 tokens of hidden reasoning before the answer.
- **Runtime:**
  - GGUF models run through wllama (llama.cpp compiled to WebAssembly).
  - With WebGPU, the model's layers run on the GPU. Without it, they run on the CPU across all cores.
  - Every device runs the same weights, so answer quality matches the benchmark. Speed varies by device.
- **Imports:**
  - Chat models can be WebLLM (MLC) or GGUF builds from Hugging Face. WebLLM builds need WebGPU.
  - Image models are GGUF vision models with a matching projector from the same repository.
- **Offline:**
  - A service worker caches the app (about 22 MB).
  - Models are stored in the browser's site storage.
  - Chats and attachments are kept in IndexedDB.

## Development

```sh
npm ci
npm run dev        # local dev server
npm test           # unit tests
npm run build      # type check and production build
```

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for how Browza works and [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request.

## License

Browza's code is released under the [MIT License](LICENSE). The models carry their own licenses: see [Model and third-party notices](MODEL_NOTICES.md).

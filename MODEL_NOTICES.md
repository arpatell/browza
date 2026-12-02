# Browza model notices

## Chat model

**Instant** and **Thinking** share one model: Qwen3-0.6B-abliterated by Maxime Labonne (mlabonne), a version of Alibaba Cloud's Qwen3-0.6B with its refusal direction removed through abliteration. Browza downloads the pinned Q4_K_M GGUF conversion published by the same author and runs it with wllama (llama.cpp compiled to WebAssembly). When the browser offers WebGPU, wllama offloads the model's layers to the GPU. Every device uses this same file. Both the weights and the conversion are released under the Apache License 2.0.

- [Pinned GGUF weights](https://huggingface.co/mlabonne/Qwen3-0.6B-abliterated-GGUF/tree/92351f431cfdd36f71149aaf072a6490a68e144e) · [Abliterated model card](https://huggingface.co/mlabonne/Qwen3-0.6B-abliterated/tree/41f8d678c35975a24212ba092993ac034e2fccdc)
- **Original model.** Copyright 2025 Alibaba Cloud. [Qwen3-0.6B and its license](https://huggingface.co/Qwen/Qwen3-0.6B)

Imported chat models carry their publishers' licenses.

## Image analysis

Hugging Face trained SmolVLM-256M-Instruct, and ggml-org published this Q8_0 conversion and its vision projector, under the Apache License 2.0. [Pinned artifacts](https://huggingface.co/ggml-org/SmolVLM-256M-Instruct-GGUF/tree/b9e4379657e1450d04d02eec8e345667265b0a00) · [Original model card](https://huggingface.co/HuggingFaceTB/SmolVLM-256M-Instruct)

## Web search

Mwmbl provides web search results under CC BY-NC-SA 4.0. Browza may shorten excerpts and links to the original pages. The rights of the original content owners still apply. [Mwmbl API terms](https://developer.mwmbl.org/terms/) · [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/)

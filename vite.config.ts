/// <reference types="vitest/config" />
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig, type Plugin } from 'vite';

const deployment = JSON.parse(readFileSync(new URL('./vercel.json', import.meta.url), 'utf8'));
const securityHeaders: Record<string, string> = Object.fromEntries(
  deployment.headers[0].headers.map(({ key, value }: { key: string; value: string }) => [key, value]),
);
const ocrLanguage = 'assets/ocr/eng.traineddata.gz';
const ocrLanguageSource = new URL('./node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz', import.meta.url);

function offlineBuild(): Plugin {
  return {
    name: 'browza-offline-shell',
    apply: 'build',
    generateBundle: {
      order: 'post',
      handler(_options, output) {
        const language = readFileSync(ocrLanguageSource);
        this.emitFile({ type: 'asset', fileName: ocrLanguage, source: language });
        const licenses = licenseTexts();
        const licensePath = 'third-party-licenses.txt';
        this.emitFile({ type: 'asset', fileName: licensePath, source: licenses });
        const files = Object.keys(output).filter((file) => file === 'index.html' || file.startsWith('assets/')).sort();
        const optional = files.filter((file) => /^assets\/wllama-.*\.wasm$/.test(file));
        const shell = files.filter((file) => !optional.includes(file));
        const publicFiles = ['manifest.webmanifest', 'browza-32.png', 'browza-192.png', 'browza-512.png'];
        const digest = createHash('sha256');
        const worker = readFileSync(new URL('./scripts/service-worker.js', import.meta.url), 'utf8');
        digest.update(worker).update(licenses).update(language);
        for (const file of publicFiles) digest.update(readFileSync(resolve('public', file)));
        for (const file of files) {
          const asset = output[file];
          digest.update(file).update(asset.type === 'asset' ? asset.source : asset.code);
        }
        this.emitFile({
          type: 'asset', fileName: 'sw.js',
          source: `const CACHE = 'browza-shell-${digest.digest('hex').slice(0, 16)}';\nconst FILES = ${JSON.stringify([...new Set([...shell, ocrLanguage, ...publicFiles, licensePath])].map((path) => `/${path}`))};\nconst OPTIONAL = ${JSON.stringify(optional.map((path) => `/${path}`))};\n${worker}`,
        });
      },
    },
  };
}

function licenseTexts() {
  const lock = JSON.parse(readFileSync('package-lock.json', 'utf8')) as {
    packages: Record<string, { version: string; license?: string; dev?: boolean }>;
  };
  const modelNotice = readFileSync('MODEL_NOTICES.md', 'utf8');
  const apache = readFileSync('src/inference/apache-2.txt', 'utf8');
  const runtime = Object.entries(lock.packages).flatMap(([path, pkg]) => {
    if (!path || pkg.dev || !existsSync(path)) return [];
    const name = path.split('node_modules/').at(-1);
    const notices = readdirSync(path, { withFileTypes: true })
      .filter((file) => file.isFile() && /^(?:licen[cs]e|copying|notice|ofl)(?:\.|$)/i.test(file.name))
      .sort((a, b) => a.name.localeCompare(b.name));
    return [
      `${name} ${pkg.version} · ${pkg.license ?? 'See license text'}`,
      ...notices.map(({ name }) => readFileSync(resolve(path, name), 'utf8').trim()),
    ].join('\n\n');
  });
  return [modelNotice, apache, ...runtime].join('\n\n---\n\n');
}

export default defineConfig({
  plugins: [react(), tailwindcss(), {
    name: 'browza-dev-assets',
    configureServer(server) {
      server.middlewares.use(`/${ocrLanguage}`, (_req, res) => {
        res.setHeader('Content-Type', 'application/octet-stream');
        res.end(readFileSync(ocrLanguageSource));
      });
      server.middlewares.use('/third-party-licenses.txt', (_req, res) => {
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.end(licenseTexts());
      });
    },
  }, offlineBuild()],
  build: { target: 'es2023' },
  // Unit tests need no model or browser. Model-backed browser tests run separately with Playwright.
  test: { include: ['tests/unit/**/*.test.ts'], environment: 'node' },
  server: {
    host: '127.0.0.1',
    watch: process.env.BROWZA_BENCHMARK === '1' ? null : undefined,
    hmr: process.env.BROWZA_BENCHMARK === '1' ? false : undefined,
    headers: {
      'Cross-Origin-Opener-Policy': securityHeaders['Cross-Origin-Opener-Policy'],
      'Cross-Origin-Embedder-Policy': securityHeaders['Cross-Origin-Embedder-Policy'],
    },
  },
  preview: { host: '127.0.0.1', headers: securityHeaders },
});

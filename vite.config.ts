import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import type { Plugin } from 'vite';
import { demoGuard, finstateStorage } from './server/storage';

/** Versionsinfo bages ind ved build/start, så appen kan vise, præcis hvilken version der kører. */
function git(cmd: string): string {
  try {
    return execSync(`git ${cmd}`, { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
  } catch {
    return '';
  }
}

/**
 * Dansk sprogdata til OCR (tesseract.js) serveres af Finstate selv på /tessdata/ – i dev fra node_modules, i build
 * kopieret med ud. Så læses PDF'er som billeder helt lokalt, uden at noget hentes fra nettet.
 */
function tessdata(): Plugin {
  const file = createRequire(import.meta.url).resolve('@tesseract.js-data/dan/4.0.0_best_int/dan.traineddata.gz');
  return {
    name: 'finstate-tessdata',
    configureServer(server) {
      server.middlewares.use('/tessdata/dan.traineddata.gz', (_req, res) => {
        res.setHeader('Content-Type', 'application/octet-stream');
        res.end(readFileSync(file));
      });
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'tessdata/dan.traineddata.gz', source: readFileSync(file) });
    },
  };
}

/** Appens filer (aldrig data) gemmes på telefonen: siden hentes helst fra nettet, filer med hash i navnet fra gemmet. */
const serviceWorker = (shell: string[]) => `const NAME = 'finstate-${build.commit}-${Date.now()}';
self.addEventListener('install', (e) => e.waitUntil(caches.open(NAME).then((c) => c.addAll(${JSON.stringify(shell)})).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('finstate-') && k !== NAME).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || !u.href.startsWith(self.registration.scope)) return;
  const keep = (r) => { if (r.ok) { const copy = r.clone(); caches.open(NAME).then((c) => c.put(e.request.mode === 'navigate' ? './' : e.request, copy)); } return r; };
  if (e.request.mode === 'navigate') {
    const net = fetch(e.request).then(keep);
    const slow = new Promise((ok, no) => setTimeout(() => no(new Error('langsomt net')), 4000));
    e.respondWith(Promise.race([net, slow]).catch(() => caches.match('./').then((r) => r || net)));
  } else e.respondWith(caches.match(e.request).then((r) => r || fetch(e.request).then(keep)));
});
`;

/** Telefon-udgaven: må kun tale med Google (Drev og login) – og kan lægges på hjemmeskærmen. */
function phonePage(): Plugin {
  // Uden start_url: så husker hjemmeskærmen den adresse, man lagde den på fra (med koden fra QR'en).
  const manifest = { name: 'Finstate', short_name: 'Finstate', display: 'standalone', icons: [{ src: 'apple-touch-icon.png', sizes: '180x180', type: 'image/png' }] };
  return {
    name: 'finstate-phone',
    generateBundle(_o, bundle) {
      this.emitFile({ type: 'asset', fileName: 'manifest.webmanifest', source: JSON.stringify(manifest) });
      // Det, der skal til for at åbne uden net. Resten (PDF, OCR) gemmes, første gang det bruges.
      const shell = ['./', './apple-touch-icon.png', ...Object.values(bundle).filter((f) => (f.type === 'chunk' ? f.isEntry : /\.css$|latin-wght.*\.woff2$/.test(f.fileName))).map((f) => `./${f.fileName}`)];
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: serviceWorker(shell) });
    },
    transformIndexHtml: {
      order: 'post',
      handler: (html) => {
        const out = html
          .replace(/connect-src [^;]+;/, "connect-src 'self' https://oauth2.googleapis.com https://www.googleapis.com;")
          .replace("script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'", "script-src 'self' 'wasm-unsafe-eval'")
          .replace('initial-scale=1.0"', 'initial-scale=1.0, viewport-fit=cover"')
          .replace('<title>', '<link rel="manifest" href="./manifest.webmanifest" />\n    <meta name="referrer" content="no-referrer" />\n    <meta name="robots" content="noindex" />\n    <meta name="apple-mobile-web-app-capable" content="yes" />\n    <meta name="apple-mobile-web-app-title" content="Finstate" />\n    <title>');
        if (!out.includes('https://oauth2.googleapis.com')) throw new Error('CSP blev ikke sat for telefon-udgaven');
        return out;
      },
    },
  };
}

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string };
const build = {
  version: pkg.version,
  commit: git('rev-parse --short HEAD') || 'ukendt',
  commitDate: git('log -1 --format=%cI'),
  buildNo: Number(git('rev-list --count HEAD')) || 0,
  dirty: git('status --porcelain') !== '',
  builtAt: new Date().toISOString(),
};

// Fast port for både dev og preview: localStorage er bundet til origin (protokol+host+port),
// så en anden port ville se ud som en tom app.
// npm run demo (--mode demo): samme app på sin egen port med fiktive data i hukommelsen – rører aldrig datamappen.
export default defineConfig(({ mode }) => {
  const demo = mode === 'demo';
  const phone = mode === 'phone';
  const port = demo ? 5190 : 5173;
  return {
    // Data gemmes i en fil på computeren (se server/storage.ts) – ikke kun i browseren. I demo svarer serveren ikke på /api.
    plugins: phone ? [react(), tessdata(), phonePage()] : [react(), tessdata(), demo ? demoGuard() : finstateStorage()],
    ...(phone ? { base: './', build: { outDir: 'dist-phone' } } : {}),
    define: { __BUILD_INFO__: JSON.stringify(build), __DEMO__: JSON.stringify(demo), __PHONE__: JSON.stringify(phone) },
    server: { port, strictPort: true, host: '127.0.0.1' },
    preview: { port, strictPort: true, host: '127.0.0.1' },
    test: { environment: 'node' },
  };
});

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
  const port = demo ? 5190 : 5173;
  return {
    // Data gemmes i en fil på computeren (se server/storage.ts) – ikke kun i browseren. I demo svarer serveren ikke på /api.
    plugins: [react(), tessdata(), demo ? demoGuard() : finstateStorage()],
    define: { __BUILD_INFO__: JSON.stringify(build), __DEMO__: JSON.stringify(demo) },
    server: { port, strictPort: true, host: '127.0.0.1' },
    preview: { port, strictPort: true, host: '127.0.0.1' },
    test: { environment: 'node' },
  };
});

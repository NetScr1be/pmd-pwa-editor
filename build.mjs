/**
 * Build script for `@pmd-tools/pwa-editor`.
 * Copies static `./` assets to `dist/`, bundles `src/app.ts`, and emits `.sha256` checksums.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import esbuild from 'esbuild';

const pwaRoot = path.resolve(import.meta.dirname);
const publicDir = path.join(pwaRoot, 'public');
const distDir = path.join(pwaRoot, 'dist');
const pkgVersion = JSON.parse(fs.readFileSync(path.join(pwaRoot, 'package.json'), 'utf8')).version;

fs.rmSync(distDir, { recursive: true, force: true });
fs.mkdirSync(distDir, { recursive: true });
fs.cpSync(publicDir, distDir, { recursive: true });

await esbuild.build({
  entryPoints: [path.join(pwaRoot, 'src/app.ts')],
  bundle: true,
  minify: true, // CodeMirror makes this five times larger than the editor alone.
  outfile: path.join(distDir, 'app.js'),
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  sourcemap: false,
  logLevel: 'info',
  loader: { '.pmd': 'text' },
  // Real package.json version, not a literal, so the logger's provenance
  // string (see app.ts) can't go stale across releases.
  define: { __PWA_VERSION__: JSON.stringify(pkgVersion) },
});

// Give the service worker's cache a build-specific name (hash of the built
// app.js) instead of a static string, so a real change always gets a real
// new cache name -- its own existing `activate` handler then actually
// deletes the old one, rather than reusing a stale cache forever.
const appJsContent = fs.readFileSync(path.join(distDir, 'app.js'));
const buildId = createHash('sha256').update(appJsContent).digest('hex').slice(0, 12);
const swPath = path.join(distDir, 'sw.js');
const swContent = fs.readFileSync(swPath, 'utf8');
fs.writeFileSync(swPath, swContent.replace('__BUILD_ID__', buildId));
console.log(`sw.js cache name -> pmd-tools-pwa-${buildId}`);

function collectFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectFiles(full));
    } else if (!entry.name.endsWith('.sha256')) {
      out.push(full);
    }
  }
  return out;
}

const distFiles = collectFiles(distDir);
execFileSync(
  process.execPath,
  [path.resolve(pwaRoot, '../../scripts/write-checksums.mjs'), ...distFiles],
  { stdio: 'inherit' },
);

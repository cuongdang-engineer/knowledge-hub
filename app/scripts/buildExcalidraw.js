import { build } from 'esbuild';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPTS_DIRECTORY = path.dirname(fileURLToPath(import.meta.url));
const APP_DIRECTORY = path.resolve(SCRIPTS_DIRECTORY, '..');
const OUTPUT_DIRECTORY = path.join(APP_DIRECTORY, 'public', 'vendor', 'excalidraw');
const FONTS_DIRECTORY = path.join(APP_DIRECTORY, 'node_modules', '@excalidraw', 'excalidraw', 'dist', 'prod', 'fonts');

await fs.rm(OUTPUT_DIRECTORY, { recursive: true, force: true });
await build({
  entryPoints: { excalidraw: path.join(SCRIPTS_DIRECTORY, 'excalidrawEntry.js') },
  outdir: OUTPUT_DIRECTORY,
  bundle: true,
  splitting: true,
  minify: true,
  format: 'esm',
  target: 'es2022',
  conditions: ['production'],
  define: { 'process.env.NODE_ENV': '"production"' },
  loader: { '.woff2': 'file' },
  chunkNames: 'chunks/[name]-[hash]',
  logLevel: 'warning'
});
await fs.cp(FONTS_DIRECTORY, path.join(OUTPUT_DIRECTORY, 'fonts'), { recursive: true });
console.log(`excalidraw bundle: ${path.relative(APP_DIRECTORY, OUTPUT_DIRECTORY)}`);

import { build } from 'esbuild';
import { mkdir, copyFile, cp } from 'node:fs/promises';
await mkdir('dist', { recursive: true });
await Promise.all([
  build({ entryPoints: ['src/main/main.ts'], outfile: 'dist/main.cjs', bundle: true, platform: 'node', format: 'cjs', packages: 'external', sourcemap: true }),
  build({ entryPoints: ['src/main/preload.ts'], outfile: 'dist/preload.cjs', bundle: true, platform: 'node', format: 'cjs', external: ['electron'] }),
  build({ entryPoints: ['src/renderer/app.ts'], outfile: 'dist/app.js', bundle: true, platform: 'browser', format: 'iife', sourcemap: true }),
  cp('src/renderer/fonts', 'dist/fonts', { recursive: true }),
  cp('src/renderer/assets', 'dist/assets', { recursive: true }),
  ...['index.html', 'style.css', 'pcm-worklet.js'].map(f => copyFile(`src/renderer/${f}`, `dist/${f}`))
]);

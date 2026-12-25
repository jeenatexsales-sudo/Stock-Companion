import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';

const input = process.argv[2];
if (!input) {
  console.error('Usage: npm run test:labels -- <path to the 90-label verification PDF>');
  process.exit(1);
}
mkdirSync('tmp/pdfs', { recursive: true });
mkdirSync('output/pdf', { recursive: true });
await build({ entryPoints: ['scripts/test-labels.ts'], bundle: true, platform: 'node',
  format: 'esm', packages: 'external', outfile: 'tmp/test-labels.mjs' });
const result = spawnSync(process.execPath, ['tmp/test-labels.mjs', input], { stdio: 'inherit' });
if (result.error) console.error(result.error);
process.exit(result.status ?? 1);

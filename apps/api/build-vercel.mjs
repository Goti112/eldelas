// Bundles the Vercel function: workspace packages are inlined, npm packages stay external
// (they are traced from node_modules, and @fastify/swagger-ui needs its files on disk).
import { build } from 'esbuild';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const { dependencies } = JSON.parse(readFileSync('package.json', 'utf8'));
const external = Object.keys(dependencies).filter((name) => !name.startsWith('@eldelas/'));

await build({
  entryPoints: ['src/vercel.ts'],
  outfile: 'api/index.mjs',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node26',
  external,
  logLevel: 'info',
});

// Vercel expects a static output folder even when the project is only a function.
mkdirSync('public', { recursive: true });
writeFileSync('public/robots.txt', 'User-agent: *\nDisallow:\n');

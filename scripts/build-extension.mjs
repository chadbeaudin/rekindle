import { build } from 'esbuild';

const port = process.env.PORT || '3456';
const defaultServerUrl = process.env.REKINDLE_SERVER_URL || `http://localhost:${port}`;
const outdir = process.argv[2] || 'extension/dist';

await build({
  entryPoints: ['extension/src/background.ts', 'extension/src/popup.ts'],
  bundle: true,
  format: 'esm',
  outdir,
  target: 'chrome120',
  define: {
    __DEFAULT_SERVER_URL__: JSON.stringify(defaultServerUrl),
  },
});

console.log(`Built extension (defaultServerUrl=${defaultServerUrl})`);

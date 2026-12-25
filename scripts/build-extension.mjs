import { build } from 'esbuild';

const port = process.env.PORT || '3456';
const defaultServerUrl = process.env.REKINDLE_SERVER_URL || `http://localhost:${port}`;
const defaultApiToken = process.env.API_TOKEN || '';

await build({
  entryPoints: ['extension/src/background.ts', 'extension/src/popup.ts'],
  bundle: true,
  format: 'esm',
  outdir: 'extension/dist',
  target: 'chrome120',
  define: {
    __DEFAULT_SERVER_URL__: JSON.stringify(defaultServerUrl),
    __DEFAULT_API_TOKEN__: JSON.stringify(defaultApiToken),
  },
});

console.log(
  `Built extension (defaultServerUrl=${defaultServerUrl}, defaultApiToken=${defaultApiToken ? 'configured' : 'empty'})`,
);

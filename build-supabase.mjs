import { build } from 'esbuild';

await build({
  entryPoints: ['supabase-entry.js'],
  outfile: 'supabase-sdk.js',
  bundle: true,
  minify: true,
  format: 'esm',
  platform: 'browser',
  target: ['chrome116'],
  legalComments: 'none'
});
console.log('Built local MV3-compatible Supabase SDK bundle: supabase-sdk.js');

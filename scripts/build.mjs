import './assets.mjs';
import {build} from 'esbuild';

await build({
  entryPoints:['src/worker.mjs'],
  outfile:'dist/worker.mjs',
  bundle:true,
  minify:true,
  platform:'browser',
  format:'esm',
});

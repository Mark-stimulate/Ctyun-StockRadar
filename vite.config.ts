import {cloudflare} from '@cloudflare/vite-plugin';
import {defineConfig} from 'vite';

export default defineConfig({
  plugins:[cloudflare()],
  appType:'custom',
  publicDir:false,
});

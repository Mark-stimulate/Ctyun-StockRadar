import {mkdir,readFile,writeFile} from 'node:fs/promises';

const inputs = [
  ['/','index.html','text/html; charset=utf-8'],
  ['/app.js','app.js','text/javascript; charset=utf-8'],
  ['/style.css','style.css','text/css; charset=utf-8'],
  ['/brand.svg','brand.svg','image/svg+xml'],
];
const files = Object.fromEntries(await Promise.all(inputs.map(async ([path,name,type])=>[
  path,{type,body:await readFile(new URL('../public/'+name,import.meta.url),'utf8')},
])));
await mkdir(new URL('../.cloudflare/',import.meta.url),{recursive:true});
await writeFile(new URL('../.cloudflare/assets.mjs',import.meta.url),'export default '+JSON.stringify(files)+';\n');

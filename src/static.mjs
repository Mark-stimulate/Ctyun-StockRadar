import files from '../.cloudflare/assets.mjs';

export function serveAsset(request,url) {
  const path = url.pathname === '/index.html' ? '/' : url.pathname;
  if (!Object.hasOwn(files,path) || !['GET','HEAD'].includes(request.method)) return new Response(null,{status:404});
  const file = files[path];
  return new Response(request.method === 'HEAD' ? null : file.body,{headers:{
    'Content-Type':file.type,
    'Cache-Control':'no-cache',
    'Content-Security-Policy':"default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
    'Referrer-Policy':'no-referrer',
    'X-Content-Type-Options':'nosniff',
  }});
}

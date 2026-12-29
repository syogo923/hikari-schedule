const CACHE='hikari-portal-v4-1-0';
const ASSETS=['/','/index.html','/style.css?v=4.1.0-estimate','/app.js?v=4.1.0-estimate','/estimate-math.js?v=4.1.0','/estimate.js?v=4.1.0','/manifest.webmanifest','/icons/icon-192.png','/icons/icon-512.png'];
self.addEventListener('install',event=>event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(ASSETS)).then(()=>self.skipWaiting())));
self.addEventListener('activate',event=>event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(key=>key.startsWith('hikari-portal-')&&key!==CACHE).map(key=>caches.delete(key)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',event=>{
  const url=new URL(event.request.url);
  // Never intercept/copy API responses, including direct Netlify function URLs.
  if(event.request.method!=='GET'||url.origin!==self.location.origin||url.pathname.startsWith('/api/')||url.pathname.startsWith('/.netlify/functions/'))return;
  // Only cache known public static assets. No user-specific data.
  if(!['/','/index.html','/style.css','/app.js','/estimate-math.js','/estimate.js','/manifest.webmanifest'].includes(url.pathname)&&!/^\/(assets|icons)\//.test(url.pathname))return;
  event.respondWith(fetch(event.request).then(response=>{
    if(response.ok&&!/\bno-store\b/i.test(response.headers.get('cache-control')||'')){
      const copy=response.clone();
      event.waitUntil(caches.open(CACHE).then(cache=>cache.put(event.request,copy)).catch(()=>{}));
    }
    return response;
  }).catch(async()=>await caches.match(event.request)||(event.request.mode==='navigate'?await caches.match('/index.html'):null)||Response.error()));
});

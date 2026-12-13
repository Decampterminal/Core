// The room is a self-contained static page. Cache only that document.
const room=new URL("room.html",self.location.href);
const name="afterbell-room-shell-v1";
async function fetchRoom() {
  const response=await fetch(room,{cache:"no-cache",credentials:"omit",signal:AbortSignal.timeout(6000)});
  if (response.ok && !response.redirected &&
      response.headers.get("content-type")?.includes("text/html") &&
      !/no-store|private/i.test(response.headers.get("cache-control")||"")) {
    try {
      const cache=await caches.open(name);
      await cache.put(room,response.clone());
    } catch { /* Storage can be blocked or full. Online navigation still works. */ }
  }
  return response;
}
self.addEventListener("install",event=>{
  event.waitUntil(fetchRoom().then(()=>self.skipWaiting()));
});
self.addEventListener("activate",event=>event.waitUntil(self.clients.claim()));
self.addEventListener("fetch",event=>{
  const request=event.request;
  if (request.mode!=="navigate" || request.method!=="GET") return;
  const url=new URL(request.url);
  if (url.origin!==room.origin || url.pathname!==room.pathname) return;
  event.respondWith((async()=>{
    try {
      const response=await fetchRoom();
      if (response.status<500) return response;
      return await caches.match(room,{cacheName:name})??response;
    } catch {
      return await caches.match(room,{cacheName:name})??Response.error();
    }
  })());
});

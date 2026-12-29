const revision="8337a1d65ea5a46f143825358b14d6529c51e15323a12cccc36e040c3da79d95", files={"apple-touch-icon.png":"8dce04f7b57da60e5b4f35756ab20e280d1bf57d51664f6f1362ee4acde6bab2","icon-192.png":"0517bf86aba20e9df1087e255f2520e494c6fb902dfc2a756d82984010461bcd","icon-512.png":"cf984f2f03f64991be26edf646140d6b4fb826df248606487d128e87753ac58c","icon-maskable-512.png":"7ebc2d8a68172bdb8dd5ae45326290a165f7fbe63f7c9b9813d39ed4f3382ebd","index.html":"d288521f7b75cba58c7972b1d1d26f5c7644c47601d7f78994ac2dd557767f48","manifest.webmanifest":"1fb28d2ac694947991aa4a1cc442582f3bbf2aeeef251b4b23e8bb8395e361b5"};
const versionName="1.5.6";
// Build prepends revision and SHA-256 values for the static release.
const scope = self.registration.scope
const prefix = 'sudoku:'+new URL(scope).pathname+':'
const cacheName = prefix+revision
const url = file=>new URL(file,scope).href
const names = Object.keys(files)
// Every registration URL identifies exactly one immutable build. A browser
// may re-fetch yesterday's script URL with today's bytes. Reject that mix
// before touching Cache Storage, including during automatic update checks.
const script = url('sw.js?revision='+revision+'&version='+versionName+'&sha256='+files['index.html'])
class InvalidAsset extends Error {}
async function verified(file,response) {
  if (!response?.ok || response.redirected) throw new InvalidAsset('Missing asset: '+file)
  const type = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase()
  const allowed = file.endsWith('.html') ? ['text/html'] : file.endsWith('.png') ? ['image/png'] : ['application/manifest+json','application/json']
  if (!allowed.includes(type)) throw new InvalidAsset('Wrong content type: '+file)
  const digest = await crypto.subtle.digest('SHA-256',await response.clone().arrayBuffer())
  const hex = Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('')
  if (hex!==files[file]) throw new InvalidAsset('Asset version mismatch: '+file)
  return response
}
async function download(file) {
  const versioned=url(file+'?sha256='+files[file])
  return verified(file,await fetch(versioned,{cache:'no-store',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer'}))
}
async function install() {
  if(self.location.href!==script)throw Error('Release mismatch')
  const responses = await Promise.all(names.map(download))
  const cache = await caches.open(cacheName)
  try {
    for (const [i,file] of names.entries()) await cache.put(url(file),responses[i])
    await Promise.all(names.map(name=>asset(name,true)))
  } catch (error) {
    await caches.delete(cacheName)
    throw error
  }
}
// Leave installed updates waiting until users close all windows or explicitly
// request activation in the sole visible window. Never navigate any client.
self.addEventListener('install',event=>event.waitUntil(install()))
self.addEventListener('activate',event=>event.waitUntil((async()=>{
  for (const key of await caches.keys()) {
    if (key.startsWith(prefix) && key!==cacheName && /^[a-f0-9]{64}$/.test(key.slice(prefix.length))) await caches.delete(key)
  }
  await self.clients.claim()
})()))
async function asset(file,check=false) {
  const cache = await caches.open(cacheName)
  const hit = await cache.match(url(file))
  if (hit && !check) return hit
  if (hit) {
    try {return await verified(file,hit)} catch (error) {
      // A suspended document can interrupt reading a valid cached response.
      // Keep that copy, report failure and allow the next offline start.
      if (!(error instanceof InvalidAsset)) throw error
      await cache.delete(url(file))
    }
  }
  // Recover evicted entries only if their bytes still match this release.
  const response = await download(file)
  await cache.put(url(file),response.clone())
  return response
}
self.addEventListener('fetch',event=>{
  const request = event.request
  const target = new URL(request.url)
  target.search = ''
  target.hash = ''
  const file = target.href===scope ? 'index.html' : names.find(name=>url(name)===target.href)
  if (request.method==='GET' && file) event.respondWith(asset(file))
})
async function onlyWindow(source) {
  if(!source?.id || source.type!=='window')return false
  const windows=await self.clients.matchAll({type:'window',includeUncontrolled:true})
  const local=windows.filter(w=>w.url.startsWith(scope))
  return local.length===1 && local[0].id===source.id && local[0].visibilityState==='visible'
}
self.addEventListener('message',event=>{
  if(event.data==='sudoku:apply' && event.ports[0]){
    const port=event.ports[0]
    event.waitUntil((async()=>{
      try{
        if(!await onlyWindow(event.source))return port.postMessage('others')
        await Promise.all(names.map(name=>asset(name,true)))
        if(!await onlyWindow(event.source))return port.postMessage('others')
        await self.skipWaiting()
        port.postMessage('ok')
      }catch{port.postMessage('failed')}
    })())
    return
  }
  if (event.data!=='sudoku:verify' || !event.ports[0]) return
  const port = event.ports[0]
  event.waitUntil((async()=>{
    try {
      await Promise.all(names.map(name=>asset(name,true)))
      port.postMessage({ready:true,revision,version:versionName,sha256:files['index.html']})
    } catch {port.postMessage({ready:false})}
  })())
})

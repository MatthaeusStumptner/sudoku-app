const revision="91a3954c7264b82bf83840bd545de5a36360dc0686dae2dfff8ea4a64ef2d67b", files={"apple-touch-icon.png":"60e080aaa1ce9094175d633a006caa052f92edd45be629729a6661004bedd92f","icon-192.png":"2b24482074aab8478e44ff3a8af052d724613717181f3fab7873e88397cb7464","icon-512.png":"3eb46dc21921cbb9ae145d97dc2fe919aff183443e3f97ee3a4c2ff9f45657cc","icon-maskable-512.png":"c389975e6f8e92cfe493aafd20aa9d3b507c6d30416217a471bb79ddc44c18c5","index.html":"bc04e19453242b8b4b6eef39f4aaa1d9c3fcee40c41d409f0bec4d6b7038984f","manifest.webmanifest":"b6a194e478cf65d99e5959e26b3a3afa6a5edf452060b28d6a22e0bc03a7c17f"};
const versionName="1.6.0";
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

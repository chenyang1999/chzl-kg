(() => {
  'use strict'
  const root = '/chzl-kg/'
  const keyName = 'chzl-kg:tab-key:v1'
  const form = document.querySelector('form'), field = document.getElementById('pass')
  const button = form.querySelector('button'), status = document.querySelector('[role=status]')
  const request = window.fetch.bind(window)
  const encode = s => new TextEncoder().encode(s)
  const decode = bytes => new TextDecoder().decode(bytes)
  const unpack = s => Uint8Array.from(atob(s), c => c.charCodeAt(0))
  const payload = unpack(document.getElementById('sealed').textContent)
  const path = url => decodeURIComponent(new URL(url,location.href).pathname.slice(root.length)).normalize('NFC')
  if (!window.crypto?.subtle || !window.DecompressionStream) {
    status.textContent = '请通过 HTTPS 在新版 Safari、Chrome 或 Edge 中打开。'; return
  }
  async function derive(password) {
    const seed = await crypto.subtle.importKey('raw',encode(password),'PBKDF2',false,['deriveBits'])
    const bits = await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',salt:payload.slice(0,16),iterations:600000},seed,256)
    return btoa(String.fromCharCode(...new Uint8Array(bits)))
  }
  async function open(bytes, key, purpose) {
    const compressed = await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes.slice(16,28),additionalData:encode(purpose)},key,bytes.slice(28))
    const stream = new Blob([compressed]).stream().pipeThrough(new DecompressionStream('gzip'))
    return new Response(stream).arrayBuffer()
  }
  async function readPage(bytes,key,url) {
    let name = path(url)
    if (!name || name.endsWith('/')) name+='index.html'
    const names = name.endsWith('.html') ? [name] : [name+'.html',name+'/index.html']
    for (const item of names) {
      try { return decode(await open(bytes,key,'page:'+item)) } catch { /* try directory alias */ }
    }
    throw Error('locked')
  }
  async function load(file,key) {
    const response=await request(root+file,{cache:'no-cache',credentials:'omit'})
    if (!response.ok) throw Error('asset')
    return open(new Uint8Array(await response.arrayBuffer()),key,file)
  }
  function resourceURLs(files) {
    const mime={js:'text/javascript',css:'text/css',png:'image/png',ico:'image/x-icon',woff:'font/woff',woff2:'font/woff2'}
    const urls=new Map()
    // Blob modules have no relative base. Resolve Quartz's loader after its leaf modules.
    const loader = f => /^postscript(?:-[a-f0-9]+)?\.js$/.test(f)
    for(const file of Object.keys(files).sort((a,b)=>Number(loader(a))-Number(loader(b)))) {
      const type=mime[file.split('.').pop()]
      const bytes=unpack(files[file])
      const source=loader(file) ? decode(bytes).replace(/import\(["']\.\/(static\/scripts\/[^"']+\.js)["']\)/g,(_,name)=>{
        if(!urls.has(name)) throw Error('Missing Quartz module')
        return 'import('+JSON.stringify(urls.get(name))+')'
      }) : bytes
      urls.set(file,URL.createObjectURL(new Blob([source],{type})))
    }
    return (html,base) => html.replace(/\b(src|href)=(['"])([^'"]+)\2/g,(full,attr,q,ref)=>{
      try {
        const url=new URL(ref,base)
        if(url.origin!==location.origin || !url.pathname.startsWith(root)) return full
        const blob=urls.get(path(url))
        return blob ? attr+'='+q+blob+q : full
      } catch {return full}
    })
  }
  // Quartz's search and SPA requests must see decoded responses, never the lock page.
  function reader(key, render) {
    let index
    return async (input,options) => {
      const url = new URL(input instanceof Request ? input.url : input,location.href)
      if(url.origin!==location.origin || !url.pathname.startsWith(root)) return request(input,options)
      if(path(url)==='static/contentIndex.json') {
        index ??= load('search.bin',key).catch(e=>{index=null;throw e})
        return new Response((await index).slice(0),{headers:{'Content-Type':'application/json'}})
      }
      if(path(url)==='static/encryptedContentIndex.json') return Response.json({entries:[]})
      const result=await request(input,options)
      if(!result.ok || !result.headers.get('content-type')?.includes('text/html')) return result
      const text=await result.text()
      const block=text.match(/<script type="application\/octet-stream" id="sealed">([A-Za-z0-9+/=]+)<\/script>/)
      if (!block) throw Error('Unprotected response refused')
      const target = result.url || url.href
      const html=await readPage(unpack(block[1]),key,target)
      const page=new Response(render(html,target),{headers:{'Content-Type':'text/html; charset=utf-8'}})
      Object.defineProperty(page,'url',{value:target}); return page
    }
  }
  async function enter(saved) {
    button.disabled=true
    status.textContent='正在解锁…'
    let verified=false
    try {
      const raw=saved || await derive(field.value)
      field.value=''
      const key=await crypto.subtle.importKey('raw',unpack(raw),'AES-GCM',false,['decrypt'])
      const html=await readPage(payload,key,location.href)
      verified=true
      const render=resourceURLs(JSON.parse(decode(await load('assets.bin',key))))
      const view=render(html,location.href)
      try {sessionStorage.setItem(keyName,raw)} catch { /* private mode */ }
      document.open()
      window.fetch=reader(key,render)
      document.write(view)
      document.close()
    } catch {
      try {sessionStorage.removeItem(keyName)} catch {}
      status.textContent=verified?'站点资源暂时无法读取，请刷新重试。':saved?'请重新输入访问密码。':'密码不正确或页面已更新，请重试。'
      button.disabled=false; field.focus()
    }
  }
  form.addEventListener('submit',e=>{e.preventDefault();if(!button.disabled) void enter()})
  let cached
  try {cached=sessionStorage.getItem(keyName)} catch {}
  if(cached) void enter(cached)
  else {status.textContent='本标签页解锁一次即可。';button.disabled=false}
})()

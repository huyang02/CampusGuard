// 本地静态预览。只解释工程内置的 WXML 表达式，表单按纯文本渲染。
const root=document.querySelector('main')
const stack=[]
let timer, current
function toast(title){
  const el=document.getElementById('toast')
  el.textContent=title
  el.hidden=false
  clearTimeout(timer)
  timer=setTimeout(()=>el.hidden=true,2200)
}
const wx={
  getStorageInfoSync:()=>({keys:Object.keys(localStorage)}),
  getStorageSync:key=>JSON.parse(localStorage.getItem(key)||'null'),
  setStorageSync:(key,v)=>localStorage.setItem(key,JSON.stringify(v)),
  removeStorageSync:key=>localStorage.removeItem(key),
  setClipboardData:({data,success,fail})=>navigator.clipboard?
    navigator.clipboard.writeText(data).then(()=>success?success():toast('已复制'),fail):fail(),
  showModal:({title,content,success})=>{
    const accepted=confirm(title+'\n'+content)
    success?.({confirm:accepted})
  },
  showToast:({title})=>toast(title),
  pageScrollTo:({scrollTop,duration,selector})=>selector?root.querySelector(selector)?.scrollIntoView({block:"center"}):root.scrollTo({top:scrollTop,behavior:duration?'smooth':'instant'}),
  navigateTo:({url})=>{stack.push(current);show(url)},
  navigateBack:({delta=1}={})=>{const previous=stack.splice(Math.max(0,stack.length-delta),delta)[0];if(previous)show(previous.url,previous)},
  redirectTo:({url})=>show(url),
  reLaunch:({url})=>{stack.length=0;show(url)},
  scanCode:({success})=>{toast('浏览器模拟扫码');success({result:current.p.data.point.code})},
  previewImage:({current})=>{
    const d=document.querySelector('dialog')
    d.querySelector('img').src=assets[current]||current
    d.querySelector('button').onclick=()=>d.close()
    d.showModal()
  },
  chooseMedia:({success})=>{
    const el=document.createElement('input')
    el.type='file';el.accept='image/*'
    el.onchange=async()=>{
      if(!el.files[0])return
      try{
        const img=await createImageBitmap(el.files[0])
        const scale=Math.min(1,900/Math.max(img.width,img.height))
        const canvas=document.createElement('canvas')
        canvas.width=img.width*scale;canvas.height=img.height*scale
        canvas.getContext('2d').drawImage(img,0,0,canvas.width,canvas.height)
        img.close()
        success({tempFiles:[{tempFilePath:canvas.toDataURL('image/jpeg',.75)}]})
      }catch(e){toast('请选择可读取的图片')}
    }
    el.click()
  }
}
window.getCurrentPages=()=>stack.concat(current).map(entry=>entry.p)
function applyPatch(data,patch){
  for(const [key,value] of Object.entries(patch)){
    const path=key.replace(/\[(\d+)\]/g,'.$1').split('.')
    const field=path.pop()
    const target=path.reduce((node,k)=>node[k],data)
    target[field]=value
  }
}
function bindPanel(el,parent,name){
  let panel,paint
  return ()=>{
    if(el.hidden){
      if(panel)panel.lifetimes.detached.call(panel)
      panel=null
      el.replaceChildren()
      return
    }
    if(panel)return
    let definition
    factories[name](controller=>{definition=require('../../utils/work-panel')(controller)})
    const instance=panel={
      ...definition.methods,lifetimes:definition.lifetimes,
      data:{...definition.data,entry:el.getAttribute('entry'),target:el.getAttribute('target')},
      triggerEvent(type,detail){parent[el.getAttribute('bind'+type)]({detail})},
      setData(patch,done){
        applyPatch(instance.data,patch)
        if(panel!==instance||current.p!==parent)return
        if('detail' in patch||'compose' in patch||'opening' in patch||'mapPoint' in patch)
          definition.observers['detail,compose,opening,mapPoint'].call(instance,instance.data.detail,instance.data.compose,instance.data.opening,instance.data.mapPoint)
        paint(instance.data)
        done?.()
      }
    }
    el.replaceChildren(document.getElementById(name).content.cloneNode(true))
    paint=bind(el.firstElementChild,panel)
    parent.selectComponent=()=>panel
    definition.lifetimes.attached.call(panel)
    paint(panel.data)
  }
}
function expression(s){
  const parts=s.split(/(\{\{.*?\}\})/g).map(token=>token.startsWith('{{')?
    Function('d','with(d){return ('+token.slice(2,-2)+')}'):()=>token)
  if(parts.length===3&&!parts[0]()&&!parts[2]())return parts[1]
  return d=>parts.map(f=>f(d)).join('')
}
// WeChat's longpress cancels the following tap. Mirror that in the static preview.
function bindLongPress(el,p,method){
  let timer,origin,held=false
  function cancel(){
    clearTimeout(timer)
    origin=null
  }
  el.oncontextmenu=e=>e.preventDefault()
  el.onpointerdown=e=>{
    cancel()
    held=false
    if(e.button!==0||!e.isPrimary)return
    origin=e
    const id=el.dataset.id
    timer=setTimeout(()=>{
      if(!el.isConnected||id!==el.dataset.id)return
      held=true
      p[method]({currentTarget:el})
    },400)
  }
  el.onpointermove=e=>{
    if(origin&&Math.hypot(e.clientX-origin.clientX,e.clientY-origin.clientY)>10)cancel()
  }
  el.onpointerup=el.onpointerleave=el.onpointercancel=cancel
  el.addEventListener('click',e=>{
    if(held){held=false;e.preventDefault();e.stopImmediatePropagation()}
  },true)
}

function bind(el,p){
  if(el.nodeType===3){
    const text=expression(el.nodeValue)
    return d=>{el.nodeValue=text(d)??''}
  }
  if(el.dataset.for){
    const list=expression(el.dataset.for)
    el.removeAttribute('data-for')
    const anchor=document.createComment('rows')
    el.replaceWith(anchor)
    let rows=[]
    return d=>{
      const values=list(d)||[]
      while(rows.length>values.length)rows.pop().node.remove()
      values.forEach((item,index)=>{
        if(!rows[index]){
          const node=el.cloneNode(true)
          anchor.before(node)
          rows.push({node,render:bind(node,p)})
        }
        rows[index].render({...d,item,index})
      })
    }
  }
  const cond=el.dataset.if?expression(el.dataset.if):null
  const otherwise=el.hasAttribute('data-else')
  const attrs=Array.from(el.attributes).filter(a=>!a.name.startsWith('data-if')&&a.value.includes('{{')).map(a=>[a.name,expression(a.value)])
  if(el.getAttribute('open-type')==='feedback')el.onclick=()=>toast('请在微信小程序内反馈')
  if(el.hasAttribute('bindlongpress'))bindLongPress(el,p,el.getAttribute('bindlongpress'))
  if(el.dataset.tap)el.onclick=e=>p[el.dataset.tap](e)
  if(el.hasAttribute('bindtransitionend'))el.ontransitionend=e=>p[el.getAttribute('bindtransitionend')](e)
  for(const type of ['touchstart','touchmove','touchend','touchcancel']){
    const method=el.getAttribute('bind'+type)
    if(method)el.addEventListener(type,e=>p[method](e))
    const stop=el.getAttribute('catch'+type)
    if(stop)el.addEventListener(type,e=>{e.stopPropagation();p[stop](e)})
  }
  if(el.tagName==='INPUT'&&el.hasAttribute('bindinput'))
    el.oninput=()=>p[el.getAttribute('bindinput')]({currentTarget:el,detail:{value:el.value}})
  if(el.tagName==='PICKER'&&el.hasAttribute('bindchange'))
    el.onchange=e=>p[el.getAttribute('bindchange')]({currentTarget:el,detail:e.detail})
  if(el.tagName==='FORM')el.onsubmit=e=>{
    e.preventDefault()
    p[el.getAttribute('bindsubmit')]({detail:{value:Object.fromEntries(new FormData(el))}})
  }
  if(el.tagName==='TEXTAREA'){
    el.onfocus=()=>p.focusNote?.()
    el.onblur=()=>p[el.getAttribute('bindblur')||'blurNote']?.()
    el.oninput=()=>p[el.getAttribute('bindinput')||'input']({currentTarget:el,detail:{value:el.value}})
  }
  const children=Array.from(el.childNodes).map(child=>bind(child,p))
  const work={ 'ORDER-PANEL':'dispatch','REPORT-PANEL':'intake' }[el.tagName]
  const panel=work&&bindPanel(el,p,work)
  return d=>{
    el.hidden=cond?!cond(d):otherwise&&!el.previousElementSibling.hidden
    if(el.hidden){
      el.querySelectorAll('form').forEach(f=>f.reset())
      if(el.tagName==='FORM')el.reset()
      return panel?.()
    }
    for(const [k,fn] of attrs){
      let val=fn(d)??''
      if(k==='disabled'){el.toggleAttribute(k,Boolean(val));continue}
      if(k==='src')val=assets[val]||val
      if(k==='value'&&el.value!==val)el.value=val
      if(el.getAttribute(k)!==String(val))el.setAttribute(k,val)
    }
    if(panel)return panel()
    children.forEach(render=>render(d))
  }
}
function show(url,resume){
  const [route,query]=url.split('?')
  const name=route.split('/')[2]
  let p
  factories[name](page=>{p=page})
  if(resume&&name==='home'&&resume.p.data.live)p=resume.p
  else if(resume)p.data=resume.p.data
  current={p,url}
  root.replaceChildren(document.getElementById(name).content.cloneNode(true))
  root.scrollTop=0
  document.getElementById('toast').hidden=true
  document.querySelector('header b').textContent=stack.length?'‹　返回':'校安巡检'
  const render=bind(root.firstElementChild,p)
  let ready=false
  p.data=p.data||{}
  p.setData=(patch,done)=>{
    applyPatch(p.data,patch)
    if(ready&&current.p===p)render(p.data)
    done?.()
  }
  if(!resume||name!=='home')p.onLoad?.(Object.fromEntries(new URLSearchParams(query)))
  p.onShow?.()
  ready=true
  if(current.p===p)render(p.data)
}
root.addEventListener('scroll',()=>current.p.onPageScroll?.({scrollTop:root.scrollTop}),{passive:true})
document.querySelector('header b').onclick=()=>{
  const previous=stack.pop()
  if(previous)show(previous.url,previous)
}
show('/pages/home/index')

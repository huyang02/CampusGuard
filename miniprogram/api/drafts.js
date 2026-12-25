// Only persist answers and server references. Never store login credentials, local
// camera paths or preview links. Access is gated by /me and a fresh task response.
function storageKey(page,point){
  return page.draftOwner && page.draftOwner+':'+point.id
}
const unavailable='本机储存不可用，草稿仅在当前页面保留'
function save(page,point){
  const key=storageKey(page,point)
  if(!key||!point.editable)return
  try{
    const items=point.items.map(i=>({
      key:i.key,note:i.note,verdict:i.verdict,
      photos:i.photos.filter(p=>p.fileId).map(p=>({fileId:p.fileId,expiresAt:p.expiresAt})),
      interrupted:i.photos.some(p=>!p.fileId)
    }))
    const attempt=page.attempts?.[point.id+':'+point.version]
    wx.setStorageSync(key,{version:point.version,provisional:!!point.provisional,items,attempt:attempt||null})
    point.draftHint='草稿已存到本机 · 照片暂存 24 小时'
  }catch{
    point.draftHint=unavailable
  }
}
function clear(page,point){
  const key=storageKey(page,point)
  if(!key)return
  try{wx.removeStorageSync(key)}catch{point.draftHint='本机草稿清理失败'}
}
function restore(page,point){
  const key=storageKey(page,point)
  if(!key)return
  try{
    const data=wx.getStorageSync(key)
    if(!data)return
    if(point.status==='inspected'){
      clear(page,point)
      return
    }
    const justVerified=data.provisional&&point.status==='verified'&&point.editable&&point.version===data.version+1
    if(data.version!==point.version&&!justVerified){
      if(point.editable||point.actions?.includes('verify'))point.draftHint='任务已变化，请重新核对并填写'
      clear(page,point)
      return
    }
    if(data.provisional&&point.actions?.includes('verify')){
      point.editable=true
      point.provisional=true
    }
    if(!point.editable)return
    const cacheKey=point.id+':'+point.version
    if(page.checks[cacheKey]){
      point.draftHint='本机草稿 · 照片暂存 24 小时'
      return
    }
    if(data.items.length!==point.items.length||!data.items.every((i,n)=>i.key===point.items[n].key))return
    let missing=false
    const restored=point.items.map((definition,idx)=>{
      const i=data.items[idx]
      if(typeof i.note!=='string'||!['','normal','abnormal'].includes(i.verdict))throw Error('Invalid draft')
      const photos=i.photos.filter(p=>/^[1-9][0-9]*$/.test(p.fileId)&&Date.parse(p.expiresAt)>Date.now())
        .map(p=>({fileId:p.fileId,expiresAt:p.expiresAt,idx,requestId:'restored-'+p.fileId,error:''}))
      const retry=i.interrupted||photos.length!==i.photos.length
      if(retry)missing=true
      return {...definition,editable:true,note:i.note,verdict:i.verdict,photos,
        error:retry?'部分照片已过期或未上传，请重新拍摄':''}
    })
    page.checks[cacheKey]=restored
    if(data.attempt&&!missing){
      page.attempts=page.attempts||{}
      page.attempts[cacheKey]=data.attempt
    }
    point.draftHint=missing?'已恢复本机草稿，请检查照片':'已恢复本机草稿'
  }catch{
    point.draftHint='无法读取本机草稿，请检查填写内容'
  }
}
module.exports={save,clear,restore}

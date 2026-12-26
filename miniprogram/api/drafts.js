// Draft storage never contains camera paths, session credentials or preview URLs.
// Only generated names inside the app's private file area may be read or removed.
function localPath(id){
  if(!wx.env?.USER_DATA_PATH||typeof id!=='string'||!/^photo-[0-9]{10,16}-[0-9.]+(?:e-\d+)?$/.test(id)||id.length>80)return ''
  return wx.env.USER_DATA_PATH+'/cg-pending-'+id+'.jpg'
}
function release(id){
  const filePath=localPath(id)
  if(!filePath)return
  try{wx.getFileSystemManager().unlink({filePath,fail:()=>{}})}catch{}
}
async function copy(photo){
  const destPath=localPath(photo.requestId)
  if(!destPath||!wx.getFileSystemManager)return false
  try{
    const fs=wx.getFileSystemManager()
    await new Promise((resolve,reject)=>fs.copyFile({srcPath:photo.path,destPath,success:resolve,fail:reject}))
    return true
  }catch{return false}
}
async function keep(page,point,photo){
  const owner=page.draftOwner,token=page.session,taskId=page.data.detail?.id
  if(!owner||!await copy(photo))return false
  try{
    if(!page.unloaded&&owner===page.draftOwner&&token===page.session&&taskId===page.data.detail?.id&&
      point.items.some(i=>i.photos.includes(photo))){
      photo.localId=photo.requestId
      if(save(page,point))return true
      delete photo.localId
    }
    release(photo.requestId)
  }catch{/* Upload the temporary file if private storage is full. */}
  return false
}
function pendingFiles(data){
  const ids=new Set()
  for(const item of data?.items||[])for(const photo of item.photos||[]){
    if(photo.localId&&localPath(photo.localId))ids.add(photo.localId)
  }
  return ids
}
function restoreFile(p,idx){
  const path=localPath(p.localId)
  if(!path)return null
  try{wx.getFileSystemManager().accessSync(path)}catch{return null}
  return {path,idx,localId:p.localId,requestId:p.localId,retryOnConnect:true,error:'待上传'}
}
function storageKey(page,point){
  return page.draftOwner && page.draftOwner+':'+point.id
}
const unavailable='本机储存不可用，草稿仅在当前页面保留'
function summary(page,point){
  const task=page.data.detail
  return {taskId:task?.id,name:point.name||'巡检点位',place:task?.place||'',date:task?.serviceDate||'',saved:Date.now()}
}
function submissionItems(items){
  return items.map(i=>i.verdict==='normal'?{key:i.key,verdict:'normal'}:
    {key:i.key,verdict:'abnormal',note:i.note.trim(),fileIds:i.photos.map(p=>p.fileId)})
}
function save(page,point){
  const key=storageKey(page,point)
  if(!key||!point.editable)return
  try{
    const items=point.items.map(i=>({
      key:i.key,name:i.name||i.key,note:i.note,verdict:i.verdict,
      photos:i.photos.filter(p=>p.fileId||p.localId).map(p=>p.fileId?
        {fileId:p.fileId,expiresAt:p.expiresAt}:{localId:p.localId}),
      interrupted:i.photos.some(p=>!p.fileId&&!p.localId)
    }))
    const attempt=page.attempts?.[point.id+':'+point.version]
    const unchanged=attempt&&point.items.every(i=>i.verdict)&&attempt.payload===JSON.stringify(submissionItems(point.items))
    const before=pendingFiles(wx.getStorageSync(key))
    const after=pendingFiles({items})
    wx.setStorageSync(key,{summary:summary(page,point),version:point.version,provisional:!!point.provisional,items,attempt:unchanged?attempt:null})
    // Commit metadata first, so a storage error never invalidates the previous draft.
    for(const id of before)if(!after.has(id))release(id)
    point.draftHint=items.some(i=>i.interrupted)?'有照片仅在本次打开期间可用，请在退出前重试上传':
      after.size?'草稿已存到本机 · '+after.size+' 张照片待上传':'草稿已存到本机 · 照片暂存 24 小时'
    return true
  }catch{
    point.draftHint=unavailable
  }
}
function clear(page,point){
  const key=storageKey(page,point)
  if(!key)return
  try{
    const files=pendingFiles(wx.getStorageSync(key))
    wx.removeStorageSync(key)
    for(const id of files)release(id)
    return true
  }catch{point.draftHint='本机草稿清理失败';return false}
}
// Keep interrupted work read-only if the new session has already changed the point.
function retire(page,point,data){
  if(!data.summary||data.summary.saved>Number(wx.getStorageSync(page.draftOwner+':interruptedAt')||0))
    return clear(page,point)
  const key=page.draftOwner+':archive:'+point.id+':'+data.summary.saved
  wx.setStorageSync(key,data)
  wx.removeStorageSync(storageKey(page,point))
  point.draftHint='任务已变化，原填写内容保留在「巡检草稿」'
}
function archive(page,row){
  if(!page.draftOwner||!page.data.inspector||!/^archive:[1-9]\d*:\d+$/.test(row.rowKey))return
  try{
    const data=wx.getStorageSync(page.draftOwner+':'+row.rowKey)
    if(data?.summary?.saved!==row.saved)return
    const urls=[]
    const notes=data.items.map(i=>{
      for(const p of i.photos||[]){
        const file=restoreFile(p,0)
        if(file)urls.push(file.path)
      }
      return (i.name||i.key)+' · '+({normal:'正常',abnormal:'异常'}[i.verdict]||'未填')+(i.note?'　'+i.note:'')
    })
    return {name:row.name,notes:notes.join('\n'),urls}
  }catch{return}
}
function restore(page,point){
  const key=storageKey(page,point)
  if(!key)return
  try{
    const data=wx.getStorageSync(key)
    if(!data)return
    if(point.status==='inspected'){
      retire(page,point,data)
      return
    }
    const justVerified=data.provisional&&point.status==='verified'&&point.editable&&point.version===data.version+1
    if(data.version!==point.version&&!justVerified){
      if(point.editable||point.actions?.includes('verify'))point.draftHint='任务已变化，请重新核对并填写'
      retire(page,point,data)
      return
    }
    if(data.provisional&&point.actions?.includes('verify')){
      point.editable=true
      point.provisional=true
    }
    if(!point.editable)return
    const cacheKey=point.id+':'+point.version
    if(page.checks[cacheKey]){
      const count=pendingFiles(data).size
      point.draftHint=count?'草稿已存到本机 · '+count+' 张照片待上传':'本机草稿 · 照片暂存 24 小时'
      return
    }
    if(data.items.length!==point.items.length||!data.items.every((i,n)=>i.key===point.items[n].key))return
    let missing=false,pending=0
    const restored=point.items.map((definition,idx)=>{
      const i=data.items[idx]
      if(typeof i.note!=='string'||!['','normal','abnormal'].includes(i.verdict))throw Error('Invalid draft')
      const photos=[]
      for(const p of i.photos){
        if(p.localId){
          const local=restoreFile(p,idx)
          if(local){photos.push(local);pending++}
        }else if(/^[1-9]\d*$/.test(p.fileId)&&Date.parse(p.expiresAt)>Date.now()){
          photos.push({fileId:p.fileId,expiresAt:p.expiresAt,idx,requestId:'restored-'+p.fileId,error:''})
        }
      }
      const retry=i.interrupted||photos.length!==i.photos.length
      if(retry)missing=true
      return {...definition,editable:true,note:i.note,verdict:i.verdict,photos,
        error:retry?'部分照片已过期或未上传，请重新拍摄':''}
    })
    page.checks[cacheKey]=restored
    if(data.attempt&&!missing&&!pending){
      page.attempts=page.attempts||{}
      page.attempts[cacheKey]=data.attempt
    }
    point.draftHint=missing?'已恢复本机草稿，请检查照片':pending?'已恢复本机草稿 · '+pending+' 张照片待上传':'已恢复本机草稿'
  }catch{
    point.draftHint='无法读取本机草稿，请检查填写内容'
  }
}
function list(page){
  if(!page.draftOwner||!page.data.inspector)return {rows:[],error:''}
  const prefix=page.draftOwner+':'
  const rows=[]
  try{
    for(const key of wx.getStorageInfoSync().keys){
      if(!key.startsWith(prefix))continue
      const rowKey=key.slice(prefix.length)
      const archived=/^archive:([1-9]\d*):\d+$/.exec(rowKey)
      const match=archived?[rowKey,null,archived[1]]:/^(block:)?([1-9]\d*)$/.exec(rowKey)
      if(!match)continue
      const block=!!match[1],stop=match[2]
      const saved=wx.getStorageSync(key)
      const meta=saved?.summary
      if(!meta||!/^\d+$/.test(meta.taskId))continue
      const items=block?[saved]:saved.items
      if(!Array.isArray(items))continue
      const interrupted=items.some(i=>i.interrupted||i.photos?.some(p=>Date.parse(p.expiresAt)<=Date.now()))
      const pending=pendingFiles({items}).size
      const awaiting=!archived&&!!(block?saved.pending:saved.attempt)
      const label=archived?'只读副本':saved.provisional?'待核验':interrupted?'检查照片':pending?pending+' 张待上传':awaiting?'待确认':'继续填写'
      rows.push({stop,rowKey,archived:!!archived,block,awaiting,version:saved.version,id:meta.taskId,name:meta.name,place:meta.place,date:meta.date,saved:meta.saved,label,
        done:items.filter(i=>i.verdict).length,total:items.length,photoCount:block?saved.photos.length:0})
    }
    return {rows:rows.sort((a,b)=>b.saved-a.saved),error:''}
  }catch{return {rows:[],error:'无法读取本机草稿，请检查存储空间后重试'}}
}
const formUnavailable='无法保存本机草稿，请在离开前提交'
function releaseAttachments(old,next=[]){
  for(const p of old?.photos||[])if(p.localId&&!next.some(n=>n.localId===p.localId))release(p.localId)
}
function clearForm(id,requestId){
  if(!id)return
  try{
    const old=wx.getStorageSync(id)
    if(requestId&&old?.pending?.requestId!==requestId)return false
    wx.removeStorageSync(id)
    releaseAttachments(old)
    return true
  }catch{return false}
}
function saveForm(id,fields,photos,pending){
  const stored=photos.filter(p=>p.fileId||p.localId).map(p=>p.fileId?
    {fileId:p.fileId,expiresAt:p.expiresAt}:{localId:p.localId})
  try{
    const old=wx.getStorageSync(id)
    wx.setStorageSync(id,{...fields,photos:stored,interrupted:stored.length<photos.length,pending:pending||null})
    releaseAttachments(old,stored)
    return stored.length<photos.length?'有照片仅在本页可用，请重试上传':'草稿已存到本机'
  }catch{return formUnavailable}
}
function readForm(id,version){
  try{
    const old=wx.getStorageSync(id)
    if(!old)return
    if(version!==undefined&&old.version!==version){clearForm(id);return}
    const photos=[]
    for(const p of old.photos){
      if(p.fileId){
        if(Date.parse(p.expiresAt)<=Date.now())continue
        photos.push({...p,requestId:'uploaded-'+p.fileId})
      }else{
        const local=restoreFile(p,photos.length)
        if(local)photos.push({...local,failed:true})
      }
    }
    return {...old,photos,formHint:photos.length<old.photos.length?'部分照片已过期或丢失，请补拍':'已恢复本机草稿'}
  }catch{return {error:formUnavailable}}
}
function blockKey(page,id){
  return page.draftOwner&&page.draftOwner+':block:'+id
}
module.exports={archive,summary,submissionItems,save,clear,restore,list,keep,copy,release,restoreFile,blockKey,clearForm,readForm,saveForm,formUnavailable}

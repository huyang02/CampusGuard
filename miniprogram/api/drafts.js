// Draft storage never contains camera paths, session credentials or preview URLs.
// Only generated names inside the app's private file area may be read or removed.
const warn=require('./diagnostics')
function localPath(id){
  if(!wx.env?.USER_DATA_PATH||typeof id!=='string'||!/^photo-[0-9]{10,16}-[0-9.]+(?:e-\d+)?$/.test(id)||id.length>80)return ''
  return wx.env.USER_DATA_PATH+'/cg-pending-'+id+'.jpg'
}
function release(id){
  const filePath=localPath(id)
  if(!filePath)return
  const fail=e=>warn('photo.pending.remove',e)
  try{wx.getFileSystemManager().unlink({filePath,fail})}catch(e){fail(e)}
}
async function copy(photo){
  const destPath=localPath(photo.requestId)
  if(!destPath||!wx.getFileSystemManager)return false
  try{
    const fs=wx.getFileSystemManager()
    await new Promise((resolve,reject)=>fs.copyFile({srcPath:photo.path,destPath,success:resolve,fail:reject}))
    return true
  }catch(e){
    warn('photo.pending.copy',e)
    return false
  }
}
async function keep(page,point,photo){
  const owner=page.draftOwner,token=page.session,taskId=page.data.detail?.id
  if(!owner||!await copy(photo))return false
  if(!page.unloaded&&owner===page.draftOwner&&token===page.session&&taskId===page.data.detail?.id&&
    point.items.some(i=>i.photos.includes(photo))){
    photo.localId=photo.requestId
    if(save(page,point))return true
    delete photo.localId
  }
  release(photo.requestId)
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
  try{wx.getFileSystemManager().accessSync(path)}catch(e){warn('photo.pending.read',e);return null}
  return {path,idx,localId:p.localId,requestId:p.localId,retryOnConnect:true,error:'待上传'}
}
// A restored thumbnail points at the private copy released after the next successful save.
// A fresh camera thumbnail is independent and can still be opened without a download.
function uploaded(photo,{fileId,expiresAt}){
  if(photo.localId&&photo.path===localPath(photo.localId))delete photo.path
  delete photo.localId
  Object.assign(photo,{fileId,expiresAt,retryOnConnect:false,failed:false,error:''})
}
function storageKey(page,point){
  return page.draftOwner && page.draftOwner+':'+point.id
}
const unavailable='本机储存不可用，草稿仅在当前页面保留'
const archiveFailure='旧稿暂未归档，原件已保留。请清理空间后重试，当前修改仅在本页可用'
function sameVersion(data,point){
  return data.version===point.version||
    (data.provisional&&point.status==='verified'&&point.verifiedFrom===data.version&&point.version===data.version+1)
}
function archiveId(stop,data){
  return 'archive:'+stop+':'+data.summary.saved
}
function readOnly(page,key,data){
  return page.readOnlyDrafts?.has(key)&&page.readOnlyDrafts.get(key)===data.summary.saved
}
function summary(page,point){
  const task=page.data.detail
  return {taskId:task?.id,name:point.name||'巡检点位',place:task?.place||'',date:task?.serviceDate||'',saved:Date.now()}
}
function submissionItems(items){
  return items.map(i=>i.verdict==='normal'?{key:i.key,verdict:'normal'}:
    {key:i.key,verdict:'abnormal',note:i.note.trim(),fileIds:i.photos.map(p=>p.fileId)})
}
// All keystrokes in a burst share one timer and the live point. Never copy text into a queue.
const idleMs=300,maxWaitMs=1500
function takeInput(page,target){
  const pending=page.pendingNote
  if(!pending||pending.target!==target)return
  clearTimeout(pending.timer)
  page.pendingNote=null
  return pending
}
function flush(page){
  const pending=takeInput(page,page.pendingNote?.target)
  if(!pending||page.unloaded||page.gone||page.session!==pending.session||page.draftOwner!==pending.owner)return
  return pending.commit(page,pending)
}
// One timer per page or work panel. The controller validates the destination again on flush.
function queueInput(page,target,field,version,commit){
  const old=page.pendingNote
  const now=Date.now()
  if(old&&old.target===target&&old.field===field&&old.version===version&&
     old.owner===page.draftOwner&&old.session===page.session){
    old.due=Math.min(now+idleMs,old.deadline)
    return
  }
  flush(page)
  const pending={owner:page.draftOwner,session:page.session,target,field,version,commit,
    due:now+idleMs,deadline:now+maxWaitMs}
  page.pendingNote=pending
  function check(){
    if(page.pendingNote!==pending)return
    const wait=pending.due-Date.now()
    if(wait>0&&wait<=maxWaitMs)pending.timer=setTimeout(check,wait)
    else flush(page)
  }
  pending.timer=setTimeout(check,idleMs)
}
function commitNote(page,pending){
  const point=pending.target
  if(point.version===pending.version&&point.editable&&page.data.detail?.points.includes(point))
    return save(page,point,pending)
}
function queueNote(page,point,index){
  if(!page.draftOwner||!point.editable)return false
  queueInput(page,point,index,point.version,commitNote)
  if(!page.unsavedChecks?.has(point.id+':'+point.version))point.draftHint='正在保存本机草稿…'
  return true
}

// Returning to a shift restores durable drafts from storage. Keep any work that only exists here.
function leaveTask(page){
  flush(page)
  for(const point of page.data.detail?.points||[]){
    const key=point.id+':'+point.version
    const items=page.checks?.[key]
    if(!items||page.unsavedChecks?.has(key)||items.some(i=>i.uploading||
        i.photos.some(photo=>!photo.localId&&!photo.fileId)))continue
    delete page.checks[key]
    delete page.attempts?.[key]
  }
}

// Compare the exact submitted fields, ignoring display state and notes on normal items.
function matches(attempt,items){
  const answers=attempt?.answers
  return answers?.length===items.length&&items.every((item,index)=>{
    const answer=answers[index]
    if(item.key!==answer.key||item.verdict!==answer.verdict)return false
    if(item.verdict==='normal')return true
    return item.note.trim()===answer.note&&item.photos.length===answer.fileIds.length&&
      item.photos.every((photo,i)=>photo.fileId===answer.fileIds[i])
  })
}
function save(page,point,pending=takeInput(page,point)){
  const result=write(page,point)
  if(!result&&point.editable){
    if(!page.unsavedChecks)page.unsavedChecks=new Set()
    page.unsavedChecks.add(point.id+':'+point.version)
  }
  if(!pending)return result
  const i=page.data.detail?.points.indexOf(point)
  if(!page.unloaded&&i>=0){
    const path='detail.points['+i+']'
    page.setData({[path+'.items['+pending.field+'].note']:point.items[pending.field].note,
      [path+'.draftHint']:point.draftHint})
  }
  return result
}
function write(page,point){
  const key=storageKey(page,point)
  if(!key||!point.editable||point.draftReadFailed)return
  const cacheKey=point.id+':'+point.version
  try{
    const items=point.items.map(i=>({
      key:i.key,name:i.name||i.key,note:i.note,verdict:i.verdict,
      photos:i.photos.filter(p=>p.fileId||p.localId).map(p=>p.fileId?
        {fileId:p.fileId,expiresAt:p.expiresAt}:{localId:p.localId}),
      interrupted:i.photos.some(p=>!p.fileId&&!p.localId)
    }))
    const prior=page.attempts?.[cacheKey]
    // The stored items already contain the complete answer set.
    const attempt=matches(prior,point.items)?{requestId:prior.requestId,location:prior.location}:null
    const previous=wx.getStorageSync(key)
    const changed=previous&&!sameVersion(previous,point)
    if(changed){
      if(previous.version>point.version){
        point.draftHint='本机已有更新版本，请重新打开班次'
        return false
      }
      if(!retire(page,point,previous))return false
    }
    const before=changed?[]:pendingFiles(previous)
    const after=pendingFiles({items})
    wx.setStorageSync(key,{summary:summary(page,point),version:point.version,provisional:!!point.provisional,items,attempt})
    page.unsavedChecks?.delete(cacheKey)
    // Commit metadata first, so a storage error never invalidates the previous draft.
    for(const id of before)if(!after.has(id))release(id)
    point.draftHint=items.some(i=>i.interrupted)?'有照片仅在本次打开期间可用，请在退出前重试上传':
      after.size?'草稿已存到本机 · '+after.size+' 张照片待上传':'草稿已存到本机 · 照片暂存 24 小时'
    return true
  }catch(e){
    warn('draft.save',e)
    point.draftHint=unavailable
  }
}
function clear(page,point){
  if(page.pendingNote?.target.id===point.id)takeInput(page,page.pendingNote.target)
  const key=storageKey(page,point)
  if(!key)return
  try{
    const data=wx.getStorageSync(key)
    // A successful submission only clears the version that was submitted.
    if(point.version!==undefined&&data&&!sameVersion(data,point))return false
    const files=pendingFiles(data)
    const archived=/^archive:([1-9]\d*):\d+$/.exec(point.id)
    if(archived&&data){
      // A previous move may have stopped between copying and removing the original.
      const source=page.draftOwner+':'+archived[1]
      const copy=wx.getStorageSync(source)
      if(copy?.version===data.version&&copy?.summary?.saved===data.summary.saved)wx.removeStorageSync(source)
    }
    wx.removeStorageSync(key)
    page.readOnlyDrafts?.delete(key)
    for(const id of files)release(id)
    return true
  }catch(e){
    warn('draft.remove',e)
    point.draftHint='本机草稿清理失败'
    return false
  }
}
// Missing takeover metadata cannot prove a draft is safe to discard.
function retire(page,point,data){
  const source=storageKey(page,point)
  const oldKey=point.id+':'+data.version
  page.unsavedChecks?.delete(oldKey)
  delete page.checks?.[oldKey]
  delete page.attempts?.[oldKey]
  if(!Number.isSafeInteger(data.summary?.saved)){
    point.draftHint='原稿信息不完整，请检查本机草稿'
    warn('draft.invalid-summary')
    return false
  }
  let stage='draft.archive.read'
  try{
    const target=page.draftOwner+':'+archiveId(point.id,data)
    const existing=wx.getStorageSync(target)
    if(existing&&existing.version!==data.version)throw Error('Archive conflict')
    stage='draft.archive.save'
    if(!existing)wx.setStorageSync(target,data)
    stage='draft.archive.remove-source'
    wx.removeStorageSync(source)
    page.readOnlyDrafts?.delete(source)
    point.draftHint='任务已变化，原填写内容保留在「巡检草稿」'
    return true
  }catch(e){
    // Leave the source and its private files intact even when storage is full.
    if(!page.readOnlyDrafts)page.readOnlyDrafts=new Map()
    page.readOnlyDrafts.set(source,data.summary.saved)
    point.draftHint=archiveFailure
    warn(stage,e)
    return false
  }
}
function archive(page,row){
  if(!page.draftOwner||!page.data.inspector||!row.archived)return
  const persisted=/^archive:[1-9]\d*:\d+$/.test(row.rowKey)
  if(!persisted&&!/^[1-9]\d*$/.test(row.rowKey))return
  try{
    const key=page.draftOwner+':'+row.rowKey
    const data=wx.getStorageSync(key)
    if(data?.summary?.saved!==row.saved||(!persisted&&!readOnly(page,key,data)))return
    const urls=[]
    const notes=data.items.map(i=>{
      for(const p of i.photos||[]){
        const file=restoreFile(p,0)
        if(file)urls.push(file.path)
      }
      return (i.name||i.key)+' · '+({normal:'正常',abnormal:'异常'}[i.verdict]||'未填')+(i.note?'　'+i.note:'')
    })
    return {name:row.name,notes:notes.join('\n'),urls}
  }catch(e){warn('draft.archive.read',e)}
}
function restore(page,point){
  const key=storageKey(page,point)
  if(!key)return
  const cacheKey=point.id+':'+point.version
  const cached=page.checks[cacheKey]
  if(!cached)page.unsavedChecks?.delete(cacheKey)
  const unsaved=page.unsavedChecks?.has(cacheKey)
  try{
    const data=wx.getStorageSync(key)
    if(!data){
      if(unsaved)point.draftHint=unavailable
      return
    }
    if(data.version>point.version){
      point.draftHint='本机已有更新版本，请重新打开班次'
      return
    }
    if(point.status==='inspected'||!sameVersion(data,point)){
      retire(page,point,data)
      return
    }
    if(data.provisional&&point.actions?.includes('verify')){
      point.editable=true
      point.provisional=true
    }
    if(!point.editable)return
    if(!Array.isArray(data.items)||data.items.length!==point.items.length||
        !data.items.every((i,n)=>i.key===point.items[n].key))throw Error('Invalid draft items')
    if(cached){
      if(unsaved){point.draftHint=unavailable;return}
      const count=pendingFiles(data).size
      point.draftHint=count?'草稿已存到本机 · '+count+' 张照片待上传':'本机草稿 · 照片暂存 24 小时'
      return
    }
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
      const {requestId,location,payload}=data.attempt
      const answers=submissionItems(restored)
      // Older clients stored the serialized answers alongside the draft.
      if(requestId&&(!payload||payload===JSON.stringify(answers))){
        page.attempts=page.attempts||{}
        page.attempts[cacheKey]={requestId,location,answers}
      }
    }
    point.draftHint=missing?'已恢复本机草稿，请检查照片':pending?'已恢复本机草稿 · '+pending+' 张照片待上传':'已恢复本机草稿'
  }catch(e){
    warn('draft.restore',e)
    // Never promote a blank form to the authoritative cache after a failed read.
    point.draftReadFailed=!cached&&!!(point.editable||point.actions?.includes('verify'))
    point.draftHint=cached?unavailable:'暂时无法读取本机草稿，原稿已保留。'
  }
}
function retryArchives(page){
  if(!page.draftOwner||!page.data.inspector||!page.readOnlyDrafts?.size)return
  const prefix=page.draftOwner+':'
  for(const [key,saved] of page.readOnlyDrafts){
    if(!key.startsWith(prefix))continue
    try{
      const data=wx.getStorageSync(key)
      if(data?.summary?.saved===saved)retire(page,{id:key.slice(prefix.length)},data)
      else page.readOnlyDrafts.delete(key)
    }catch(e){warn('draft.archive.retry',e)}
  }
}
function list(page){
  if(!page.draftOwner||!page.data.inspector)return {rows:[],error:''}
  const prefix=page.draftOwner+':'
  const rows=[]
  try{
    const keys=new Set(wx.getStorageInfoSync().keys)
    let error=''
    for(const key of keys){
      if(!key.startsWith(prefix))continue
      const rowKey=key.slice(prefix.length)
      const copy=/^archive:([1-9]\d*):\d+$/.exec(rowKey)
      const match=copy?[rowKey,null,copy[1]]:/^(block:)?([1-9]\d*)$/.exec(rowKey)
      if(!match)continue
      const block=!!match[1],stop=match[2]
      const saved=wx.getStorageSync(key)
      const meta=saved?.summary
      if(!meta||!/^\d+$/.test(meta.taskId))continue
      if(!block&&!copy&&keys.has(prefix+archiveId(stop,saved))&&
        wx.getStorageSync(prefix+archiveId(stop,saved))?.version===saved.version)continue
      const archived=!!copy||(!block&&readOnly(page,key,saved))
      if(archived&&!copy)error='旧稿暂未归档，仍可查看。请清理空间后重试'
      const items=block?[saved]:saved.items
      if(!Array.isArray(items))continue
      const interrupted=items.some(i=>i.interrupted||i.photos?.some(p=>Date.parse(p.expiresAt)<=Date.now()))
      const pending=pendingFiles({items}).size
      const awaiting=!archived&&!!(block?saved.pending:saved.attempt)
      const label=archived?'只读副本':saved.provisional?'待核验':interrupted?'检查照片':pending?pending+' 张待上传':awaiting?'待确认':'继续填写'
      rows.push({stop,rowKey,archived:!!archived,block,awaiting,version:saved.version,id:meta.taskId,name:meta.name,place:meta.place,date:meta.date,saved:meta.saved,label,
        done:items.filter(i=>i.verdict).length,total:items.length,photoCount:block?saved.photos.length:0})
    }
    return {rows:rows.sort((a,b)=>b.saved-a.saved),error}
  }catch(e){warn('draft.list',e);return {rows:[],error:'无法读取本机草稿，请检查存储空间后重试'}}
}
// Only the state key changes during typing. Labels are shared by the three forms.
const formTips={
  saving:{text:'正在保存本机草稿…'},
  saved:{text:'草稿已存到本机',resume:true},
  restored:{text:'已恢复本机草稿',resume:true},
  temporary:{text:'有照片仅在本页可用，请重试上传'},
  missing:{text:'部分照片已过期或丢失，请补拍'},
  failed:{text:'无法保存本机草稿，请在离开前提交'},
  readFailed:{text:'无法读取本机草稿，请重新打开后再试'},
  clearFailed:{text:'草稿清理失败，请重试'}
}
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
  }catch(e){warn('form.remove',e);return false}
}
function saveForm(id,fields,photos,pending){
  const stored=photos.filter(p=>p.fileId||p.localId).map(p=>p.fileId?
    {fileId:p.fileId,expiresAt:p.expiresAt}:{localId:p.localId})
  try{
    const old=wx.getStorageSync(id)
    wx.setStorageSync(id,{...fields,photos:stored,interrupted:stored.length<photos.length,pending:pending||null})
    releaseAttachments(old,stored)
    return stored.length<photos.length?'temporary':'saved'
  }catch(e){warn('form.save',e);return 'failed'}
}
function readForm(id,version){
  try{
    const old=wx.getStorageSync(id)
    if(!old)return
    if(version!==undefined&&old.version!==version){clearForm(id);return}
    const photos=[],now=Date.now()
    for(const p of old.photos){
      if(p.fileId){
        if(!(Date.parse(p.expiresAt)>now))continue
        photos.push({...p,requestId:'uploaded-'+p.fileId})
      }else{
        const local=restoreFile(p,photos.length)
        if(local)photos.push({...local,failed:true})
      }
    }
    const missing=old.interrupted||photos.length<old.photos.length
    return {...old,photos,formState:missing?'missing':'restored'}
  }catch(e){warn('form.read',e);return {formState:'readFailed'}}
}
function blockKey(page,id){
  return page.draftOwner&&page.draftOwner+':block:'+id
}
module.exports={queueInput,takeInput,queueNote,flush,leaveTask,matches,archive,retryArchives,summary,submissionItems,save,clear,restore,list,keep,copy,release,restoreFile,uploaded,blockKey,clearForm,readForm,saveForm,formTips}

const choosePhoto=require('./choose-photo')
const warn=require('./diagnostics')
const feedback=require('../utils/feedback')
const {place}=require('./campus')
// Only the WeChat runtime uses this transport. No local demo fallback.
const statistics=require('./statistics')
const inbox=require('./inbox')
const subscriptions=require('./subscriptions')
const geo=require('./geo')
const drafts=require('./drafts')
const changes=require('./point-changes')
const layout=require('./route-layout')
const transport=require('./transport')
const {request,upload,login,previewPhoto}=transport
const {updateChecks,presentRecord,preparePoint,showTask,openItems,labels,decorate}=require('./task-model')

const account=require('./account')
const personal=require('./personal')
const dashboard=require('./dashboard')

async function readTask(page,taskId,managed,seq,confirmed){
  const token=page.session
  let task
  try{
    task=await request('/tasks/'+taskId+(managed?'?scope=managed':''),token)
  }catch(err){
    if(seq!==page.seq||token!==page.session)return
    if(page.data.noticeTask&&[403,404].includes(err.statusCode)){
      page.setData({busy:false})
      return page.returnToInbox('该班次已变更或已无查看权限')
    }
    throw err
  }
  if(seq!==page.seq||token!==page.session)return
  if(task.id!==taskId)throw new Error('班次信息不匹配，请刷新')
  page.checks=page.checks||{}
  showTask(page,task,managed,confirmed)
}

// Publish the confirmed stop immediately. Keep it visible if the follow-up GET fails.
function renderReceipt(page,detail,point,confirmed,abnormal,evidence){
  Object.assign(point,evidence,{status:'inspected',label:labels.inspected,abnormal,
    inspectionId:confirmed.inspectionId,record:confirmed.record,editable:false,canScan:false,
    operation:'',itemCount:point.items.length,items:[]})
  detail.nextStop=layout.nextStop(detail.points,point.routeNo)
  detail.checked=detail.points.filter(p=>p.status==='inspected').length
  detail.progress=100*detail.checked/detail.points.length
  const patch={
    ['detail.points['+detail.points.indexOf(point)+']']:point,
    'detail.nextStop':detail.nextStop,'detail.checked':detail.checked,'detail.progress':detail.progress,
    ...geo.markerPatch(detail,point.id)
  }
  const group=detail.points.filter(p=>p.groupKey===point.groupKey)
  const head=group[0]
  if(head?.groupStart){
    head.groupProgress=group.filter(p=>p.status==='inspected').length+' / '+group.length
    if(head!==point)patch['detail.points['+detail.points.indexOf(head)+'].groupProgress']=head.groupProgress
  }
  page.setData(patch)
  feedback.success(page,'检查结果已提交')
}

// Re-resolve both indices after asynchronous work. A refresh may reorder the stops.
function renderEvidence(page,point,item){
  const i=page.data.detail?.points.indexOf(point)
  const j=point.items.indexOf(item)
  if(page.unloaded||i==null||i<0||j<0)return
  const path='detail.points['+i+']'
  const entry=path+'.items['+j+']'
  page.setData({
    [entry+'.photos']:item.photos,
    [entry+'.uploading']:!!item.uploading,
    [entry+'.error']:item.error||'',
    [entry+'.validation']:item.validation||'',
    [path+'.pendingSync']:!!point.pendingSync,
    [path+'.missing']:point.missing??0,
    [path+'.submitError']:point.submitError||'',
    [path+'.draftHint']:point.draftHint||''
  })
}

module.exports={
  initialData:account.initialData,
  ...account.actions,
  ...feedback.methods,
  ...personal,
  ...changes(request,upload),
  ...inbox(request),
  ...subscriptions(request),
  ...statistics(request),
  changeSequence:0,
  startLive(apiOrigin,phoneOrigin,reminder=false){
    try{transport.configurePreview(apiOrigin,phoneOrigin,reminder)}
    catch(error){
      this.setData({live:true,liveError:error.message,invalidPreview:true})
      return
    }
    if(!this.networkListener&&wx.onNetworkStatusChange){
      this.networkListener=event=>{if(event.isConnected)this.resumeConnection()}
      wx.onNetworkStatusChange(this.networkListener)
    }
    this.setData({live:true,liveDate:new Date(Date.now()+28800000).toISOString().slice(0,10)})
    const {selection,wechat}=transport.loginState()
    this.savedLogin=selection
    if(!selection&&!wechat)return this.setData({signedOut:true})
    return this.loadLive()
  },
  pickOrganization(e){
    const org=this.data.organizations[Number(e.detail.value)]
    this.setData({organization:org,liveError:''})
  },
  editNumber(e){this.setData({personNo:e.detail.value,liveError:''})},
  async submitBinding(){
    if(this.data.busy)return
    const personNo=(this.data.personNo||'').trim()
    const organizationId=this.data.organization && this.data.organization.id
    if(!organizationId||!personNo){
      this.setData({liveError:'请选择所属区域并填写学号或工号'})
      return
    }
    if(!this.application||this.application.personNo!==personNo||this.application.organizationId!==organizationId)
      this.application={organizationId,personNo,requestId:'binding-'+Date.now()}
    const seq=++this.seq
    this.setData({scanError:"",busy:true,liveError:''})
    try {
      await request('/bindings',this.session,this.application)
      if(seq!==this.seq)return
      this.application=null
      this.setData({binding:'pending',busy:false,personNo:'',organization:null})
    } catch(e){
      if(seq!==this.seq)return
      if(e.statusCode===401||e.statusCode===409){
        this.session=null
        this.application=null
        return this.loadLive()
      }
      this.setData({busy:false,liveError:e.message})
    }
  },
  refreshBinding(){return this.loadLive()},
  changeDate(e){
    drafts.leaveTask(this)
    this.setData({liveDate:e.detail.value,tasks:[],detail:null})
    return this.loadLive()
  },
  retryDraft(){
    const {detail,expanded,busy,submitting,scanning}=this.data
    const point=detail?.points.find(p=>p.id===expanded)
    if(!point?.draftReadFailed||busy||submitting||scanning)return
    const restored=preparePoint({...point,draftReadFailed:false,draftHint:''},this)
    const index=detail.points.indexOf(point)
    detail.points[index]=restored
    this.setData({['detail.points['+index+']']:restored})
  },
  flushNote(){drafts.flush(this)},
  onHide(){
    transport.releasePreview(this,true)
    drafts.flush(this)
    this.stopSessionWatch?.()
  },
  async submitPoint(){
    const {busy,submitting,expanded,detail}=this.data
    const index=detail?.points.findIndex(p=>p.id===expanded)
    const point=detail?.points[index]
    if(!point?.editable||point.provisional||busy||submitting||this.data.scanning)return
    const path='detail.points['+index+']'
    if(point.items.some(i=>i.uploading)){
      drafts.flush(this)
      point.submitError='照片处理中，请稍候'
      this.setData({[path+'.submitError']:point.submitError})
      return
    }
    const invalid=updateChecks(point)
    const fields={[path+'.missing']:point.missing,[path+'.submitError']:''}
    if(invalid){
      drafts.flush(this)
      point.items[invalid.index].validation=invalid.message
      this.setData({...fields,[path+'.items['+invalid.index+'].validation']:invalid.message},
        ()=>wx.pageScrollTo({selector:'#check-'+point.id+'-'+invalid.index,duration:200}))
      return
    }
    const key=point.id+':'+point.version
    this.attempts=this.attempts||{}
    if(!drafts.matches(this.attempts[key],point.items)){
      const location=point.accuracy?{}:geo.evidence(this,point)
      this.attempts[key]={answers:drafts.submissionItems(point.items),location,requestId:'submit-'+Date.now()+'-'+Math.random()}
    }
    const attempt=this.attempts[key]
    const items=attempt.answers
    const {accuracy,distance}=attempt.location||{}
    const evidence=Number.isInteger(accuracy)?{accuracy,...(Number.isInteger(distance)?{distance}:{})}:{}
    this.fixRequest=null
    const seq=this.seq,token=this.session
    const active=()=>!this.unloaded&&seq===this.seq&&token===this.session&&
      this.data.detail===detail&&detail.points[index]===point
    drafts.save(this,point)
    point.pendingSync=false
    this.setData({...fields,submitting:true,[path+'.pendingSync']:false,[path+'.draftHint']:point.draftHint||''})
    let receipt
    try{
      receipt=await request('/task-points/'+point.id+'/submit',token,
        {requestId:attempt.requestId,version:point.version,items,...evidence})
      if(!active())return
      const record=presentRecord(point,{receipt,items})
      drafts.clear(this,point)
      drafts.clearForm(drafts.blockKey(this,point.id))
      delete this.checks[key]
      delete this.attempts[key]
      const confirmed={pointId:point.id,inspectionId:receipt.inspectionId,record}
      renderReceipt(this,detail,point,confirmed,items.some(i=>i.verdict==='abnormal'),evidence)
      await this.loadLive(detail.id,{confirmed})
    }catch(err){
      if(!active())return
      if(receipt){
        // A local display failure cannot turn a confirmed write into an automatic retry.
        warn('inspection.receipt.display',err)
        point.editable=false
        this.setData({[path+'.editable']:false,liveError:'已收到实查回执，显示失败，请刷新班次'})
      }else if([401,403,404].includes(err.statusCode)){
        this.checks={}
        this.attempts={}
        this.session=null
        this.setData({detail:null,tasks:[],liveError:err.message})
      }else if(err.statusCode===409){
        await this.loadLive(detail.id)
        if(this.data.detail?.id===detail.id){
          this.revealStop(point.id)
          await this.readRecord()
        }
        wx.showToast({title:err.message,icon:'none'})
      }else{
        point.pendingSync=err.code!=='RECEIPT_UNCONFIRMED'&&(!err.statusCode||err.statusCode>=500)
        point.submitError=point.pendingSync?'未收到提交确认，留在本点位时恢复网络会自动重试。':err.message
        this.setData({[path+'.pendingSync']:point.pendingSync,[path+'.submitError']:point.submitError})
      }
    }finally{
      if(!this.unloaded)this.setData({submitting:false})
    }
  },
  editCheck(e){
    const {detail,expanded,busy,scanning,submitting}=this.data
    if(this.unloaded||busy||submitting||scanning)return
    const index=detail?.points.findIndex(p=>p.id===expanded)
    const point=detail?.points[index]
    const itemIndex=Number(e.currentTarget.dataset.idx)
    const item=point?.items[itemIndex]
    if(!item?.editable)return
    const typing=e.detail?.value!==undefined
    const field=typing?'note':'verdict'
    const value=typing?e.detail.value:e.currentTarget.dataset.verdict
    const previous=item[field]
    if(typing&&previous===value)return
    const path='detail.points['+index+']'
    const entry=path+'.items['+itemIndex+']'
    const patch={}
    if(point.pendingSync)patch[path+'.pendingSync']=false
    if(point.submitError)patch[path+'.submitError']=''
    if(item.validation)patch[entry+'.validation']=''
    item[field]=value
    item.validation=''
    point.pendingSync=false
    point.submitError=''
    // Native textarea already shows the input. Only a change in emptiness affects completeness.
    const {missing,draftHint}=point
    if(!typing||missing==null||!!previous.trim()!==!!value.trim())updateChecks(point)
    if(point.missing!==missing)patch[path+'.missing']=point.missing
    if(!typing||!drafts.queueNote(this,point,itemIndex)){
      patch[entry+'.'+field]=value
      drafts.save(this,point)
    }
    if(point.draftHint!==draftHint)patch[path+'.draftHint']=point.draftHint||''
    if(Object.keys(patch).length)this.setData(patch)
  },
  async evidence(e){
    if(this.data.submitting)return
    const {detail,expanded}=this.data
    const point=detail&&detail.points.find(p=>p.id===expanded)
    const {idx,photoid,remove}=e.currentTarget.dataset
    const item=point?.items[Number(idx)]
    if(!item?.editable||this.data.scanning||item.verdict!=='abnormal'||item.uploading)return
    let photo=item.photos.find(p=>p.requestId===photoid)
    if((photoid||remove)&&!photo)return
    if(!remove&&(photo?.fileId||!this.session||(!photo&&item.photos.length>=6)))return
    if(!remove)drafts.flush(this)
    point.pendingSync=false
    item.validation=''
    if(remove){
      const original=item.photos
      item.photos=item.photos.filter(p=>p!==photo)
      if(!drafts.save(this,point)&&this.draftOwner&&(photo.localId||photo.fileId)){
        item.photos=original
        item.error='移除失败，请检查本机存储后重试'
      }
      updateChecks(point)
      renderEvidence(this,point,item)
      return
    }
    const token=this.session
    const seq=this.seq
    item.uploading=true
    item.error=''
    if(photo){
      photo.error=''
      photo.retryOnConnect=false
    }
    renderEvidence(this,point,item)
    try{
      if(!photo){
        const file=await choosePhoto(true)
        if(!file||this.unloaded||seq!==this.seq||this.session!==token||this.data.detail!==detail)return
        photo={path:file.tempFilePath,idx,requestId:'photo-'+Date.now()+'-'+Math.random(),error:'',retryOnConnect:false}
        item.photos.push(photo)
        const kept=await drafts.keep(this,point,photo)
        if(this.unloaded||this.session!==token||this.seq!==seq||this.data.detail!==detail)return
        if(!kept)drafts.save(this,point)
        renderEvidence(this,point,item)
      }
      const result=await upload(token,photo)
      if(this.unloaded||this.session!==token)return
      drafts.uploaded(photo,result)
    }catch(err){
      if(photo){
        photo.retryOnConnect=!err.statusCode||err.statusCode>=500
        photo.error=photo.localId&&photo.retryOnConnect?'待上传':err.message
      }
      else item.error=err.message
      if([401,403].includes(err.statusCode)&&seq===this.seq&&token===this.session&&!this.unloaded){
        drafts.flush(this)
        this.session=null
        this.checks={}
        this.attempts={}
        this.setData({detail:null,tasks:[],liveError:err.message})
      }
    }finally{
      item.uploading=false
      const current=this.data.detail
      if(current&&current.id===detail.id&&token===this.session){
        const active=current.points.find(p=>p.id===point.id&&p.version===point.version&&p.items.includes(item))
        if(this.checks?.[point.id+':'+point.version]?.includes(item))drafts.save(this,active||point)
        if(active){
          updateChecks(active)
          renderEvidence(this,active,item)
        }
      }
    }
  },
  async resumeConnection(){
    const {busy,expanded,detail,submitting,scanning,changeForm}=this.data
    if(this.unloaded||!this.session||busy||scanning||submitting||!detail)return
    const point=detail.points.find(p=>p.id===expanded)
    if(!point||this.data.managed||point.items.some(i=>i.uploading))return
    const token=this.session,seq=this.seq
    if(changeForm){
      if(changeForm.action!=='block'||point.operation!=='block'||changeForm.version!==point.version||
        changeForm.id!==expanded||changeForm.uploading)return
      const pending=changeForm.photos.filter(p=>p.retryOnConnect&&p.path&&!p.fileId)
      for(const {requestId} of pending){
        const form=this.data.changeForm
        if(this.unloaded||this.session!==token||this.seq!==seq||form?.key!==changeForm.key||
          this.data.submitting||form.uploading||this.data.expanded!==expanded)return
        if(form.photos.some(p=>p.requestId===requestId&&p.retryOnConnect&&!p.fileId))
          await this.changePhoto({currentTarget:{dataset:{photoid:requestId}}})
      }
      return
    }
    if(point.provisional&&this.pendingScan?.id===point.id&&this.pendingScan.body.version===point.version)
      await this.scanLive({currentTarget:{dataset:{id:point.id}}},true)
    const active=()=>!this.unloaded&&this.session===token&&this.seq===seq&&this.data.detail===detail&&
      this.data.expanded===expanded&&!this.data.submitting&&!this.data.changeForm&&!this.data.scanning
    const current=detail.points.find(p=>p.id===expanded)
    if(!active()||!current?.editable||current.provisional)return
    if(current.pendingSync)return this.submitPoint()
    // Retry only interrupted uploads for the same open point and account. Never submit a draft here.
    for(const [idx,item] of current.items.entries()){
      for(const photo of item.photos){
        if(!active())return
        if(photo.retryOnConnect&&photo.path&&!photo.fileId&&item.verdict==='abnormal')
          await this.evidence({currentTarget:{dataset:{idx,photoid:photo.requestId}}})
      }
    }
  },
  locateExpanded(){
    this.setData({fixPoint:null,fixHint:''})
    geo.capture(this,this.data.expanded)
  },
  async scanLive(e,reconnect=false){
    if(this.data.busy||this.data.scanning||this.data.submitting||!this.data.detail)return
    const detail=this.data.detail,task=detail.id,token=this.session
    const point=detail.points.find(p=>p.id===e.currentTarget.dataset.id)
    if(!point||!point.canScan||point.items.some(i=>i.uploading))return
    drafts.flush(this)
    const seq=this.seq
    const active=()=>!this.unloaded&&seq===this.seq&&this.session===token&&this.data.detail===detail&&detail.points.includes(point)
    this.setData({scanning:true,scanError:''})
    let attempted=false
    try {
      const qrContent=reconnect===true?this.pendingScan.body.qrContent:await new Promise((resolve,reject)=>wx.scanCode({
        onlyFromCamera:true,scanType:['qrCode'],
        success:r=>resolve(r.result),
        fail:e=>/cancel/i.test(e.errMsg||'')?resolve(null):reject(new Error('无法扫码，请检查相机权限'))
      }))
      if(!qrContent||!active())return
      const old=this.pendingScan
      if(!old||old.id!==point.id||old.body.version!==point.version||old.body.qrContent!==qrContent)
        this.pendingScan={id:point.id,body:{requestId:'verify-'+Date.now(),version:point.version,qrContent,...geo.evidence(this,point)}}
      attempted=true
      const verified=await request('/task-points/'+point.id+'/verify',token,this.pendingScan.body)
      if(!active())return
      this.pendingScan=null
      if(verified?.id===point.id&&verified.actions?.includes('fill')&&verified.items){
        // A verified stop is already in the response. No extra profile or task round trips.
        const oldKey=point.id+':'+point.version
        if(point.provisional&&this.checks[oldKey]){
          this.checks[point.id+':'+verified.version]=this.checks[oldKey]
          delete this.checks[oldKey]
          // Only our own successful scan can carry a provisional draft across versions.
          verified.verifiedFrom=point.version
        }
        const updated=preparePoint(verified,this)
        for(const k of ['routeNo','groupKey','groupStart','groupProgress','floorStart','building','floorName']){
          if(point[k]!==undefined)updated[k]=point[k]
        }
        const index=detail.points.indexOf(point)
        detail.points[index]=updated
        if(point.provisional)drafts.save(this,updated)
        if(detail.status==='pending'){detail.status='in_progress';detail.label=labels.in_progress}
        geo.verified(this,updated)
        feedback.success(this,'点位核验通过')
        this.setData({['detail.points['+index+']']:updated,expanded:point.id,
          'detail.status':detail.status,'detail.label':detail.label,
          ...(updated.accuracy?{fixPoint:null,fixHint:''}:{})})
      }else{
        await this.loadLive(task)
        if(this.data.detail?.id===task&&!this.data.liveError)this.revealStop(point.id)
      }
    }catch(err){
      if(!active())return
      if([401,403,404,409].includes(err.statusCode)){
        this.pendingScan=null
        if(err.statusCode===401){this.session=null;this.checks={};this.attempts={}}
        await this.loadLive(task)
        wx.showToast({title:err.message,icon:'none'})
      }else if((!err.statusCode||err.statusCode>=500)&&attempted&&this.pendingScan?.id===point.id){
        openItems(detail,point)
        point.provisional=true
        point.editable=true
        point.items.forEach(i=>{i.editable=true})
        this.checks[point.id+':'+point.version]=point.items
        updateChecks(point)
        drafts.save(this,point)
        this.setData({['detail.points['+detail.points.indexOf(point)+']']:point,expanded:point.id,
          scanError:'核验未确认，可先填检查内容。保持此页联网后自动重试。'})
      }else{
        this.pendingScan=null
        this.setData({scanError:err.message})
      }
    }finally{if(!this.unloaded)this.setData({scanning:false})}
  },
  revealStop(id){
    drafts.flush(this)
    const detail=this.data.detail
    const point=layout.reveal(detail,id)
    if(point)this.setData({...openItems(detail,point),'detail.folded':detail.folded,expanded:id})
  },
  toggleBuilding(e){
    const {detail,submitting,scanning,changeForm,expanded}=this.data
    if(!detail?.grouped||submitting||scanning||changeForm)return
    const key=e.currentTarget.dataset.key
    if(!Object.prototype.hasOwnProperty.call(detail.folded,key))return
    layout.selectBuilding(detail,detail.folded[key]?key:null)
    const close=detail.points.some(p=>p.id===expanded&&detail.folded[p.groupKey])
    if(close){transport.releasePreview(this);drafts.flush(this);geo.reset(this)}
    this.setData({'detail.folded':detail.folded,...(close?{expanded:null,fixPoint:null,fixHint:'',scanError:''}:{})})
  },
  jumpStop(id){
    const {detail,submitting,scanning,changeForm,busy}=this.data
    if(!detail||busy||submitting||scanning||changeForm)return
    const point=layout.reveal(detail,id)
    if(!point)return
    drafts.flush(this)
    const changed=this.data.expanded!==id
    this.setData({...openItems(detail,point),'detail.folded':detail.folded,expanded:id,scanError:'',mapChoices:[]},
      ()=>wx.pageScrollTo({selector:'#route-'+id,duration:180}))
    if(changed){transport.releasePreview(this);this.locateExpanded()}
    return this.readRecord()
  },
  goNext(){return this.jumpStop(this.data.detail?.nextStop?.id)},
  toggleStop(e){
    if(this.data.submitting||this.data.scanning)return
    const id=e.currentTarget.dataset.id
    drafts.flush(this)
    transport.releasePreview(this)
    const expanded=this.data.expanded===id?null:id
    const detail=this.data.detail
    const point=expanded&&detail?.points.find(p=>p.id===expanded)
    this.setData({...openItems(detail,point),scanError:'',expanded,changeForm:null})
    this.locateExpanded()
    if(expanded)return this.readRecord()
  },
  previewEvidence(e){
    const {idx,photoid}=e.currentTarget.dataset
    const {detail,expanded}=this.data
    const item=detail?.points.find(p=>p.id===expanded)?.items[Number(idx)]
    const photo=item?.photos.find(p=>p.requestId===photoid)
    if(!photo?.path||!this.session)return
    wx.previewImage({current:photo.path,urls:item.photos.filter(p=>p.path).map(p=>p.path),
      fail:()=>wx.showToast({title:'照片不可用，请重新拍摄',icon:'none'})})
  },
  async previewPhoto(e){
    const id=String(e.currentTarget.dataset.file)
    if(!/^[1-9][0-9]*$/.test(id)||this.data.previewing||this.data.submitting)return
    const token=this.session,seq=this.seq,stop=this.data.expanded
    const visible=()=>this.seq===seq&&this.session===token&&this.data.expanded===stop
    this.setData({previewing:id})
    try{
      await previewPhoto(id,token,visible,this)
    }catch(err){
      if(!visible())return
      if(err.statusCode===401||(err.statusCode===403&&!err.download)){
        drafts.flush(this)
        this.session=null
        this.checks={}
        this.attempts={}
        this.setData({detail:null,tasks:[],liveError:err.message})
      }else wx.showToast({title:err.message,icon:'none'})
    }finally{
      if(!this.unloaded)this.setData({previewing:''})
    }
  },
  async readRecord(){
    const {detail,expanded}=this.data
    const point=detail?.points.find(p=>p.id===expanded)
    if(!point?.inspectionId||point.record||point.reading)return
    const seq=this.seq
    point.reading=true
    point.readError=''
    const path='detail.points['+detail.points.indexOf(point)+']'
    this.setData({[path+'.reading']:true,[path+'.readError']:''})
    try{
      const result=await request('/inspections/'+point.inspectionId,this.session)
      if(seq===this.seq)point.record=presentRecord(point,result,detail)
    }catch(err){
      if(seq!==this.seq)return
      if([401,403].includes(err.statusCode)){
        drafts.flush(this)
        this.session=null
        this.attempts={}
        this.checks={}
        this.setData({detail:null,tasks:[],liveError:err.message})
        return
      }
      point.readError=err.message
    }finally{
      point.reading=false
      if(seq===this.seq&&this.data.detail===detail&&detail.points.includes(point)){
        const current='detail.points['+detail.points.indexOf(point)+']'
        this.setData({[current+'.reading']:false,[current+'.readError']:point.readError,
          ...(point.record?{[current+'.record']:point.record}:{})})
      }
    }
  },
  toggleMap(){this.setData({mapChoices:[],mapOpen:!this.data.mapOpen,routeMapFailed:false})},
  routeMapError(){this.setData({routeMapFailed:true})},
  selectStop(e){
    const id=e.detail?.markerId??e.markerId
    const detail=this.data.detail
    if(this.data.changeForm||this.data.busy||this.data.submitting||this.data.scanning)return
    const ids=detail?.markerStops?.[id]
    if(!ids?.length)return
    if(ids.length===1)return this.jumpStop(ids[0])
    this.setData({mapChoices:detail.points.filter(p=>ids.includes(p.id)).map(p=>({
      id:p.id,text:p.routeNo+' · '+[p.building,p.floorName,p.name].filter(Boolean).join(' · ')
    }))})
  },
  chooseMapStop(e){
    const id=e.currentTarget.dataset.id
    this.setData({mapChoices:[]})
    return this.jumpStop(id)
  },
  openLocation(){
    const ref=this.data.detail?.reference
    if(ref)wx.openLocation({...ref,fail:()=>wx.showToast({title:'地图未打开，请稍后重试',icon:'none'})})
  },
  openTask(e){return this.loadLive(e.currentTarget.dataset.id)},
  backToTasks(){
    if(this.data.submitting||this.data.scanning||this.data.changeForm?.uploading)return
    transport.releasePreview(this)
    drafts.leaveTask(this)
    if(this.data.noticeTask){
      geo.reset(this)
      return this.returnToInbox()
    }
    if(this.data.personal)return this.returnPersonal()
    const stats=this.statsReturn
    this.statsReturn=null
    this.setData({detail:null})
    if(!stats||!this.session||!this.data.managed)return this.loadLive()
    this.liveTaskId=null
    this.setData({stats:{...stats,rows:[],page:0,total:0}})
    return this.loadStatsRows(stats.metric,1)
  },
  retryLive(){return this.loadLive(this.liveTaskId)},
  loadLive(taskId=null,options={}){
    if(this.unloaded||(this.data.signedOut&&!options.explicit))return
    const {liveDate,activeRole,managed,busy}=this.data
    const current=this.liveLoad
    // Only identical reads share work. A submit receipt or supplied profile starts a new load.
    if(busy&&current&&current.seq===this.seq&&current.base===transport.base&&current.token===this.session&&
       current.taskId===taskId&&current.liveDate===liveDate&&current.activeRole===activeRole&&
       current.managed===managed&&!options.confirmed&&!options.knownProfile&&!options.explicit)
      return current.promise
    const load=this.liveLoad={taskId,liveDate,activeRole,managed,base:transport.base,token:this.session}
    load.promise=this.fetchLive(load,options).finally(()=>{
      if(this.liveLoad===load)this.liveLoad=null
    })
    return load.promise
  },
  async fetchLive(load,{explicit=false,knownProfile=null,confirmed=null}){
    const {taskId}=load
    transport.releasePreview(this)
    if(this.data.detail&&taskId!==this.data.detail.id)drafts.leaveTask(this)
    else drafts.flush(this)
    if(!taskId)this.statsReturn=null
    if(this.data.mapOpen&&taskId!==this.liveTaskId)this.setData({mapOpen:false})
    geo.reset(this)
    this.liveTaskId=taskId
    const seq=load.seq=this.seq=(this.seq||0)+1
    const active=()=>!this.unloaded&&seq===this.seq&&load.base===transport.base&&load.token===this.session
    this.setData({mapChoices:[],busy:true,liveError:'',scanError:'',changeForm:null,fixPoint:null,fixHint:''})
    try {
      // The inspector-only task endpoint rechecks the same session, role and assigned stops.
      if(confirmed)return await readTask(this,taskId,false,seq,confirmed)
      // 提前换码会触发单会话接管，使用现有会话直到到期或服务端拒绝。
      const fresh=!this.session || this.expiresAt<=Date.now()
      if(fresh&&this.data.studentSession)return this.expireStudent()
      let auth={sessionToken:this.session}
      if(fresh){
        auth=this.savedLogin?await transport.resume(this.savedLogin,active):await login(explicit,active)
        if(!active())return
        await transport.saveLogin(transport.base,auth)
        if(!active())return
        if(this.savedLogin){
          this.savedLogin=null
          this.setData({studentSession:typeof auth.passwordChangeRecommended==='boolean'})
        }
      }
      const token=auth.sessionToken
      load.token=this.session=token
      if(fresh){
        this.expiresAt=Date.parse(auth.expiresAt)
        this.sessionBase=transport.base
      }
      const me=auth.profile||knownProfile||await request('/me',token)
      if(!active())return
      if(explicit)this.setData({signedOut:false,logoutHint:''})
      const owner=transport.storageOwner(me.id)
      if(this.draftOwner!==owner){
        this.draftOwner=owner
        const avatar=account.avatarFor(owner)
        this.checks={}
        this.attempts={}
        this.pendingScan=null
        this.setData(this.data.liveName?{...account.initialData(),busy:true,avatar}:{avatar})
      }
      if(me.binding!=='approved'){
        this.checks={}
        this.attempts={}
        const organizations=me.binding==='pending'?[]:await request('/bindings/organizations',token)
        if(active())this.setData({...account.initialData(),binding:me.binding,organizations:organizations.map(o=>({...o,name:place(o.name)}))})
        return
      }
      const choice=me.campusAdmin&&!this.data.liveName?'admin':this.data.activeRole
      const profile=account.profileState(me,this.data.managed,choice)
      if(profile.binding==='noTasks'){
        this.checks={}
        this.attempts={}
        this.setData({...profile,tasks:[],detail:null,busy:false,meter:dashboard(profile,me.overview,[],this.data.meter)})
        return this.followReminder?.()
      }
      const {managed}=profile
      load.managed=managed
      load.activeRole=profile.activeRole
      this.setData(profile)
      if(taskId)return await readTask(this,taskId,managed,seq)
      const date=this.data.liveDate
      const tasks=[]
      for(let page=1;;page++){
        const result=await request('/tasks?size=100&page='+page+'&from='+date+'&to='+date+(managed?'&scope=managed':''),token)
        if(!active())return
        tasks.push(...result.items.map(decorate))
        if(!result.items.length||tasks.length>=result.total)break
      }
      this.setData({tasks,detail:null,meter:dashboard(profile,me.overview,tasks,this.data.meter),busy:false})
      return this.followReminder?.()
    }catch(e){
      if(!active())return
      if(this.savedLogin&&[401,403,404,422].includes(e.statusCode)){
        const studentForm=this.savedLogin.student
        this.savedLogin=null
        transport.markSignedOut()
        return this.setData({...account.initialData(),studentForm,signedOut:true,liveError:e.message})
      }
      if(['LOGIN_CANCELLED','CONFIRMATION_EXPIRED'].includes(e.code)){
        transport.markSignedOut()
        return this.setData({...account.initialData(),signedOut:true,liveError:e.message})
      }
      // Approval moves the WeChat binding to the roster account. Only then exchange a new code.
      if(this.data.binding==='pending'&&this.session&&e.code==='SESSION_REQUIRED'&&!this.rebinding){
        this.session=null
        this.rebinding=true
        try{return await this.loadLive()}finally{this.rebinding=false}
      }
      const clear=[401,403,404].includes(e.statusCode)
      if(clear&&this.data.studentSession)return this.expireStudent()
      if(clear){this.checks={};this.attempts={};this.session=null;this.liveTaskId=null}
      const liveError=confirmed&&!clear?'检查已提交，班次刷新失败，请重试读取':e.message
      if(confirmed&&!clear)warn('inspection.refresh',e)
      this.setData({...(clear?account.initialData():{}),busy:false,liveError,signedOut:!!this.data.signedOut})
    }
  },
  onUnload(){
    require('../utils/order-summary').disposeCopy(this)
    require('../utils/filter-sheet').dispose(this)
    transport.releasePreview(this)
    drafts.flush(this)
    this.stopSessionWatch?.()
    feedback.dispose(this)
    geo.reset(this)
    if(this.networkListener)wx.offNetworkStatusChange?.(this.networkListener)
    this.networkListener=null
    this.pendingScan=null
    this.finishListFade();this.statsSeq++;this.unloaded=true;this.seq=(this.seq||0)+1;this.session=null}
}
